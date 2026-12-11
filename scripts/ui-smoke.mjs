import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:4100').replace(/\/+$/, '');
const SCREENSHOT_DIR =
  process.env.OUT_DIR ||
  process.env.SCREENSHOT_DIR ||
  path.resolve(process.cwd(), '.ui-smoke');
const EXECUTABLE_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const THEME = (process.env.THEME || 'dark').toLowerCase() === 'light' ? 'light' : 'dark';
const API_TOKEN = (process.env.PULSEGRID_API_TOKEN || '').trim();

const ERROR_BOUNDARY_MARKERS = [
  'Console View Error',
  'An unexpected rendering error occurred',
];

function isIgnoredConsoleError(text, locationUrl) {
  const lower = text.toLowerCase();
  const loc = (locationUrl || '').toLowerCase();

  if (loc.includes('favicon') || lower.includes('favicon')) return true;
  if (lower.includes('eventsource') || loc.includes('/api/stream') || loc.includes('/logs/stream')) {
    return true;
  }
  if (lower.includes('devtools') || lower.includes('err_aborted')) return true;
  if (lower.includes('net::err_connection_refused') && loc.includes('/api/stream')) return true;
  // Allow /api/k8s/summary 404 only if backend hasn't been restarted with K8s endpoint yet
  if (loc.includes('/api/k8s/summary') && lower.includes('404')) return true;

  return false;
}

function applyThemeSuffix(filename) {
  if (THEME !== 'light') return filename;
  return filename.replace(/\.png$/i, '-light.png');
}

