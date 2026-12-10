'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { context, trace, SpanStatusCode } = require('@opentelemetry/api');
const { log, runWithRequestContext } = require('./log');

const SERVICE_ROLE = process.env.SERVICE_ROLE === 'orders' ? 'orders' : 'api';
const PORT = Number(process.env.PORT || (SERVICE_ROLE === 'orders' ? 8081 : 8080));
const ORDERS_URL = (process.env.ORDERS_URL || 'http://shoplite-orders:8081').replace(/\/+$/, '');
const PAYMENT_FAILURE_RATE = Number.isFinite(Number(process.env.PAYMENT_FAILURE_RATE))
  ? Number(process.env.PAYMENT_FAILURE_RATE)
  : 0.03;

const pool = new Pool({
  host: process.env.PGHOST || 'postgres',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'shoplite',
  password: process.env.PGPASSWORD || 'shoplite',
  database: process.env.PGDATABASE || 'shoplite',
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

const SEED_PRODUCTS = [
  { name: 'PulsePro Wireless Headphones', category: 'Audio', description: 'Active noise-cancelling studio headphones with 40h battery life.', price_cents: 19900, stock: 24, image_emoji: '🎧' },
  { name: 'CloudKey Mechanical Keyboard', category: 'Peripherals', description: 'Hot-swappable 75% aluminum keyboard with tactile switches.', price_cents: 14900, stock: 18, image_emoji: '⌨️' },
  { name: 'KubeWatch Smart Tracker', category: 'Wearables', description: 'AMOLED fitness & sleep monitor with 10-day battery.', price_cents: 12900, stock: 30, image_emoji: '⌚' },
  { name: 'TraceBeam 4K Webcam', category: 'Video', description: 'Dual-pixel autofocus HDR camera for crisp remote calls.', price_cents: 11900, stock: 15, image_emoji: '📷' },
  { name: 'NanoDock USB-C Hub', category: 'Accessories', description: '11-in-1 Thunderbolt 4 desktop dock with 100W PD.', price_cents: 8900, stock: 35, image_emoji: '🔌' },
  { name: 'AeroMesh Ergonomic Mouse', category: 'Peripherals', description: 'Ultra-lightweight 58g wireless optical mouse.', price_cents: 6900, stock: 40, image_emoji: '🖱️' },
  { name: 'VoltBrick 20K Power Bank', category: 'Power', description: '65W laptop-grade USB-C portable fast charger.', price_cents: 5900, stock: 28, image_emoji: '🔋' },
  { name: 'LumenBar Monitor Light', category: 'Lighting', description: 'Asymmetric anti-glare desk lamp with wireless dimmer.', price_cents: 4900, stock: 22, image_emoji: '💡' },
  { name: 'SonicPod Mini Speaker', category: 'Audio', description: '360-degree waterproof portable Bluetooth speaker.', price_cents: 7900, stock: 26, image_emoji: '🔊' },
  { name: 'StealthPad Desk Mat', category: 'Accessories', description: 'Stitched micro-weave XXL desk pad (900x400mm).', price_cents: 2900, stock: 50, image_emoji: '🧩' },
  { name: 'NVMe Vault 2TB SSD', category: 'Storage', description: 'Pocket rugged external SSD with 2000MB/s read speeds.', price_cents: 17900, stock: 14, image_emoji: '💾' },
  { name: 'ZeroLatency Studio Mic', category: 'Audio', description: 'Cardioid USB-C/XLR podcast microphone with shock mount.', price_cents: 13900, stock: 19, image_emoji: '🎙️' },
];

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EPIPE',
  '57P01',
  '57P02',
  '57P03',
  '08000',
  '08003',
  '08006',
]);

let dbHealthy = false;
let dbRecentlyUnhealthy = false;
let healthyStreak = 0;
let schemaInitPromise = null;
let tablesReady = false;
let ordersRecentlyUnhealthy = false;
let ordersHealthyStreak = 0;
let waitForTablesPromise = null;
let sharedRedis = null;

pool.on('error', (err) => {
  markUnhealthy();
  log('error', 'Unexpected Postgres pool error', errorAttrs(err));
});

function errorAttrs(err, extra = {}) {
  if (!err) return extra;
  return {
    ...extra,
    'error.name': err.name || 'Error',
    'error.message': err.message || String(err),
    ...(err.stack ? { 'error.stack': err.stack } : {}),
  };
}

function formatUserAgent(raw) {
  if (!raw) return 'unknown';
  const cleaned = String(raw).replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return 'unknown';
  return cleaned.length > 64 ? `${cleaned.slice(0, 61)}...` : cleaned;
}

function extractClientIp(req) {
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  if (forwarded) {
    const first = String(forwarded).split(',')[0].trim();
    if (first) return first;
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function resolveRequestId(req) {
  const incoming = req.headers && req.headers['x-request-id'];
  if (incoming) {
    const cleaned = String(incoming).replace(/[\r\n\t]+/g, '').trim();
    if (cleaned) return cleaned.slice(0, 64);
  }
  return `req-${crypto.randomBytes(6).toString('hex')}`;
}

function resolveHttpRoute(req, fallbackPath) {
  if (req.route && typeof req.route.path === 'string') {
    const full = `${req.baseUrl || ''}${req.route.path}`;
    return full || '/';
  }
  return fallbackPath;
}

function createAccessLogMiddleware() {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();
    const reqCtx = context.active();
    const rawPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
    const requestId = resolveRequestId(req);

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
      const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
      const status = res.statusCode;
      const isProbe = rawPath === '/healthz' || rawPath === '/metrics';

      let level = 'info';
      if (status >= 500) {
        level = 'error';
      } else if (status >= 400) {
        level = 'warn';
      } else if (isProbe) {
        level = 'debug';
      }

      context.with(reqCtx, () => {
        log(level, `${req.method} ${rawPath} ${status} ${durationMs}ms`, {
          method: req.method,
          path: rawPath,
          status,
          durationMs,
          clientIp: extractClientIp(req),
          userAgent: formatUserAgent(req.headers && req.headers['user-agent']),
          request_id: requestId,
          'http.route': resolveHttpRoute(req, rawPath),
        });
      });
    });

    runWithRequestContext({ requestId }, next);
  };
}

