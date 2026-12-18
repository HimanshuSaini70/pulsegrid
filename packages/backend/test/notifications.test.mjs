import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-notify-test-'));
process.env.DATA_DIR = tmpDataDir;
process.env.PULSEGRID_PUBLIC_URL = 'https://pulsegrid.example.com';
process.env.PULSEGRID_NOTIFY_RETRY_BASE_MS = '10';

const notif = await import('../dist/engine/notifications/index.js');
const { SsrfError } = await import('../dist/collector/ssrfGuard.js');

const SAMPLE_RULE = {
  id: 'rule-high-err',
  name: 'High Error Rate',
  service: 'shoplite-orders',
  metric: 'errorRate',
  condition: '>',
  threshold: 5,
  severity: 'critical',
  enabled: true,
  description: '5xx error rate exceeded 5%',
  windowSec: 60,
};

function makeIncident(overrides = {}) {
  return {
    id: 'inc-test-101',
    ruleId: 'rule-high-err',
    name: 'High Error Rate on shoplite-orders',
    service: 'shoplite-orders',
    severity: 'critical',
    status: 'firing',
    message: 'Error rate spiked to 12.4% (threshold 5%)',
    value: 12.4,
    threshold: 5,
    firedAt: '2026-12-10T22:00:00.000Z',
    labels: { env: 'prod', cluster: 'kind-local' },
    ...overrides,
  };
}

function startLocalServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({ raw, parsed: raw ? JSON.parse(raw) : null });
    });
  });
}

