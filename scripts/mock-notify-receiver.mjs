#!/usr/bin/env node
import crypto from 'node:crypto';
import http from 'node:http';

const PORT = Number(process.env.PORT || 4199);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_ITEMS = 100;

const receivedItems = [];

function verifyPulseGridSignature(rawBody, signatureHeader, secret) {
  if (!secret || typeof signatureHeader !== 'string') {
    return false;
  }
  const expected = `sha256=${crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex')}`;
  const a = Buffer.from(signatureHeader.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    const maxBytes = 2 * 1024 * 1024;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const method = (req.method || 'GET').toUpperCase();
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const reqPath = url.pathname + url.search;

  if (method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, { status: 'ok', count: receivedItems.length });
    return;
  }

  if (method === 'GET' && url.pathname === '/received') {
    sendJson(res, 200, {
      count: receivedItems.length,
      items: receivedItems,
    });
    return;
  }

  if (method === 'DELETE' && url.pathname === '/received') {
    receivedItems.length = 0;
    sendJson(res, 200, { ok: true, count: 0 });
    return;
  }

  if (method === 'POST' || method === 'PUT') {
    try {
      const rawBody = await readRequestBody(req);
      let parsedBody = rawBody;
      try {
        parsedBody = rawBody.length > 0 ? JSON.parse(rawBody) : null;
      } catch {
        parsedBody = rawBody;
      }

      const hmacSecret = process.env.HMAC_SECRET || '';
      const sigHeader = req.headers['x-pulsegrid-signature'];
      const signatureValid = hmacSecret
        ? verifyPulseGridSignature(rawBody, sigHeader, hmacSecret)
        : false;

      const entry = {
        id: `rcv-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        method,
        path: reqPath,
        headers: req.headers,
        payload: parsedBody,
        rawBody,
        signatureValid,
        timestamp: new Date().toISOString(),
      };

      receivedItems.unshift(entry);
      if (receivedItems.length > MAX_ITEMS) {
        receivedItems.length = MAX_ITEMS;
      }

      sendJson(res, 200, {
        ok: true,
        id: entry.id,
        path: entry.path,
        signatureValid: entry.signatureValid,
        timestamp: entry.timestamp,
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to read request body',
      });
    }
    return;
  }

  sendJson(res, 404, { error: `Not found: ${method} ${url.pathname}` });
});

server.listen(PORT, HOST, () => {
  console.log(`[mock-notify-receiver] Listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