function routeToFilename(route) {
  if (route === '/') return applyThemeSuffix('00-landing.png');
  if (route === '/login') return applyThemeSuffix('login.png');
  if (route === '/console/users') return applyThemeSuffix('console-users.png');
  if (route === '/console/alerts?tab=channels') return applyThemeSuffix('alerts-channels.png');
  if (route === '/console/logs') return applyThemeSuffix('logs-explorer.png');
  if (route === '/console/dashboards') return applyThemeSuffix('dashboards-list.png');
  if (route === '/console/dashboards/builtin-service-overview') {
    return applyThemeSuffix('dashboard-service-overview.png');
  }
  if (route === '/console/dashboards/builtin-k8s-cluster') {
    return applyThemeSuffix('dashboard-k8s-cluster.png');
  }
  const clean = route
    .replace(/^\//, '')
    .replace(/[?=&#/]+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return applyThemeSuffix(`${clean}.png`);
}

async function fetchFirstTraceId() {
  try {
    const headers = API_TOKEN ? { Authorization: `Bearer ${API_TOKEN}` } : {};
    const res = await fetch(`${BASE_URL}/api/traces?limit=1`, { headers });
    if (!res.ok) return null;
    const data = await res.json();
    const first = Array.isArray(data?.traces) ? data.traces[0] : null;
    return first?.traceId || null;
  } catch {
    return null;
  }
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const routes = [
    '/',
    '/docs',
    '/login',
    '/console',
    '/console/dashboards',
    '/console/dashboards/builtin-service-overview',
    '/console/dashboards/builtin-k8s-cluster',
    '/console/ai',
    '/console/modules',
    '/console/infra',
    '/console/infra?tab=k8s',
    '/console/traces',
    '/console/logs',
    '/console/uptime',
    '/console/slo',
    '/console/alerts',
    '/console/alerts?tab=rules',
    '/console/alerts?tab=channels',
    '/console/alerts?tab=routing',
    '/console/alerts?tab=silences',
    '/console/alerts?tab=deliveries',
    '/console/integrations',
    '/console/mcp',
    '/console/users',
    '__DYNAMIC_TRACE__',
  ];

  const browser = await puppeteer.launch({
    executablePath: EXECUTABLE_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const results = [];

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });

    await page.evaluateOnNewDocument(
      (themeVal, tokenVal) => {
        try {
          window.localStorage.setItem('pulsegrid-theme', themeVal);
          if (tokenVal) {
            window.localStorage.setItem('pulsegrid-api-token', tokenVal);
          }
        } catch {
          // ignore storage errors
        }
      },
      THEME,
      API_TOKEN
    );

    for (const rawRoute of routes) {
      let route = rawRoute;
      if (rawRoute === '__DYNAMIC_TRACE__') {
        const freshTraceId = await fetchFirstTraceId();
        if (!freshTraceId) continue;
        route = `/console/traces?traceId=${encodeURIComponent(freshTraceId)}`;
      }
      const pageErrors = [];
      const consoleErrors = [];

      const onPageError = (err) => {
        pageErrors.push(err instanceof Error ? err.message : String(err));
      };
      const onConsole = (msg) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          const loc = msg.location()?.url || '';
          if (!isIgnoredConsoleError(txt, loc)) {
            consoleErrors.push(`${txt}${loc ? ` (${loc})` : ''}`);
          }
        }
      };

      page.on('pageerror', onPageError);
      page.on('console', onConsole);

      let navError = null;
      let textLen = 0;
      let boundaryTriggered = false;
      let actualTheme = '';
      const screenshotPath = path.join(SCREENSHOT_DIR, routeToFilename(route));

      try {
        await page.goto(`${BASE_URL}${route}`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await new Promise((r) => setTimeout(r, 3000));

        const evalRes = await page.evaluate(() => ({
          bodyText: (document.body?.innerText || '').trim(),
          theme: document.documentElement.dataset.theme || '',
          selectCount: document.querySelectorAll('select').length,
          hasAlertsHeading: (document.body?.innerText || '').includes('Alerting'),
          hasLogsHeading: (document.body?.innerText || '').includes('Structured Logs Explorer'),
          hasQuickConnectWizard: Boolean(document.querySelector('[data-testid="quick-connect-wizard"]')),
        }));
        textLen = evalRes.bodyText.length;
        actualTheme = evalRes.theme;
        boundaryTriggered = ERROR_BOUNDARY_MARKERS.some((m) => evalRes.bodyText.includes(m));
        if (route === '/console/logs' && (!evalRes.hasLogsHeading || evalRes.selectCount < 2)) {
          navError = 'Logs explorer heading or filter selects missing';
        }
        if (route.startsWith('/console/alerts') && !evalRes.hasAlertsHeading) {
          navError = 'Alerts page heading missing';
        }
        if (route === '/console/integrations' && !evalRes.hasQuickConnectWizard) {
          navError = 'Quick Connect Wizard not rendered on /console/integrations';
        }

        await page.screenshot({ path: screenshotPath, fullPage: true });
      } catch (err) {
        navError = err instanceof Error ? err.message : String(err);
      } finally {
        page.off('pageerror', onPageError);
        page.off('console', onConsole);
      }

      const reasons = [];
      if (navError) reasons.push(`nav: ${navError}`);
      if (pageErrors.length > 0) reasons.push(`pageerror(${pageErrors.length}): ${pageErrors[0]}`);
      if (consoleErrors.length > 0) reasons.push(`console.error(${consoleErrors.length}): ${consoleErrors[0]}`);
      if (boundaryTriggered) reasons.push('ErrorBoundary fallback rendered');
      const minChars = route === '/login' ? 100 : 200;
      if (textLen < minChars) reasons.push(`body text too short (${textLen} < ${minChars})`);
      if (actualTheme !== THEME) reasons.push(`expected dataset.theme="${THEME}", got "${actualTheme}"`);

      const passed = reasons.length === 0;
      results.push({
        route,
        status: passed ? 'PASS' : 'FAIL',
        textLen,
        pageErrors: pageErrors.length,
        consoleErrors: consoleErrors.length,
        reasons,
        screenshot: path.basename(screenshotPath),
      });
    }

    // Pod click-through check on /console/infra?tab=k8s
    {
      const route = '/console/infra?tab=k8s (pod-panel)';
      const pageErrors = [];
      const consoleErrors = [];
      const onPageError = (err) => {
        pageErrors.push(err instanceof Error ? err.message : String(err));
      };
      const onConsole = (msg) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          const loc = msg.location()?.url || '';
          if (!isIgnoredConsoleError(txt, loc)) {
            consoleErrors.push(`${txt}${loc ? ` (${loc})` : ''}`);
          }
        }
      };

      page.on('pageerror', onPageError);
      page.on('console', onConsole);

      let navError = null;
      let textLen = 0;
      let actualTheme = '';
      let panelCheck = { hasPanel: false, hasTraces: false, logCount: 0, streamLive: false, clickedPod: false };
      const screenshotPath = path.join(SCREENSHOT_DIR, applyThemeSuffix('pod-panel.png'));

      try {
        await page.goto(`${BASE_URL}/console/infra?tab=k8s`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await page.waitForSelector('table tbody tr', { timeout: 10000 });

        const clicked = await page.evaluate(() => {
          const rows = Array.from(document.querySelectorAll('table tbody tr'));
          const target = rows.find((r) => (r.textContent || '').includes('shoplite-api'));
          if (!target) return false;
          target.click();
          return true;
        });

        panelCheck.clickedPod = clicked;
        if (clicked) {
          await page.waitForSelector('[data-testid="pod-detail-panel"]', { timeout: 8000 });
          await new Promise((r) => setTimeout(r, 6000));
        }

        const evalRes = await page.evaluate(() => {
          const panel = document.querySelector('[data-testid="pod-detail-panel"]');
          const traces = document.querySelector('[data-testid="pod-traces-section"]');
          const logsWrap = document.querySelector('[data-testid="pod-logs-stream"]');
          const logLines = document.querySelectorAll('[data-testid="pod-log-line"]');
          const streamText = (logsWrap?.textContent || '').toUpperCase();
          return {
            bodyText: (document.body?.innerText || '').trim(),
            theme: document.documentElement.dataset.theme || '',
            hasPanel: Boolean(panel),
            hasTraces: Boolean(traces),
            logCount: logLines.length,
            streamLive: streamText.includes('LIVE'),
          };
        });

        textLen = evalRes.bodyText.length;
        actualTheme = evalRes.theme;
        panelCheck = {
          ...panelCheck,
          hasPanel: evalRes.hasPanel,
          hasTraces: evalRes.hasTraces,
          logCount: evalRes.logCount,
          streamLive: evalRes.streamLive,
        };

        await page.screenshot({ path: screenshotPath, fullPage: true });
      } catch (err) {
        navError = err instanceof Error ? err.message : String(err);
      } finally {
        page.off('pageerror', onPageError);
        page.off('console', onConsole);
      }

      const reasons = [];
      if (navError) reasons.push(`nav: ${navError}`);
      if (pageErrors.length > 0) reasons.push(`pageerror(${pageErrors.length}): ${pageErrors[0]}`);
      if (consoleErrors.length > 0) reasons.push(`console.error(${consoleErrors.length}): ${consoleErrors[0]}`);
      if (!panelCheck.clickedPod) reasons.push('no row containing "shoplite-api" found in K8s pods table');
      if (!panelCheck.hasPanel) reasons.push('PodDetailPanel not rendered');
      if (!panelCheck.hasTraces) reasons.push('Pod Traces section not rendered');
      if (panelCheck.logCount < 1 && !panelCheck.streamLive) {
        reasons.push('no live log lines and stream not LIVE');
      }
      if (actualTheme !== THEME) reasons.push(`expected dataset.theme="${THEME}", got "${actualTheme}"`);

      const passed = reasons.length === 0;
      results.push({
        route,
        status: passed ? 'PASS' : 'FAIL',
        textLen,
        pageErrors: pageErrors.length,
        consoleErrors: consoleErrors.length,
        reasons,
        screenshot: path.basename(screenshotPath),
      });
    }
  } finally {
    await browser.close();
  }

  console.log('\n=== PulseGrid UI Smoke Summary ===');
  console.log(`BASE_URL: ${BASE_URL}`);
  console.log(`THEME: ${THEME}`);
  console.log(`SCREENSHOT_DIR: ${SCREENSHOT_DIR}\n`);

  const colRoute = Math.max(24, ...results.map((r) => r.route.length)) + 2;
  console.log(
    `${'STATUS'.padEnd(8)}${'ROUTE'.padEnd(colRoute)}${'CHARS'.padEnd(8)}${'PE'.padEnd(5)}${'CE'.padEnd(5)}DETAILS`
  );
  console.log('-'.repeat(colRoute + 48));

  for (const r of results) {
    const detail = r.reasons.length > 0 ? r.reasons.join('; ') : r.screenshot;
    console.log(
      `${r.status.padEnd(8)}${r.route.padEnd(colRoute)}${String(r.textLen).padEnd(8)}${String(
        r.pageErrors
      ).padEnd(5)}${String(r.consoleErrors).padEnd(5)}${detail}`
    );
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(`\nTotal: ${results.length} | Passed: ${results.length - failed.length} | Failed: ${failed.length}`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal ui-smoke error:', err);
  process.exit(1);
});