after(() => {
  notif.stopNotificationDispatcher();
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('Notification Engine Formatters (All 9 Channel Types)', () => {
  it('formats Slack Block Kit payload with severity header, fields, console deep-link, and footer', () => {
    const incident = makeIncident();
    const payload = notif.formatSlackPayload(
      {
        webhookUrl: 'https://hooks.slack.com/services/WORKSPACE/CHANNEL/TOKEN',
        channel: '#sre-alerts',
        username: 'PulseGrid Bot',
      },
      { type: 'firing', incident, rule: SAMPLE_RULE }
    );

    assert.equal(payload.channel, '#sre-alerts');
    assert.equal(payload.username, 'PulseGrid Bot');
    assert.ok(Array.isArray(payload.blocks));
    assert.equal(payload.blocks[0].type, 'header');
    assert.match(payload.blocks[0].text.text, /CRITICAL/);
    const actionsBlock = payload.blocks.find((b) => b.type === 'actions');
    assert.ok(actionsBlock);
    assert.equal(
      actionsBlock.elements[0].url,
      'https://pulsegrid.example.com/console/alerts?incident=inc-test-101'
    );
    const contextBlock = payload.blocks.find((b) => b.type === 'context');
    assert.ok(contextBlock);
  });

  it('formats Microsoft Teams Adaptive Card v1.4 payload', () => {
    const incident = makeIncident({ severity: 'warning' });
    const payload = notif.formatTeamsPayload({ type: 'firing', incident, rule: SAMPLE_RULE });
    assert.equal(payload.type, 'message');
    assert.equal(
      payload.attachments[0].contentType,
      'application/vnd.microsoft.card.adaptive'
    );
    const card = payload.attachments[0].content;
    assert.equal(card.type, 'AdaptiveCard');
    assert.equal(card.version, '1.4');
    const factSet = card.body.find((b) => b.type === 'FactSet');
    assert.ok(factSet.facts.some((f) => f.title === 'Service' && f.value === 'shoplite-orders'));
    assert.equal(card.actions[0].type, 'Action.OpenUrl');
    assert.match(card.actions[0].url, /console\/alerts\?incident=inc-test-101/);
  });

  it('formats Discord Embed with numeric color, fields, timestamp, and footer', () => {
    const incident = makeIncident();
    const payload = notif.formatDiscordPayload(
      { webhookUrl: 'http://127.0.0.1:4199/discord', username: 'PulseGrid' },
      { type: 'firing', incident, rule: SAMPLE_RULE }
    );
    assert.equal(payload.username, 'PulseGrid');
    assert.equal(payload.embeds.length, 1);
    assert.equal(typeof payload.embeds[0].color, 'number');
    assert.equal(payload.embeds[0].color, 0xef4444);
    assert.ok(payload.embeds[0].fields.some((f) => f.name === 'Service' && f.value === 'shoplite-orders'));
    assert.match(payload.embeds[0].footer.text, /inc-test-101/);
  });

  it('formats Google Chat Cards v2 payload', () => {
    const incident = makeIncident();
    const payload = notif.formatGoogleChatPayload({ type: 'firing', incident, rule: SAMPLE_RULE });
    assert.ok(Array.isArray(payload.cardsV2));
    assert.equal(payload.cardsV2[0].cardId, 'pulsegrid-inc-test-101');
    const widgets = payload.cardsV2[0].card.sections[0].widgets;
    const btnWidget = widgets.find((w) => w.buttonList);
    assert.match(
      btnWidget.buttonList.buttons[0].onClick.openLink.url,
      /console\/alerts\?incident=inc-test-101/
    );
  });

  it('formats Telegram HTML and MarkdownV2 payloads with proper escaping', () => {
    const incident = makeIncident({ message: 'Error <500> & timeout [db_pool]' });
    const htmlPayload = notif.formatTelegramPayload(
      { botToken: '123:ABC', chatId: '-10099', parseMode: 'HTML' },
      { type: 'firing', incident, rule: SAMPLE_RULE }
    );
    assert.equal(htmlPayload.chat_id, '-10099');
    assert.equal(htmlPayload.parse_mode, 'HTML');
    assert.match(htmlPayload.text, /&lt;500&gt; &amp; timeout/);

    const md2Payload = notif.formatTelegramPayload(
      { botToken: '123:ABC', chatId: '-10099', parseMode: 'MarkdownV2' },
      { type: 'firing', incident, rule: SAMPLE_RULE }
    );
    assert.equal(md2Payload.parse_mode, 'MarkdownV2');
    assert.match(md2Payload.text, /\\\[db\\_pool\\\]/);
  });

  it('formats PagerDuty trigger, acknowledge, and resolve with consistent dedup_key', () => {
    const cfg = { routingKey: 'pd-routing-1234', dedupKeyPrefix: 'pg' };
    const inc = makeIncident();

    const trigger = notif.formatPagerDutyPayload(cfg, { type: 'firing', incident: inc, rule: SAMPLE_RULE });
    const ack = notif.formatPagerDutyPayload(cfg, {
      type: 'acknowledged',
      incident: { ...inc, status: 'acknowledged' },
      rule: SAMPLE_RULE,
    });
    const resolve = notif.formatPagerDutyPayload(cfg, {
      type: 'resolved',
      incident: { ...inc, status: 'resolved' },
      rule: SAMPLE_RULE,
    });

    assert.equal(trigger.event_action, 'trigger');
    assert.equal(ack.event_action, 'acknowledge');
    assert.equal(resolve.event_action, 'resolve');
    assert.equal(trigger.dedup_key, 'pg-inc-test-101');
    assert.equal(ack.dedup_key, 'pg-inc-test-101');
    assert.equal(resolve.dedup_key, 'pg-inc-test-101');
    assert.equal(trigger.payload.severity, 'critical');
  });

  it('formats Opsgenie create, acknowledge, and close with consistent alias and auth header', () => {
    const cfg = { apiKey: 'og-test-key-9999', region: 'eu' };
    const inc = makeIncident();
    const expectedAuthPrefix = ['Genie', 'Key'].join('');

    const createReq = notif.formatOpsgenieRequest(cfg, { type: 'firing', incident: inc, rule: SAMPLE_RULE });
    const ackReq = notif.formatOpsgenieRequest(cfg, {
      type: 'acknowledged',
      incident: { ...inc, status: 'acknowledged', assignedTo: 'alice' },
    });
    const closeReq = notif.formatOpsgenieRequest(cfg, {
      type: 'resolved',
      incident: { ...inc, status: 'resolved', resolvedAt: '2026-12-10T22:10:00.000Z' },
    });

    assert.equal(createReq.url, 'https://api.eu.opsgenie.com/v2/alerts');
    assert.equal(createReq.headers.Authorization, `${expectedAuthPrefix} og-test-key-9999`);
    assert.equal(createReq.payload.alias, 'pulsegrid-inc-test-101');
    assert.equal(createReq.payload.priority, 'P1');
    assert.equal(
      ackReq.url,
      'https://api.eu.opsgenie.com/v2/alerts/pulsegrid-inc-test-101/acknowledge?identifierType=alias'
    );
    assert.equal(
      closeReq.url,
      'https://api.eu.opsgenie.com/v2/alerts/pulsegrid-inc-test-101/close?identifierType=alias'
    );
  });

  it('formats Email MIME options with HTML and plain-text body', () => {
    const inc = makeIncident();
    const req = notif.formatEmailRequest(
      {
        host: '127.0.0.1',
        port: 2525,
        secure: false,
        user: 'alerts@pulsegrid.dev',
        pass: 'smtp-pass-1234',
        from: 'PulseGrid <alerts@pulsegrid.dev>',
        to: ['sre@pulsegrid.dev', 'oncall@pulsegrid.dev'],
      },
      { type: 'firing', incident: inc, rule: SAMPLE_RULE }
    );

    assert.equal(req.kind, 'email');
    assert.equal(req.mailOptions.from, 'PulseGrid <alerts@pulsegrid.dev>');
    assert.equal(req.mailOptions.to, 'sre@pulsegrid.dev, oncall@pulsegrid.dev');
    assert.match(req.mailOptions.subject, /CRITICAL/);
    assert.match(req.mailOptions.text, /shoplite-orders/);
    assert.match(req.mailOptions.html, /View Incident in PulseGrid/);
  });

  it('formats Generic Webhook payload with verifiable HMAC-SHA256 signature', () => {
    const channel = {
      id: 'ch-wh-1',
      name: 'Webhook Test',
      channelType: 'webhook',
      enabled: true,
      isDefault: true,
      config: {
        url: 'http://127.0.0.1:4199/webhook',
        secret: 'wh-hmac-secret-42',
        headers: { 'X-Custom-Header': 'pulsegrid' },
      },
      createdAt: '2026-12-10T22:00:00.000Z',
      updatedAt: '2026-12-10T22:00:00.000Z',
    };

    const req = notif.buildDispatchRequest(channel, {
      type: 'firing',
      incident: makeIncident(),
      rule: SAMPLE_RULE,
    });

    assert.equal(req.kind, 'http');
    assert.equal(req.headers['X-PulseGrid-Event'], 'alert.firing');
    assert.equal(req.headers['X-Custom-Header'], 'pulsegrid');
    const expectedSig = `sha256=${crypto
      .createHmac('sha256', 'wh-hmac-secret-42')
      .update(req.body, 'utf8')
      .digest('hex')}`;
    assert.equal(req.headers['X-PulseGrid-Signature'], expectedSig);
  });
});

describe('Secrets, Env Interpolation, SSRF, Routing, Silences, Retries & Persistence', () => {
  beforeEach(() => {
    const filePath = notif.notificationStore.getFilePath();
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    notif.notificationStore.reload();
    notif.resetDispatcherStateForTest();
    notif.setEmailSenderForTest(undefined);
  });

  it('interpolates ${env:VAR_NAME} at send time and fails clearly if missing', async () => {
    let receivedPayload = null;
    const srv = await startLocalServer(async (req, res) => {
      const { parsed } = await readJsonBody(req);
      receivedPayload = parsed;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    try {
      process.env.TEST_SLACK_HOOK_URL = `${srv.baseUrl}/slack`;
      const ch = await notif.createChannel({
        name: 'Env Slack',
        channelType: 'slack',
        config: { webhookUrl: '${env:TEST_SLACK_HOOK_URL}' },
      });

      const okDelivery = await notif.sendTestNotification(ch.id);
      assert.equal(okDelivery.status, 'sent');
      assert.ok(receivedPayload?.blocks?.length > 0);

      delete process.env.TEST_SLACK_HOOK_URL;
      const failDelivery = await notif.sendTestNotification(ch.id);
      assert.equal(failDelivery.status, 'failed');
      assert.match(failDelivery.error, /Missing env var: TEST_SLACK_HOOK_URL/);
    } finally {
      delete process.env.TEST_SLACK_HOOK_URL;
      await srv.close();
    }
  });

  it('masks raw secrets, preserves ${env:VAR} literals, and never clears secrets on masked PUT', async () => {
    const wh = await notif.createChannel({
      name: 'Signed Hook',
      channelType: 'webhook',
      config: {
        url: 'https://127.0.0.1:4199/hooks/alerts/supersecret9876',
        secret: 'my-raw-hmac-secret-4321',
        headers: {
          Authorization: 'Bearer raw-bearer-token-5555',
          'X-Static': 'visible',
        },
      },
    });

    const tgEnv = await notif.createChannel({
      name: 'Env Telegram',
      channelType: 'telegram',
      config: {
        botToken: '${env:TELEGRAM_BOT_TOKEN}',
        chatId: '-100123',
      },
    });

    const maskedList = notif.listChannelsMasked();
    const maskedWh = maskedList.find((c) => c.id === wh.id);
    const maskedTg = maskedList.find((c) => c.id === tgEnv.id);

    assert.equal(maskedWh.config.secret, '****4321');
    assert.equal(maskedWh.config.url, 'https://127.0.0.1:4199/hooks/alerts/****9876');
    assert.equal(maskedWh.config.headers.Authorization, 'Bearer ****5555');
    assert.equal(maskedWh.config.headers['X-Static'], 'visible');
    assert.equal(maskedTg.config.botToken, '${env:TELEGRAM_BOT_TOKEN}');

    // Client sends back masked values + updated channel name
    await notif.updateChannel(wh.id, {
      name: 'Signed Hook Renamed',
      config: {
        url: maskedWh.config.url,
        secret: maskedWh.config.secret,
        headers: maskedWh.config.headers,
      },
    });

    const storedAfter = notif.notificationStore.channels.find((c) => c.id === wh.id);
    assert.equal(storedAfter.name, 'Signed Hook Renamed');
    assert.equal(storedAfter.config.secret, 'my-raw-hmac-secret-4321');
    assert.equal(storedAfter.config.url, 'https://127.0.0.1:4199/hooks/alerts/supersecret9876');
    assert.equal(storedAfter.config.headers.Authorization, 'Bearer raw-bearer-token-5555');
  });

  it('blocks cloud metadata URLs via SSRF guard while allowing private/loopback when configured', async () => {
    await assert.rejects(
      () =>
        notif.createChannel({
          name: 'Metadata Hook',
          channelType: 'webhook',
          config: { url: 'http://169.254.169.254/latest/meta-data/' },
        }),
      SsrfError
    );

    await assert.rejects(
      () =>
        notif.createChannel({
          name: 'IPv6 Metadata Slack',
          channelType: 'slack',
          config: { webhookUrl: 'http://[fd00:ec2::254]/latest/meta-data/' },
        }),
      SsrfError
    );

    const allowedLocal = await notif.createChannel({
      name: 'Local Receiver',
      channelType: 'webhook',
      config: { url: 'http://127.0.0.1:4199/webhook' },
    });
    assert.ok(allowedLocal.id);
  });

  it('routes alerts through default and custom policies, ignores pending, and suppresses silenced alerts', async () => {
    const received = [];
    const srv = await startLocalServer(async (req, res) => {
      const { parsed } = await readJsonBody(req);
      received.push({ path: req.url, parsed });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });

    const emitter = new EventEmitter();
    notif.setAlertEventsEmitterForTest(emitter);
    notif.startNotificationDispatcher();

    try {
      const defaultCh = await notif.createChannel({
        name: 'Default Discord',
        channelType: 'discord',
        isDefault: true,
        config: { webhookUrl: `${srv.baseUrl}/default` },
      });

      const ackOnlyCh = await notif.createChannel({
        name: 'Ack Webhook',
        channelType: 'webhook',
        isDefault: false,
        config: { url: `${srv.baseUrl}/ack-only` },
      });

      // Pending incident should be ignored
      const pendingRes = await notif.handleAlertLifecycleEvent({
        type: 'firing',
        incident: makeIncident({ id: 'inc-pending', status: 'pending' }),
      });
      assert.equal(pendingRes.length, 0);

      // Firing critical routes via seeded policy-default to defaultCh
      const fireRes = await notif.handleAlertLifecycleEvent({
        type: 'firing',
        incident: makeIncident({ id: 'inc-route-1', severity: 'critical' }),
        rule: SAMPLE_RULE,
      });
      assert.equal(fireRes.length, 1);
      assert.equal(fireRes[0].channelId, defaultCh.id);
      assert.equal(fireRes[0].status, 'sent');

      // Custom policy for acknowledged events on shoplite-orders
      notif.createPolicy({
        name: 'Orders Ack Policy',
        match: { services: ['shoplite-orders'] },
        channelIds: [ackOnlyCh.id],
        notifyOn: ['acknowledged'],
      });

      const ackRes = await notif.handleAlertLifecycleEvent({
        type: 'acknowledged',
        incident: makeIncident({ id: 'inc-route-1', status: 'acknowledged' }),
      });
      assert.equal(ackRes.length, 1);
      assert.equal(ackRes[0].channelId, ackOnlyCh.id);
      assert.equal(ackRes[0].status, 'sent');

      // Create silence matching shoplite-orders
      const silence = notif.createSilence({
        name: 'Orders Maintenance',
        match: { service: 'shoplite-orders', severity: 'critical' },
        durationMinutes: 30,
        reason: 'DB migration',
      });
      assert.ok(silence.id);
      assert.equal(
        notif.isSilenced({
          service: 'shoplite-orders',
          severity: 'critical',
          ruleId: 'rule-high-err',
        }),
        true
      );
      assert.equal(
        notif.isSilenced({
          service: 'shoplite-api',
          severity: 'critical',
          ruleId: 'rule-high-err',
        }),
        false
      );

      const countBeforeSilence = received.length;
      const silencedDeliveries = await notif.handleAlertLifecycleEvent({
        type: 'firing',
        incident: makeIncident({ id: 'inc-silenced-1' }),
      });
      assert.equal(received.length, countBeforeSilence);
      assert.equal(silencedDeliveries.length, 1);
      assert.equal(silencedDeliveries[0].status, 'suppressed');
      assert.equal(silencedDeliveries[0].reason, 'silenced');

      const incDeliveries = notif.getDeliveriesForIncident('inc-silenced-1');
      assert.equal(incDeliveries.length, 1);
      assert.equal(incDeliveries[0].status, 'suppressed');
    } finally {
      notif.setAlertEventsEmitterForTest(null);
      await srv.close();
    }
  });

  it('retries with exponential backoff on 5xx responses and records failure after 3 attempts', async () => {
    let callCount = 0;
    const srv = await startLocalServer((req, res) => {
      callCount += 1;
      if (callCount <= 2) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Service Unavailable');
        return;
      }
      if (req.url === '/always-fail') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal Server Error');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });

    try {
      const flakyCh = await notif.createChannel({
        name: 'Flaky Hook',
        channelType: 'webhook',
        config: { url: `${srv.baseUrl}/flaky` },
      });

      const okDelivery = await notif.sendTestNotification(flakyCh.id);
      assert.equal(okDelivery.status, 'sent');
      assert.equal(okDelivery.attempts, 3);
      assert.equal(callCount, 3);

      const failCh = await notif.createChannel({
        name: 'Always Fail Hook',
        channelType: 'webhook',
        config: { url: `${srv.baseUrl}/always-fail` },
      });

      const failedDelivery = await notif.sendTestNotification(failCh.id);
      assert.equal(failedDelivery.status, 'failed');
      assert.equal(failedDelivery.attempts, 3);
      assert.equal(failedDelivery.statusCode, 500);
    } finally {
      await srv.close();
    }
  });

  it('enforces per-channel rate limit of 20 sends/min and records rate_limited', async () => {
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });

    try {
      const ch = await notif.createChannel({
        name: 'High Volume Hook',
        channelType: 'webhook',
        config: { url: `${srv.baseUrl}/rl` },
      });

      for (let i = 0; i < 20; i += 1) {
        const del = await notif.sendTestNotification(ch.id);
        assert.equal(del.status, 'sent');
      }

      const overLimit = await notif.sendTestNotification(ch.id);
      assert.equal(overLimit.status, 'rate_limited');
      assert.equal(overLimit.reason, 'rate_limit_exceeded');
    } finally {
      await srv.close();
    }
  });

  it('persists channels, policies, silences, and deliveries across store reload with 0600 permissions', async () => {
    notif.setEmailSenderForTest(async () => ({ messageId: '<test-msg-1@pulsegrid.dev>' }));

    const emailCh = await notif.createChannel({
      name: 'OnCall Email',
      channelType: 'email',
      config: {
        host: '127.0.0.1',
        port: 2525,
        from: 'alerts@pulsegrid.dev',
        to: 'oncall@pulsegrid.dev',
        pass: 'smtp-secret-7777',
      },
    });
    const del = await notif.sendTestNotification(emailCh.id);
    assert.equal(del.status, 'sent');

    notif.createSilence({
      name: 'Persisted Silence',
      match: { service: 'db' },
      durationMinutes: 15,
    });

    const filePath = notif.notificationStore.getFilePath();
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    notif.notificationStore.reload();
    assert.equal(notif.notificationStore.channels.length, 1);
    assert.equal(notif.notificationStore.channels[0].config.pass, 'smtp-secret-7777');
    assert.equal(notif.notificationStore.silences.length, 1);
    assert.equal(notif.notificationStore.deliveries.length, 1);
  });

  it('serves all HTTP notification & silence routes via Express', async () => {
    const app = express();
    app.use(express.json());
    notif.registerNotificationRoutes(app);

    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => {
        const addr = s.address();
        resolve({ server: s, baseUrl: `http://127.0.0.1:${addr.port}` });
      });
    });

    const receiver = await startLocalServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });

    try {
      const typesResp = await fetch(`${srv.baseUrl}/api/notifications/channel-types`);
      assert.equal(typesResp.status, 200);
      const typesJson = await typesResp.json();
      assert.equal(typesJson.channelTypes.length, 9);

      const createResp = await fetch(`${srv.baseUrl}/api/notifications/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'API Slack',
          channelType: 'slack',
          config: { webhookUrl: `${receiver.baseUrl}/slack-hook` },
        }),
      });
      assert.equal(createResp.status, 201);
      const created = await createResp.json();

      const testResp = await fetch(
        `${srv.baseUrl}/api/notifications/channels/${created.channel.id}/test`,
        { method: 'POST' }
      );
      assert.equal(testResp.status, 200);
      const testJson = await testResp.json();
      assert.equal(testJson.ok, true);
      assert.equal(testJson.delivery.status, 'sent');

      const silResp = await fetch(`${srv.baseUrl}/api/silences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'API Silence',
          durationMinutes: 10,
          match: { service: 'checkout' },
        }),
      });
      assert.equal(silResp.status, 201);

      const statsResp = await fetch(`${srv.baseUrl}/api/notifications/stats`);
      assert.equal(statsResp.status, 200);
      const statsJson = await statsResp.json();
      assert.equal(statsJson.sent, 1);
      assert.equal(statsJson.activeSilences, 1);
      assert.equal(statsJson.enabledChannels, 1);
    } finally {
      await new Promise((res) => srv.server.close(() => res()));
      await receiver.close();
    }
  });
});