function inferQueryMeta(sql) {
  const normalized = String(sql || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (normalized.startsWith('SELECT PG_SLEEP')) {
    return { queryName: 'pg_sleep', op: 'SELECT', table: 'pg_sleep' };
  }
  if (normalized.startsWith('SELECT 1')) {
    return { queryName: 'health_ping', op: 'SELECT', table: 'health' };
  }
  if (normalized.startsWith('SELECT TO_REGCLASS')) {
    return { queryName: 'check_tables', op: 'SELECT', table: 'pg_catalog' };
  }
  if (normalized.includes('FROM ORDERS O')) {
    return { queryName: 'list_orders', op: 'SELECT', table: 'orders' };
  }
  if (normalized.includes('SUM(TOTAL_CENTS)')) {
    return { queryName: 'stats_orders_agg', op: 'SELECT', table: 'orders' };
  }
  if (normalized.includes('LOW_STOCK_COUNT') && normalized.includes('GROUP BY CATEGORY')) {
    return { queryName: 'inventory_by_category', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('LOW_STOCK_COUNT')) {
    return { queryName: 'stats_products_agg', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('LEFT JOIN ORDERS')) {
    return { queryName: 'stats_top_products', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('WHERE NAME ILIKE')) {
    return { queryName: 'search_products', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('WHERE CATEGORY =')) {
    return { queryName: 'list_recommendations', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('WHERE ID = $1')) {
    return { queryName: 'get_product_by_id', op: 'SELECT', table: 'products' };
  }
  if (normalized.includes('FROM PRODUCTS ORDER BY')) {
    return { queryName: 'list_products', op: 'SELECT', table: 'products' };
  }
  if (normalized.startsWith('UPDATE PRODUCTS')) {
    return { queryName: 'update_product_stock', op: 'UPDATE', table: 'products' };
  }
  if (normalized.startsWith('INSERT INTO ORDERS')) {
    return { queryName: 'insert_order', op: 'INSERT', table: 'orders' };
  }
  const opMatch = normalized.match(/^(SELECT|INSERT|UPDATE|DELETE)\b/);
  const tableMatch = normalized.match(/\b(?:FROM|INTO|UPDATE)\s+([A-Z0-9_]+)/);
  return {
    queryName: 'sql_query',
    op: opMatch ? opMatch[1] : 'SQL',
    table: tableMatch ? tableMatch[1].toLowerCase() : 'unknown',
  };
}

const ALLOWED_PAYMENT_METHODS = new Set(['card', 'apple_pay', 'wallet', 'bank_transfer']);
function normalizePaymentMethod(raw) {
  const normalized = String(raw || 'card').trim().toLowerCase();
  return ALLOWED_PAYMENT_METHODS.has(normalized) ? normalized : 'card';
}

function markUnhealthy() {
  dbHealthy = false;
  dbRecentlyUnhealthy = true;
  healthyStreak = 0;
  tablesReady = false;
  ordersRecentlyUnhealthy = true;
  ordersHealthyStreak = 0;
}

function isUndefinedTableError(err) {
  return Boolean(err && err.code === '42P01');
}

function isConnectionError(err) {
  if (!err) return false;
  if (CONNECTION_ERROR_CODES.has(err.code)) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('connection terminated') ||
    msg.includes('econnrefused') ||
    msg.includes('timeout expired') ||
    msg.includes('the database system is starting up')
  );
}

function parsePositiveInt(val) {
  if (typeof val === 'number') {
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const parsed = Number.parseInt(val.trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseStrictInt(val) {
  if (typeof val === 'number') {
    return Number.isInteger(val) && Number.isSafeInteger(val) ? val : null;
  }
  if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
    const parsed = Number.parseInt(val.trim(), 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function invalidateProductCaches(redis, ids) {
  if (!redis || redis.status !== 'ready') return;
  const keys = [];
  for (const id of ids) {
    keys.push(`product:${id}`, `rec:${id}`);
  }
  if (keys.length > 0) {
    const deleted = await redis.del(...keys).catch((err) => {
      log('warn', `Cache invalidation failed for ${keys.join(', ')}: ${err.message}`, errorAttrs(err, { operation: 'DEL', keys }));
      return 0;
    });
    log('debug', `Cache invalidated ${keys.length} keys (${deleted} deleted)`, {
      operation: 'DEL',
      keys,
      keyCount: keys.length,
      deletedCount: deleted,
    });
  }
}

async function waitForPostgres(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    try {
      await pool.query('SELECT 1');
      log('info', 'Connected to PostgreSQL', { role: SERVICE_ROLE, attempt });
      return;
    } catch (err) {
      log('warn', 'Waiting for PostgreSQL...', {
        role: SERVICE_ROLE,
        attempt,
        'error.message': err.message,
      });
      await sleep(1500);
    }
  }
  throw new Error('Timed out waiting for PostgreSQL after 60s');
}

async function ensureSchema() {
  if (schemaInitPromise) return schemaInitPromise;
  schemaInitPromise = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          description TEXT NOT NULL,
          price_cents INTEGER NOT NULL CHECK (price_cents > 0),
          stock INTEGER NOT NULL CHECK (stock >= 0),
          image_emoji TEXT NOT NULL DEFAULT '📦',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS orders (
          id SERIAL PRIMARY KEY,
          product_id INTEGER NOT NULL REFERENCES products(id),
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
          status TEXT NOT NULL DEFAULT 'confirmed',
          customer_email TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      const { rows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM products');
      if (rows[0].cnt === 0) {
        for (const p of SEED_PRODUCTS) {
          await pool.query(
            `INSERT INTO products (name, category, description, price_cents, stock, image_emoji)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [p.name, p.category, p.description, p.price_cents, p.stock, p.image_emoji]
          );
        }
        const seededIds = SEED_PRODUCTS.map((_, idx) => idx + 1);
        await invalidateProductCaches(sharedRedis, seededIds);
        log('info', 'Seeded products catalog', { count: SEED_PRODUCTS.length });
      }
      dbHealthy = true;
    } finally {
      schemaInitPromise = null;
    }
  })();
  return schemaInitPromise;
}

async function checkTablesExist() {
  const { rows } = await pool.query(
    `SELECT to_regclass('public.products') AS p, to_regclass('public.orders') AS o`
  );
  return Boolean(rows[0] && rows[0].p && rows[0].o);
}

async function waitForTables(timeoutMs = 60000, { throwOnTimeout = true } = {}) {
  if (waitForTablesPromise) return waitForTablesPromise;
  waitForTablesPromise = (async () => {
    try {
      const deadline = Date.now() + timeoutMs;
      let attempt = 0;
      while (Date.now() < deadline) {
        attempt += 1;
        try {
          if (await checkTablesExist()) {
            tablesReady = true;
            log('info', 'Verified products and orders tables exist', { attempt });
            return true;
          }
        } catch (err) {
          log('warn', 'Error checking schema readiness', { 'error.message': err.message });
        }
        log('info', 'Waiting for schema initialization by api service...', { attempt });
        await sleep(1500);
      }
      tablesReady = false;
      if (throwOnTimeout) {
        throw new Error('Timed out waiting for products and orders tables');
      }
      return false;
    } finally {
      waitForTablesPromise = null;
    }
  })();
  return waitForTablesPromise;
}

async function runPoolQuery(text, params, { onSuccess, onUndefinedTable, onConnectionError }) {
  const meta = inferQueryMeta(text);
  const startNs = process.hrtime.bigint();
  try {
    const res = await pool.query(text, params);
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    const rowCount = res.rowCount ?? 0;
    onSuccess();
    const attrs = {
      role: SERVICE_ROLE,
      queryName: meta.queryName,
      op: meta.op,
      table: meta.table,
      durationMs,
      rowCount,
    };
    if (durationMs >= 200) {
      log('warn', `Slow query ${meta.op} ${meta.table} (${rowCount} rows) ${durationMs}ms`, attrs);
    } else {
      log('debug', `DB query ${meta.op} ${meta.table} (${rowCount} rows) ${durationMs}ms`, attrs);
    }
    return res;
  } catch (err) {
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    if (isUndefinedTableError(err)) {
      const recoveredRes = await onUndefinedTable(err, meta);
      if (recoveredRes !== undefined) {
        return recoveredRes;
      }
    } else if (isConnectionError(err)) {
      onConnectionError();
    }
    log(
      'error',
      `DB query failed ${meta.op} ${meta.table} after ${durationMs}ms: ${err.message}`,
      errorAttrs(err, {
        role: SERVICE_ROLE,
        queryName: meta.queryName,
        op: meta.op,
        table: meta.table,
        durationMs,
        code: err.code,
      })
    );
    throw err;
  }
}

async function apiQuery(text, params = []) {
  return runPoolQuery(text, params, {
    onSuccess: () => {
      if (!dbHealthy) {
        dbHealthy = true;
      }
    },
    onUndefinedTable: async (err, meta) => {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
      log('warn', 'Missing schema detected (42P01), running self-healing ensureSchema()', errorAttrs(err, { queryName: meta.queryName }));
      await ensureSchema();
      return pool.query(text, params);
    },
    onConnectionError: () => {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
    },
  });
}

async function ordersQuery(text, params = []) {
  return runPoolQuery(text, params, {
    onSuccess: () => {
      tablesReady = true;
    },
    onUndefinedTable: async (err, meta) => {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
      log('warn', 'Orders service detected missing tables (42P01), waiting for schema recovery...', errorAttrs(err, { queryName: meta.queryName }));
      const recovered = await waitForTables(12000, { throwOnTimeout: false });
      return recovered ? pool.query(text, params) : undefined;
    },
    onConnectionError: () => {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
    },
  });
}

function recordErrorOnSpan(err) {
  const span = trace.getActiveSpan();
  if (span) {
    span.recordException(err);
    span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
  }
}

const ALLOWED_LOG_LEVELS = new Set(['mixed', 'info', 'warn', 'error', 'debug']);

function pickWeightedMixedLevel(seq) {
  const slot = seq % 20;
  if (slot < 11) return 'info'; // 55%
  if (slot < 15) return 'warn'; // 20%
  if (slot < 18) return 'error'; // 15%
  return 'debug'; // 10%
}

const SYNTHETIC_USER_AGENTS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'ShopLite-Mobile/2.4.1 (iOS 18.1)',
  'curl/8.11.1',
];

function buildSyntheticLogEntry(targetLevel, seq, mode) {
  const productId = (seq % SEED_PRODUCTS.length) + 1;
  const product = SEED_PRODUCTS[productId - 1];
  const orderId = 1000 + (seq % 900);
  const paymentMethods = ['card', 'apple_pay', 'wallet', 'bank_transfer'];
  const paymentMethod = paymentMethods[seq % paymentMethods.length];
  const requestId = `req-${(0x100000 + seq * 7919).toString(16)}`;
  const userAgent = SYNTHETIC_USER_AGENTS[seq % SYNTHETIC_USER_AGENTS.length];
  const clientIp = `10.244.0.${10 + (seq % 40)}`;
  const routeSpecs = [
    { method: 'GET', path: '/api/products', route: '/api/products', status: 200 },
    { method: 'GET', path: `/api/products/${productId}`, route: '/api/products/:id', status: 200 },
    { method: 'POST', path: '/api/orders', route: '/api/orders', status: 201 },
    { method: 'GET', path: '/api/stats', route: '/api/stats', status: 200 },
    { method: 'GET', path: '/api/search', route: '/api/search', status: 200 },
  ];
  const routeSpec = routeSpecs[seq % routeSpecs.length];

  if (targetLevel === 'info') {
    switch (seq % 5) {
      case 0: {
        const durationMs = Number((4.2 + (seq % 35) * 0.7).toFixed(2));
        return {
          msg: `${routeSpec.method} ${routeSpec.path} ${routeSpec.status} ${durationMs}ms`,
          attrs: {
            method: routeSpec.method,
            path: routeSpec.path,
            status: routeSpec.status,
            durationMs,
            clientIp,
            userAgent,
            request_id: requestId,
            'http.route': routeSpec.route,
          },
        };
      }
      case 1: {
        const itemCount = (seq % 3) + 1;
        const totalCents = product.price_cents * itemCount;
        return {
          msg: `Order #${orderId} created (${itemCount} items, $${(totalCents / 100).toFixed(2)}, ${paymentMethod})`,
          attrs: {
            orderId,
            productId,
            productName: product.name,
            itemCount,
            totalCents,
            paymentMethod,
            request_id: requestId,
          },
        };
      }
      case 2: {
        const durationMs = Number((7.2 + (seq % 18) * 1.1).toFixed(2));
        return {
          msg: `Payment authorized order #${orderId} via ${paymentMethod} in ${durationMs}ms`,
          attrs: {
            step: 'payment_settlement',
            orderId,
            paymentMethod,
            latencyMs: durationMs,
            durationMs,
            status: 'authorized',
            request_id: requestId,
          },
        };
      }
      case 3: {
        const itemCount = (seq % 2) + 1;
        const totalCents = product.price_cents * itemCount;
        return {
          msg: `Checkout completed for order #${orderId} (${itemCount} items, $${(totalCents / 100).toFixed(2)}, ${paymentMethod})`,
          attrs: {
            orderId,
            productId,
            itemCount,
            totalCents,
            paymentMethod,
            request_id: requestId,
          },
        };
      }
      default: {
        const durationMs = Number((6.4 + (seq % 14) * 0.8).toFixed(2));
        const path = `/api/recommendations/${productId}`;
        return {
          msg: `GET ${path} 200 ${durationMs}ms`,
          attrs: {
            method: 'GET',
            path,
            status: 200,
            durationMs,
            clientIp,
            userAgent,
            request_id: requestId,
            'http.route': '/api/recommendations/:id',
          },
        };
      }
    }
  }

  if (targetLevel === 'warn') {
    switch (seq % 5) {
      case 0:
        return {
          msg: '404 GET /api/nonexistent-route',
          attrs: {
            method: 'GET',
            path: '/api/nonexistent-route',
            status: 404,
            request_id: requestId,
          },
        };
      case 1: {
        const qty = 1 + (seq % 4);
        return {
          msg: `Inventory low: ${product.name} (${qty} left)`,
          attrs: {
            productId,
            productName: product.name,
            qty,
            remainingStock: qty,
            request_id: requestId,
          },
        };
      }
      case 2: {
        const durationMs = 220 + (seq % 180);
        return {
          msg: `Slow query SELECT products (5 rows) ${durationMs}ms`,
          attrs: {
            role: SERVICE_ROLE,
            queryName: 'stats_top_products',
            op: 'SELECT',
            table: 'products',
            durationMs,
            rowCount: 5,
            request_id: requestId,
          },
        };
      }
      case 3: {
        const available = seq % 4;
        return {
          msg: `Insufficient inventory for ${product.name}: requested 25, ${available} available`,
          attrs: {
            productId,
            productName: product.name,
            requested: 25,
            available,
            request_id: requestId,
          },
        };
      }
      default: {
        const waitMs = 18 + (seq % 45);
        const waitingCount = 1 + (seq % 3);
        return {
          msg: `DB connection pool wait (${waitingCount} waiting, ${waitMs}ms)`,
          attrs: {
            poolActive: 5,
            poolMax: 5,
            waitingCount,
            waitMs,
            request_id: requestId,
          },
        };
      }
    }
  }

  if (targetLevel === 'error') {
    switch (seq % 4) {
      case 0: {
        const err = new Error(`Deadlock detected while updating stock for product ${productId}`);
        err.name = 'DatabaseDeadlockError';
        const durationMs = 35 + (seq % 40);
        return {
          msg: `DB query failed UPDATE products after ${durationMs}ms: ${err.message}`,
          attrs: errorAttrs(err, {
            role: SERVICE_ROLE,
            queryName: 'update_product_stock',
            op: 'UPDATE',
            table: 'products',
            sqlState: '40P01',
            productId,
            orderId,
            durationMs,
            request_id: requestId,
          }),
        };
      }
      case 1: {
        const err = new Error('Upstream payment processor timed out after 5000ms');
        err.name = 'GatewayTimeoutError';
        return {
          msg: `Payment timeout order #${orderId} via ${paymentMethod} after 5000ms`,
          attrs: errorAttrs(err, {
            orderId,
            productId,
            paymentMethod,
            timeoutMs: 5000,
            request_id: requestId,
          }),
        };
      }
      case 2: {
        const err = new Error('Simulated downstream service failure');
        return {
          msg: `GET /api/error failed: ${err.message}`,
          attrs: errorAttrs(err, {
            'http.method': 'GET',
            'http.route': '/api/error',
            request_id: requestId,
          }),
        };
      }
      default: {
        const err = new Error('Redis socket closed unexpectedly (ECONNRESET)');
        err.name = 'RedisConnectionError';
        return {
          msg: `Redis cache write failed for product:${productId}: ${err.message}`,
          attrs: errorAttrs(err, {
            operation: 'SETEX',
            cacheKey: `product:${productId}`,
            code: 'ECONNRESET',
            request_id: requestId,
          }),
        };
      }
    }
  }

  // debug
  switch (seq % 4) {
    case 0:
      return {
        msg: `Cache hit product:${productId}`,
        attrs: {
          operation: 'GET',
          cacheKey: `product:${productId}`,
          productId,
          hit: true,
          request_id: requestId,
        },
      };
    case 1: {
      const durationMs = Number((2.1 + (seq % 7) * 0.6).toFixed(2));
      return {
        msg: `Cache miss product:${productId} -> loaded from DB in ${durationMs}ms`,
        attrs: {
          operation: 'SETEX',
          cacheKey: `product:${productId}`,
          productId,
          ttlSec: 30,
          durationMs,
          hit: false,
          request_id: requestId,
        },
      };
    }
    case 2: {
      const durationMs = Number((1.1 + (seq % 5) * 0.4).toFixed(2));
      return {
        msg: `DB query SELECT products (1 rows) ${durationMs}ms`,
        attrs: {
          role: SERVICE_ROLE,
          queryName: 'get_product_by_id',
          op: 'SELECT',
          table: 'products',
          durationMs,
          rowCount: 1,
          request_id: requestId,
        },
      };
    }
    default: {
      const durationMs = Number((0.8 + (seq % 3) * 0.3).toFixed(2));
      return {
        msg: `GET /healthz 200 ${durationMs}ms`,
        attrs: {
          method: 'GET',
          path: '/healthz',
          status: 200,
          durationMs,
          clientIp: '10.244.0.1',
          userAgent: 'kube-probe/1.31',
          request_id: requestId,
          'http.route': '/healthz',
        },
      };
    }
  }
}

function emitSyntheticLogBurst(count, level, mode) {
  const summary = { info: 0, warn: 0, error: 0, debug: 0 };
  for (let i = 0; i < count; i += 1) {
    const targetLevel = level === 'mixed' ? pickWeightedMixedLevel(i) : level;
    const { msg, attrs } = buildSyntheticLogEntry(targetLevel, i, mode);
    summary[targetLevel] += 1;
    log(
      targetLevel,
      msg,
      {
        ...attrs,
        synthetic: true,
        burstMode: mode,
        burstSeq: i + 1,
      },
      { force: true }
    );
  }
  return summary;
}

let lastGenerateLogsAt = 0;

function createApiApp(redis) {
  const app = express();
  app.use(express.json());
  app.use(createAccessLogMiddleware());

  app.get('/healthz', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      const hasTables = await checkTablesExist();
      if (!hasTables) {
        dbHealthy = false;
        return res.status(503).json({ status: 'unhealthy', error: 'Database schema not ready' });
      }
      dbHealthy = true;
      res.json({ status: 'ok', role: 'api' });
    } catch (err) {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
      log('error', 'Healthcheck failed', errorAttrs(err));
      res.status(503).json({ status: 'unhealthy', error: 'Service unavailable' });
    }
  });

  app.get('/api/health/deep', async (_req, res) => {
    const components = {
      postgres: { ok: false },
      redis: { ok: false },
      orders: { ok: false },
    };

    const pgStart = Date.now();
    try {
      await pool.query('SELECT 1');
      const hasTables = await checkTablesExist();
      if (!hasTables) {
        dbHealthy = false;
        components.postgres = { ok: false, latencyMs: Date.now() - pgStart, error: 'Database schema not ready' };
      } else {
        dbHealthy = true;
        components.postgres = { ok: true, latencyMs: Date.now() - pgStart };
      }
    } catch (err) {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
      log('warn', 'Deep healthcheck postgres failed', { 'error.message': err.message });
      components.postgres = { ok: false, latencyMs: Date.now() - pgStart, error: 'Database unavailable' };
    }

    const redisStart = Date.now();
    try {
      if (!redis) {
        throw new Error('Redis client not initialized');
      }
      const pong = await redis.ping();
      components.redis = {
        ok: pong === 'PONG',
        response: pong,
        latencyMs: Date.now() - redisStart,
      };
    } catch (err) {
      log('warn', 'Deep healthcheck redis failed', { 'error.message': err.message });
      components.redis = { ok: false, latencyMs: Date.now() - redisStart, error: 'Cache unavailable' };
    }

    const ordersStart = Date.now();
    try {
      const upstream = await fetch(`${ORDERS_URL}/healthz`, {
        signal: AbortSignal.timeout(3000),
      });
      components.orders = {
        ok: upstream.ok,
        status: upstream.status,
        latencyMs: Date.now() - ordersStart,
        ...(upstream.ok ? {} : { error: `Upstream HTTP ${upstream.status}` }),
      };
    } catch (err) {
      log('warn', 'Deep healthcheck orders failed', { 'error.message': err.message });
      components.orders = { ok: false, latencyMs: Date.now() - ordersStart, error: 'Orders service unavailable' };
    }

    const allHealthy = components.postgres.ok && components.redis.ok && components.orders.ok;
    res.status(allHealthy ? 200 : 503).json({
      status: allHealthy ? 'ok' : 'degraded',
      role: 'api',
      components,
    });
  });

  app.get('/api/products', async (_req, res, next) => {
    try {
      const { rows } = await apiQuery(
        'SELECT id, name, category, description, price_cents, stock, image_emoji, created_at FROM products ORDER BY id ASC'
      );
      res.json({ products: rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/products/:id', async (req, res, next) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/products/:id',
        reason: 'Invalid product id',
        rawId: String(req.params.id || '').slice(0, 32),
      });
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const cacheKey = `product:${id}`;
    try {
      if (redis && redis.status === 'ready') {
        const cached = await redis.get(cacheKey);
        if (cached) {
          log('debug', `Cache hit ${cacheKey}`, { operation: 'GET', cacheKey, productId: id, hit: true });
          return res.json({ product: JSON.parse(cached), cached: true });
        }
      } else {
        log('debug', `Cache bypassed for ${cacheKey} (redis ${redis ? redis.status : 'uninitialized'})`, {
          operation: 'GET',
          cacheKey,
          status: redis ? redis.status : 'uninitialized',
        });
      }

      const dbStartNs = process.hrtime.bigint();
      const { rows } = await apiQuery(
        'SELECT id, name, category, description, price_cents, stock, image_emoji, created_at FROM products WHERE id = $1',
        [id]
      );
      const dbDurationMs = Number((Number(process.hrtime.bigint() - dbStartNs) / 1e6).toFixed(2));
      if (rows.length === 0) {
        log('warn', `404 ${req.method} ${req.originalUrl.split('?')[0]} - product #${id} not found`, {
          method: req.method,
          path: req.originalUrl.split('?')[0],
          productId: id,
          status: 404,
        });
        return res.status(404).json({ error: 'Product not found' });
      }

      const product = rows[0];
      if (redis && redis.status === 'ready') {
        await redis.setex(cacheKey, 30, JSON.stringify(product));
      }
      log('debug', `Cache miss ${cacheKey} -> loaded from DB in ${dbDurationMs}ms`, {
        operation: 'SETEX',
        cacheKey,
        productId: id,
        ttlSec: 30,
        durationMs: dbDurationMs,
        hit: false,
      });
      return res.json({ product, cached: false });
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/products/:id/stock', async (req, res, next) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/products/:id/stock',
        reason: 'Invalid product id',
        rawId: String(req.params.id || '').slice(0, 32),
      });
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const delta = parseStrictInt(req.body && req.body.delta);
    if (delta === null) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/products/:id/stock',
        reason: 'delta must be an integer',
        productId: id,
      });
      return res.status(400).json({ error: 'delta must be an integer' });
    }

    try {
      const { rows } = await apiQuery(
        `UPDATE products
         SET stock = stock + $1
         WHERE id = $2 AND stock + $1 >= 0
         RETURNING id, name, category, description, price_cents, stock, image_emoji, created_at`,
        [delta, id]
      );

      if (rows.length === 0) {
        const existing = await apiQuery('SELECT id, stock FROM products WHERE id = $1', [id]);
        if (existing.rows.length === 0) {
          log('warn', `404 ${req.method} ${req.originalUrl.split('?')[0]} - product #${id} not found`, {
            method: req.method,
            path: req.originalUrl.split('?')[0],
            productId: id,
            delta,
            status: 404,
          });
          return res.status(404).json({ error: 'Product not found' });
        }
        log('warn', `Insufficient inventory for product #${id}: delta ${delta}, ${existing.rows[0].stock} available`, {
          endpoint: '/api/products/:id/stock',
          productId: id,
          delta,
          available: existing.rows[0].stock,
        });
        return res.status(400).json({
          error: 'Resulting stock cannot be negative',
          available: existing.rows[0].stock,
        });
      }

      await invalidateProductCaches(redis, [id]);
      if (rows[0].stock <= 5) {
        log('warn', `Inventory low: ${rows[0].name} (${rows[0].stock} left)`, {
          productId: id,
          productName: rows[0].name,
          qty: rows[0].stock,
        });
      }
      log('info', `Stock updated for ${rows[0].name} (${delta >= 0 ? `+${delta}` : delta}, now ${rows[0].stock})`, {
        productId: id,
        productName: rows[0].name,
        delta,
        stock: rows[0].stock,
      });
      return res.json({ product: rows[0] });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/recommendations/:id', async (req, res, next) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/recommendations/:id',
        reason: 'Invalid product id',
        rawId: String(req.params.id || '').slice(0, 32),
      });
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const cacheKey = `rec:${id}`;
    try {
      if (redis && redis.status === 'ready') {
        const cached = await redis.get(cacheKey);
        if (cached) {
          log('debug', `Cache hit ${cacheKey}`, { operation: 'GET', cacheKey, productId: id, hit: true });
          return res.json({
            productId: id,
            recommendations: JSON.parse(cached),
            cached: true,
          });
        }
      }

      const dbStartNs = process.hrtime.bigint();
      const { rows: targetRows } = await apiQuery(
        'SELECT id, category FROM products WHERE id = $1',
        [id]
      );
      if (targetRows.length === 0) {
        log('warn', `404 ${req.method} ${req.originalUrl.split('?')[0]} - product #${id} not found`, {
          method: req.method,
          path: req.originalUrl.split('?')[0],
          productId: id,
          status: 404,
        });
        return res.status(404).json({ error: 'Product not found' });
      }

      const category = targetRows[0].category;
      const { rows: recRows } = await apiQuery(
        `SELECT id, name, category, description, price_cents, stock, image_emoji, created_at
         FROM products
         WHERE category = $1 AND id <> $2
         ORDER BY id ASC`,
        [category, id]
      );
      const dbDurationMs = Number((Number(process.hrtime.bigint() - dbStartNs) / 1e6).toFixed(2));

      if (redis && redis.status === 'ready') {
        await redis.setex(cacheKey, 20, JSON.stringify(recRows));
      }
      log('debug', `Cache miss ${cacheKey} -> loaded from DB in ${dbDurationMs}ms`, {
        operation: 'SETEX',
        cacheKey,
        productId: id,
        category,
        ttlSec: 20,
        durationMs: dbDurationMs,
        hit: false,
      });
      return res.json({
        productId: id,
        category,
        recommendations: recRows,
        cached: false,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/search', async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const pattern = `%${q}%`;
      const { rows } = await apiQuery(
        `SELECT id, name, category, description, price_cents, stock, image_emoji, created_at
         FROM products
         WHERE name ILIKE $1 OR category ILIKE $1 OR description ILIKE $1
         ORDER BY id ASC`,
        [pattern]
      );
      res.json({ query: q, products: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders', async (req, res, next) => {
    const productId = parsePositiveInt(req.body && req.body.productId);
    const quantity = parsePositiveInt(req.body && req.body.quantity);
    const paymentMethod = normalizePaymentMethod(req.body && req.body.paymentMethod);

    if (!productId) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/orders',
        reason: 'productId must be a positive integer',
      });
      return res.status(400).json({ error: 'productId must be a positive integer' });
    }
    if (!quantity) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/orders',
        reason: 'quantity must be a positive integer',
        productId,
      });
      return res.status(400).json({ error: 'quantity must be a positive integer' });
    }

    try {
      const upstream = await fetch(`${ORDERS_URL}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
        },
        body: JSON.stringify({
          productId,
          quantity,
          paymentMethod,
          customerEmail: (req.body && req.body.customerEmail) || undefined,
        }),
      });
      const body = await upstream.json().catch(() => ({}));
      if (upstream.ok) {
        await invalidateProductCaches(redis, [productId]);
        const orderId = body?.order?.id ?? 'unknown';
        const totalCents = Number(body?.order?.total_cents || 0);
        log(
          'info',
          `Checkout completed for order #${orderId} (${quantity} items, $${(totalCents / 100).toFixed(2)}, ${paymentMethod})`,
          {
            orderId: body?.order?.id,
            productId,
            itemCount: quantity,
            totalCents: body?.order?.total_cents,
            paymentMethod,
          }
        );
      } else {
        const reason = body?.error || 'upstream_error';
        log(
          upstream.status >= 500 ? 'error' : 'warn',
          `Checkout failed for product #${productId} (${upstream.status}): ${reason}`,
          {
            status: upstream.status,
            productId,
            itemCount: quantity,
            paymentMethod,
            reason,
          }
        );
      }
      return res.status(upstream.status).json(body);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/orders', async (req, res, next) => {
    try {
      const upstream = await fetch(`${ORDERS_URL}/orders`, {
        headers: req.requestId ? { 'X-Request-Id': req.requestId } : undefined,
      });
      const body = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/inventory', async (req, res, next) => {
    try {
      const upstream = await fetch(`${ORDERS_URL}/inventory`, {
        headers: req.requestId ? { 'X-Request-Id': req.requestId } : undefined,
      });
      const body = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/stats', async (_req, res, next) => {
    try {
      const [orderAgg, prodAgg, topProds] = await Promise.all([
        apiQuery(
          `SELECT COALESCE(SUM(total_cents), 0)::bigint AS total_revenue_cents,
                  COUNT(*)::int AS order_count,
                  COALESCE(SUM(quantity), 0)::int AS total_units_sold
           FROM orders`
        ),
        apiQuery(
          `SELECT COUNT(*)::int AS product_count,
                  COUNT(*) FILTER (WHERE stock <= 5)::int AS low_stock_count
           FROM products`
        ),
        apiQuery(
          `SELECT p.id, p.name, p.category,
                  COALESCE(SUM(o.quantity), 0)::int AS units_sold,
                  COALESCE(SUM(o.total_cents), 0)::bigint AS revenue_cents
           FROM products p
           LEFT JOIN orders o ON o.product_id = p.id
           GROUP BY p.id, p.name, p.category
           ORDER BY units_sold DESC, p.id ASC
           LIMIT 5`
        ),
      ]);

      res.json({
        totalRevenueCents: Number(orderAgg.rows[0].total_revenue_cents),
        orderCount: orderAgg.rows[0].order_count,
        totalUnitsSold: orderAgg.rows[0].total_units_sold,
        productCount: prodAgg.rows[0].product_count,
        lowStockCount: prodAgg.rows[0].low_stock_count,
        topProducts: topProds.rows.map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          unitsSold: r.units_sold,
          revenueCents: Number(r.revenue_cents),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/slow', async (_req, res, next) => {
    const start = Date.now();
    try {
      await apiQuery('SELECT pg_sleep(0.6 + random() * 0.6)');
      const elapsedMs = Date.now() - start;
      log('warn', `Slow endpoint /api/slow completed in ${elapsedMs}ms`, { elapsedMs });
      res.json({ ok: true, elapsedMs });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/error', (_req, res, next) => {
    if (Math.random() < 0.5) {
      const err = new Error('Simulated downstream service failure');
      return next(err);
    }
    return res.json({ ok: true, message: 'Request succeeded without injected failure' });
  });

  app.post('/api/admin/generate-logs', (req, res) => {
    const now = Date.now();
    if (now - lastGenerateLogsAt < 2000) {
      log('warn', 'Rate limit exceeded on generate-logs', {
        endpoint: '/api/admin/generate-logs',
        retryAfterMs: 2000 - (now - lastGenerateLogsAt),
      });
      return res.status(429).json({ error: 'Rate limit exceeded, retry after 2s' });
    }

    const rawLevel = req.body && req.body.level !== undefined ? String(req.body.level).trim().toLowerCase() : 'mixed';
    if (!ALLOWED_LOG_LEVELS.has(rawLevel)) {
      log('warn', 'Validation rejected', {
        endpoint: '/api/admin/generate-logs',
        reason: 'Invalid level',
        level: rawLevel.slice(0, 32),
      });
      return res.status(400).json({ error: 'Invalid level; must be mixed, info, warn, error, or debug' });
    }

    let actualCount = 50;
    const rawCount = req.body && req.body.count;
    if (rawCount !== undefined && rawCount !== null && rawCount !== '') {
      const parsed = Number(rawCount);
      if (!Number.isFinite(parsed)) {
        log('warn', 'Validation rejected', {
          endpoint: '/api/admin/generate-logs',
          reason: 'count must be numeric',
        });
        return res.status(400).json({ error: 'count must be a number between 1 and 500' });
      }
      actualCount = Math.min(500, Math.max(1, Math.trunc(parsed)));
    }

    const mode =
      req.body && typeof req.body.mode === 'string' && req.body.mode.trim()
        ? req.body.mode.trim().slice(0, 64)
        : 'manual';

    lastGenerateLogsAt = now;

    const tracer = trace.getTracer('shoplite-api');
    const payload = tracer.startActiveSpan(
      'admin.generate_logs',
      {
        attributes: {
          'shoplite.log_burst.count': actualCount,
          'shoplite.log_burst.level': rawLevel,
          'shoplite.log_burst.mode': mode,
        },
      },
      (span) => {
        try {
          const summary = emitSyntheticLogBurst(actualCount, rawLevel, mode);
          const traceId = span.spanContext().traceId;
          span.setAttribute('shoplite.log_burst.generated', actualCount);
          span.setAttribute('shoplite.log_burst.info', summary.info);
          span.setAttribute('shoplite.log_burst.warn', summary.warn);
          span.setAttribute('shoplite.log_burst.error', summary.error);
          span.setAttribute('shoplite.log_burst.debug', summary.debug);
          return {
            generated: actualCount,
            level: rawLevel,
            traceId,
            summary,
          };
        } finally {
          span.end();
        }
      }
    );

    return res.json(payload);
  });

  app.use((req, res) => {
    const reqPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
    log('warn', `404 ${req.method} ${reqPath}`, {
      method: req.method,
      path: reqPath,
      status: 404,
    });
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err, req, res, _next) => {
    const rawPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      log('warn', `Validation rejected ${req.method} ${rawPath}: Invalid JSON request body`, {
        endpoint: rawPath,
        reason: 'Invalid JSON request body',
      });
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    recordErrorOnSpan(err);
    log(
      'error',
      `${req.method} ${rawPath} failed: ${err.message}`,
      errorAttrs(err, {
        'http.method': req.method,
        'http.route': resolveHttpRoute(req, rawPath),
      })
    );
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

async function executeOrderTransaction(productId, quantity, customerEmail, paymentMethod = 'card') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: prodRows } = await client.query(
      'SELECT id, name, price_cents, stock FROM products WHERE id = $1 FOR UPDATE',
      [productId]
    );

    if (prodRows.length === 0) {
      await client.query('ROLLBACK');
      log('warn', `Order product #${productId} not found`, {
        step: 'product_lookup',
        outcome: 'not_found',
        productId,
      });
      return { status: 404, body: { error: 'Product not found' } };
    }

    const product = prodRows[0];
    log('debug', `Locked inventory for ${product.name} (requested ${quantity}, ${product.stock} in stock)`, {
      step: 'inventory_lock',
      productId,
      productName: product.name,
      requestedQty: quantity,
      currentStock: product.stock,
    });

    if (product.stock < quantity) {
      await client.query('ROLLBACK');
      log('warn', `Insufficient inventory for ${product.name}: requested ${quantity}, ${product.stock} available`, {
        productId,
        productName: product.name,
        requested: quantity,
        available: product.stock,
      });
      return {
        status: 409,
        body: {
          error: 'Out of stock',
          available: product.stock,
        },
      };
    }

    const settlementStartNs = process.hrtime.bigint();
    await sleep(4 + Math.floor(Math.random() * 12));
    const settlementLatencyMs = Number((Number(process.hrtime.bigint() - settlementStartNs) / 1e6).toFixed(2));
    const totalCents = product.price_cents * quantity;

    if (Math.random() < PAYMENT_FAILURE_RATE) {
      await client.query('ROLLBACK');
      const err = new Error('payment gateway timeout');
      err.name = 'GatewayTimeoutError';
      recordErrorOnSpan(err);
      log(
        'error',
        `Payment timeout for ${product.name} (${quantity} items, $${(totalCents / 100).toFixed(2)}, ${paymentMethod}) after ${settlementLatencyMs}ms`,
        errorAttrs(err, {
          step: 'payment_settlement',
          productId,
          productName: product.name,
          quantity,
          paymentMethod,
          totalCents,
          latencyMs: settlementLatencyMs,
        })
      );
      return { status: 502, body: { error: 'payment gateway timeout' } };
    }

    const remaining = product.stock - quantity;
    const restocked = remaining < 5;
    const finalStock = restocked ? remaining + 25 : remaining;

    await client.query('UPDATE products SET stock = $1 WHERE id = $2', [finalStock, productId]);
    const { rows: orderRows } = await client.query(
      `INSERT INTO orders (product_id, quantity, total_cents, status, customer_email)
       VALUES ($1, $2, $3, 'confirmed', $4)
       RETURNING id, product_id, quantity, total_cents, status, customer_email, created_at`,
      [productId, quantity, totalCents, customerEmail]
    );
    await client.query('COMMIT');

    const order = orderRows[0];
    log('info', `Payment authorized order #${order.id} via ${paymentMethod} in ${settlementLatencyMs}ms`, {
      step: 'payment_settlement',
      orderId: order.id,
      productId,
      quantity,
      paymentMethod,
      totalCents,
      latencyMs: settlementLatencyMs,
      durationMs: settlementLatencyMs,
      status: 'authorized',
    });
    log(
      'info',
      `Order #${order.id} created (${quantity} items, $${(totalCents / 100).toFixed(2)}, ${paymentMethod})`,
      {
        orderId: order.id,
        productId,
        productName: product.name,
        itemCount: quantity,
        quantity,
        totalCents,
        paymentMethod,
        restocked,
        remainingStock: finalStock,
      }
    );
    if (remaining <= 5) {
      log('warn', `Inventory low: ${product.name} (${remaining} left)`, {
        productId,
        productName: product.name,
        qty: remaining,
        remainingStock: finalStock,
      });
    }
    if (restocked) {
      log('info', `Inventory auto-restocked ${product.name} (+25 units, ${finalStock} in stock)`, {
        productId,
        productName: product.name,
        addedUnits: 25,
        remainingStock: finalStock,
      });
    }

    return {
      status: 201,
      body: {
        order: { ...order, product_name: product.name },
        restocked,
        remainingStock: finalStock,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function createOrdersApp() {
  const app = express();
  app.use(express.json());
  app.use(createAccessLogMiddleware());

  app.get('/healthz', async (_req, res) => {
    try {
      const ready = await checkTablesExist();
      if (!ready) {
        tablesReady = false;
        ordersRecentlyUnhealthy = true;
        ordersHealthyStreak = 0;
        waitForTables(10000, { throwOnTimeout: false }).catch(() => {});
        return res.status(503).json({ status: 'unhealthy', error: 'Database schema not ready' });
      }
      tablesReady = true;
      return res.json({ status: 'ok', role: 'orders' });
    } catch (err) {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
      log('error', 'Orders healthcheck failed', errorAttrs(err));
      return res.status(503).json({ status: 'unhealthy', error: 'Service unavailable' });
    }
  });

  app.post('/orders', async (req, res, next) => {
    const productId = parsePositiveInt(req.body && req.body.productId);
    const quantity = parsePositiveInt(req.body && req.body.quantity);
    const customerEmail = (req.body && req.body.customerEmail) || 'guest@shoplite.local';
    const paymentMethod = normalizePaymentMethod(req.body && req.body.paymentMethod);

    if (!productId) {
      log('warn', 'Validation rejected', {
        endpoint: '/orders',
        reason: 'productId must be a positive integer',
      });
      return res.status(400).json({ error: 'productId must be a positive integer' });
    }
    if (!quantity) {
      log('warn', 'Validation rejected', {
        endpoint: '/orders',
        reason: 'quantity must be a positive integer',
        productId,
      });
      return res.status(400).json({ error: 'quantity must be a positive integer' });
    }

    try {
      const result = await executeOrderTransaction(productId, quantity, customerEmail, paymentMethod);
      tablesReady = true;
      return res.status(result.status).json(result.body);
    } catch (err) {
      if (isUndefinedTableError(err)) {
        tablesReady = false;
        ordersRecentlyUnhealthy = true;
        ordersHealthyStreak = 0;
        log('warn', 'Orders transaction hit missing tables (42P01), waiting for schema recovery...', errorAttrs(err));
        try {
          const recovered = await waitForTables(12000, { throwOnTimeout: false });
          if (recovered) {
            const retried = await executeOrderTransaction(productId, quantity, customerEmail, paymentMethod);
            return res.status(retried.status).json(retried.body);
          }
        } catch (retryErr) {
          return next(retryErr);
        }
      } else if (isConnectionError(err)) {
        tablesReady = false;
        ordersRecentlyUnhealthy = true;
        ordersHealthyStreak = 0;
      }
      return next(err);
    }
  });

  app.get('/orders', async (_req, res, next) => {
    try {
      const { rows } = await ordersQuery(
        `SELECT o.id, o.product_id, p.name AS product_name, p.category,
                o.quantity, o.total_cents, o.status, o.customer_email, o.created_at
         FROM orders o
         JOIN products p ON p.id = o.product_id
         ORDER BY o.id DESC
         LIMIT 20`
      );
      res.json({ orders: rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/inventory', async (_req, res, next) => {
    try {
      const { rows } = await ordersQuery(
        `SELECT category,
                COUNT(*)::int AS product_count,
                COALESCE(SUM(stock), 0)::int AS total_stock,
                COALESCE(SUM(stock::bigint * price_cents::bigint), 0)::bigint AS total_value_cents,
                COUNT(*) FILTER (WHERE stock <= 5)::int AS low_stock_count
         FROM products
         GROUP BY category
         ORDER BY category ASC`
      );

      let totalProducts = 0;
      let totalStock = 0;
      let totalValueCents = 0;
      let lowStockCount = 0;

      const categories = rows.map((row) => {
        const valueCents = Number(row.total_value_cents);
        totalProducts += row.product_count;
        totalStock += row.total_stock;
        totalValueCents += valueCents;
        lowStockCount += row.low_stock_count;
        return {
          category: row.category,
          productCount: row.product_count,
          totalStock: row.total_stock,
          totalValueCents: valueCents,
          lowStockCount: row.low_stock_count,
        };
      });

      res.json({
        categories,
        totals: {
          totalProducts,
          totalStock,
          totalValueCents,
          lowStockCount,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((req, res) => {
    const reqPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
    log('warn', `404 ${req.method} ${reqPath}`, {
      method: req.method,
      path: reqPath,
      status: 404,
    });
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err, req, res, _next) => {
    const rawPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      log('warn', `Validation rejected ${req.method} ${rawPath}: Invalid JSON request body`, {
        endpoint: rawPath,
        reason: 'Invalid JSON request body',
      });
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    recordErrorOnSpan(err);
    log(
      'error',
      `${req.method} ${rawPath} failed: ${err.message}`,
      errorAttrs(err, {
        'http.method': req.method,
        'http.route': resolveHttpRoute(req, rawPath),
      })
    );
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

function startPeriodicTelemetry(redis) {
  const timer = setInterval(async () => {
    let cacheSize = 0;
    if (redis && redis.status === 'ready') {
      cacheSize = await redis.dbsize().catch(() => 0);
    }
    const dbPoolTotal = typeof pool.totalCount === 'number' ? pool.totalCount : 0;
    const dbPoolIdle = typeof pool.idleCount === 'number' ? pool.idleCount : 0;
    const dbPoolWaiting = typeof pool.waitingCount === 'number' ? pool.waitingCount : 0;
    const dbPoolActive = Math.max(0, dbPoolTotal - dbPoolIdle);
    const mem = process.memoryUsage();
    const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(1));
    const heapUsedMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(1));
    const uptimeSec = Math.floor(process.uptime());

    log(
      'info',
      `Telemetry: pool ${dbPoolActive}/${dbPoolTotal} active (${dbPoolWaiting} waiting), cache ${cacheSize} keys, rss ${rssMb}MB, uptime ${uptimeSec}s`,
      {
        role: SERVICE_ROLE,
        cacheSize,
        dbPoolActive,
        dbPoolTotal,
        dbPoolIdle,
        dbPoolWaiting,
        uptimeSec,
        rssMb,
        heapUsedMb,
      }
    );
  }, 30000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

function startBackgroundSchemaMonitor() {
  const timer = setInterval(async () => {
    if (SERVICE_ROLE === 'api') {
      if (dbHealthy && !dbRecentlyUnhealthy) return;
      try {
        const hasTables = await checkTablesExist();
        if (!hasTables || !dbHealthy) {
          log('info', 'Background schema monitor triggering ensureSchema() recovery');
          await ensureSchema();
        }
        dbHealthy = true;
        healthyStreak += 1;
        if (healthyStreak >= 4) {
          dbRecentlyUnhealthy = false;
        }
      } catch (err) {
        dbHealthy = false;
        dbRecentlyUnhealthy = true;
        healthyStreak = 0;
        log('warn', 'Background schema monitor check failed', { 'error.message': err.message });
      }
      return;
    }

    if (tablesReady && !ordersRecentlyUnhealthy) return;
    try {
      const ready = await waitForTables(10000, { throwOnTimeout: false });
      if (ready) {
        ordersHealthyStreak += 1;
        if (ordersHealthyStreak >= 4) {
          ordersRecentlyUnhealthy = false;
        }
      } else {
        ordersHealthyStreak = 0;
      }
    } catch (err) {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
      log('warn', 'Orders background schema monitor check failed', { 'error.message': err.message });
    }
  }, 15000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

async function start() {
  await waitForPostgres(60000);

  let redis = null;
  let app;

  if (SERVICE_ROLE === 'api') {
    redis = new Redis({
      host: process.env.REDIS_HOST || 'redis',
      port: Number(process.env.REDIS_PORT || 6379),
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 250, 3000),
    });
    redis.on('error', (err) => {
      log('warn', 'Redis client error', { 'error.message': err.message });
    });
    sharedRedis = redis;
    await ensureSchema();
    app = createApiApp(redis);
  } else {
    const ready = await waitForTables(60000, { throwOnTimeout: false });
    if (!ready) {
      ordersRecentlyUnhealthy = true;
      log('warn', 'Starting orders service while still waiting for schema tables in background');
    }
    app = createOrdersApp();
  }

  const monitorTimer = startBackgroundSchemaMonitor();
  const telemetryTimer = startPeriodicTelemetry(redis);

  const server = app.listen(PORT, '0.0.0.0', () => {
    log('info', `ShopLite ${SERVICE_ROLE} service listening on port ${PORT}`, { role: SERVICE_ROLE, port: PORT });
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', 'Shutting down ShopLite service', { signal, role: SERVICE_ROLE });

    clearInterval(monitorTimer);
    clearInterval(telemetryTimer);
    await new Promise((resolve) => server.close(resolve));
    if (redis) {
      await redis.quit().catch(() => {});
    }
    await pool.end().catch(() => {});
    if (typeof global.__shopliteShutdownTelemetry === 'function') {
      await global.__shopliteShutdownTelemetry();
    }
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch(async (err) => {
  log('error', 'Fatal startup error', errorAttrs(err, { role: SERVICE_ROLE }));
  if (typeof global.__shopliteShutdownTelemetry === 'function') {
    await global.__shopliteShutdownTelemetry();
  }
  process.exit(1);
});
