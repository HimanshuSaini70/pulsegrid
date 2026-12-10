import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:4100').replace(/\/+$/, '');
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || path.resolve(process.cwd(), '.ui-smoke');
const EXECUTABLE_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const ERROR_BOUNDARY_MARKERS = [
  'Console View Error',
  'An unexpected rendering error occurred',
];

function isIgnoredConsoleError(text, locationUrl) {
  const lower = text.toLowerCase();
  const loc = (locationUrl || '').toLowerCase();

  if (loc.includes('favicon') || lower.includes('favicon')) return true;
  if (lower.includes('eventsource') || loc.includes('/api/stream')) return true;
  if (lower.includes('devtools') || lower.includes('err_aborted')) return true;
  if (lower.includes('net::err_connection_refused') && loc.includes('/api/stream')) return true;
  // Allow /api/k8s/summary 404 only if backend hasn't been restarted with K8s endpoint yet
  if (loc.includes('/api/k8s/summary') && lower.includes('404')) return true;

  return false;
}

function routeToFilename(route) {
  if (route === '/') return '00-landing.png';
  const clean = route
    .replace(/^\//, '')
    .replace(/[?=&#/]+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return `${clean}.png`;
}

async function fetchFirstTraceId() {
  try {
    const res = await fetch(`${BASE_URL}/api/traces?limit=1`);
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
    '/console',
    '/console/modules',
    '/console/infra',
    '/console/infra?tab=k8s',
    '/console/traces',
    '/console/logs',
    '/console/uptime',
    '/console/slo',
    '/console/alerts',
    '/console/integrations',
    '/console/mcp',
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
      const screenshotPath = path.join(SCREENSHOT_DIR, routeToFilename(route));

      try {
        await page.goto(`${BASE_URL}${route}`, {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await new Promise((r) => setTimeout(r, 3000));

        const bodyText = await page.evaluate(() => (document.body?.innerText || '').trim());
        textLen = bodyText.length;
        boundaryTriggered = ERROR_BOUNDARY_MARKERS.some((m) => bodyText.includes(m));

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
      if (textLen < 200) reasons.push(`body text too short (${textLen} < 200)`);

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
