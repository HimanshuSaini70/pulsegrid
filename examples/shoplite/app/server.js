'use strict';

const express = require('express');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { context, trace, SpanStatusCode } = require('@opentelemetry/api');
const { log } = require('./log');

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

function createAccessLogMiddleware() {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();
    const reqCtx = context.active();
    const rawPath = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;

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
        log(level, 'http request completed', {
          method: req.method,
          path: rawPath,
          status,
          durationMs,
          clientIp: extractClientIp(req),
          userAgent: formatUserAgent(req.headers && req.headers['user-agent']),
        });
      });
    });

    next();
  };
}

function inferQueryName(sql) {
  const normalized = String(sql || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (normalized.startsWith('SELECT PG_SLEEP')) return 'pg_sleep';
  if (normalized.startsWith('SELECT 1')) return 'health_ping';
  if (normalized.startsWith('SELECT TO_REGCLASS')) return 'check_tables';
  if (normalized.includes('FROM ORDERS O')) return 'list_orders';
  if (normalized.includes('SUM(TOTAL_CENTS)')) return 'stats_orders_agg';
  if (normalized.includes('LOW_STOCK_COUNT') && normalized.includes('GROUP BY CATEGORY')) return 'inventory_by_category';
  if (normalized.includes('LOW_STOCK_COUNT')) return 'stats_products_agg';
  if (normalized.includes('LEFT JOIN ORDERS')) return 'stats_top_products';
  if (normalized.includes('WHERE NAME ILIKE')) return 'search_products';
  if (normalized.includes('WHERE CATEGORY =')) return 'list_recommendations';
  if (normalized.includes('WHERE ID = $1')) return 'get_product_by_id';
  if (normalized.includes('FROM PRODUCTS ORDER BY')) return 'list_products';
  if (normalized.startsWith('UPDATE PRODUCTS')) return 'update_product_stock';
  if (normalized.startsWith('INSERT INTO ORDERS')) return 'insert_order';
  return 'sql_query';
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
      log('warn', 'Redis cache invalidation failed', errorAttrs(err, { operation: 'DEL', keys }));
      return 0;
    });
    log('info', 'Redis cache invalidated', {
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

async function apiQuery(text, params = []) {
  const queryName = inferQueryName(text);
  const startNs = process.hrtime.bigint();
  try {
    const res = await pool.query(text, params);
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    if (!dbHealthy) {
      dbHealthy = true;
    }
    if (durationMs >= 200) {
      log('warn', 'Slow database query', { role: SERVICE_ROLE, queryName, durationMs, rowCount: res.rowCount ?? 0 });
    } else {
      log('debug', 'Database query completed', { role: SERVICE_ROLE, queryName, durationMs, rowCount: res.rowCount ?? 0 });
    }
    return res;
  } catch (err) {
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    if (isUndefinedTableError(err)) {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
      log('warn', 'Missing schema detected (42P01), running self-healing ensureSchema()', errorAttrs(err, { queryName }));
      await ensureSchema();
      return pool.query(text, params);
    }
    if (isConnectionError(err)) {
      dbHealthy = false;
      dbRecentlyUnhealthy = true;
      healthyStreak = 0;
    }
    log('error', 'Database query failed', errorAttrs(err, { role: SERVICE_ROLE, queryName, durationMs, code: err.code }));
    throw err;
  }
}

async function ordersQuery(text, params = []) {
  const queryName = inferQueryName(text);
  const startNs = process.hrtime.bigint();
  try {
    const res = await pool.query(text, params);
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    tablesReady = true;
    if (durationMs >= 200) {
      log('warn', 'Slow database query', { role: SERVICE_ROLE, queryName, durationMs, rowCount: res.rowCount ?? 0 });
    } else {
      log('info', 'Orders DB query completed', { queryName, durationMs, rowCount: res.rowCount ?? 0 });
    }
    return res;
  } catch (err) {
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    if (isUndefinedTableError(err)) {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
      log('warn', 'Orders service detected missing tables (42P01), waiting for recovery...', errorAttrs(err, { queryName }));
      const recovered = await waitForTables(12000, { throwOnTimeout: false });
      if (recovered) {
        return pool.query(text, params);
      }
    } else if (isConnectionError(err)) {
      tablesReady = false;
      ordersRecentlyUnhealthy = true;
      ordersHealthyStreak = 0;
    }
    log('error', 'Database query failed', errorAttrs(err, { role: SERVICE_ROLE, queryName, durationMs, code: err.code }));
    throw err;
  }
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

function buildSyntheticLogEntry(targetLevel, seq, mode) {
  const productId = (seq % 12) + 1;
  const orderId = 1000 + (seq % 900);
  const paymentMethods = ['card', 'apple_pay', 'wallet', 'bank_transfer'];
  const paymentMethod = paymentMethods[seq % paymentMethods.length];
  const paths = ['/api/products', `/api/products/${productId}`, '/api/orders', '/api/stats', '/api/search'];
  const path = paths[seq % paths.length];

  if (targetLevel === 'info') {
    switch (seq % 5) {
      case 0:
        return {
          msg: 'http request completed',
          attrs: {
            method: path === '/api/orders' && seq % 2 === 0 ? 'POST' : 'GET',
            path,
            status: 200,
            durationMs: Number((4.5 + (seq % 35) * 0.7).toFixed(2)),
            clientIp: `10.244.0.${10 + (seq % 40)}`,
            userAgent: 'shoplite-synthetic/1.0',
          },
        };
      case 1:
        return {
          msg: 'Order checkout completed',
          attrs: {
            orderId,
            productId,
            itemCount: (seq % 3) + 1,
            totalCents: (seq % 4 + 1) * 4900,
            paymentMethod,
          },
        };
      case 2:
        return {
          msg: 'Redis cache hit',
          attrs: {
            operation: 'GET',
            cacheKey: `product:${productId}`,
            productId,
            hit: true,
          },
        };
      case 3:
        return {
          msg: 'Payment settlement latency',
          attrs: {
            step: 'payment_settlement',
            orderId,
            paymentMethod,
            latencyMs: Number((7.2 + (seq % 18) * 1.1).toFixed(2)),
            status: 'authorized',
          },
        };
      default:
        return {
          msg: 'Catalog inventory synchronized',
          attrs: {
            productId,
            warehouse: `us-east-${(seq % 3) + 1}`,
            syncedItems: 12,
            durationMs: 14 + (seq % 12),
          },
        };
    }
  }

  if (targetLevel === 'warn') {
    switch (seq % 5) {
      case 0:
        return {
          msg: 'Redis cache eviction',
          attrs: {
            operation: 'EVICT',
            cacheKey: `rec:${productId}`,
            reason: 'maxmemory-lru',
            evictedKeys: 1 + (seq % 4),
          },
        };
      case 1:
        return {
          msg: 'DB connection pool wait',
          attrs: {
            poolActive: 5,
            poolMax: 5,
            waitingCount: 1 + (seq % 3),
            waitMs: 18 + (seq % 45),
          },
        };
      case 2:
        return {
          msg: 'Payment gateway timeout retry',
          attrs: {
            attempt: (seq % 2) + 1,
            maxAttempts: 3,
            gateway: 'stripe-sim',
            orderId,
            backoffMs: 150 * ((seq % 2) + 1),
          },
        };
      case 3:
        return {
          msg: 'Insufficient inventory',
          attrs: {
            productId,
            requested: 25,
            available: seq % 4,
          },
        };
      default:
        return {
          msg: 'Slow database query',
          attrs: {
            queryName: 'stats_top_products',
            durationMs: 220 + (seq % 180),
            rowCount: 5,
          },
        };
    }
  }

  if (targetLevel === 'error') {
    switch (seq % 4) {
      case 0: {
        const err = new Error(`Deadlock detected while updating stock for product ${productId}`);
        err.name = 'DatabaseDeadlockError';
        return {
          msg: 'Database deadlocked transaction rolled back',
          attrs: errorAttrs(err, {
            sqlState: '40P01',
            table: 'products',
            productId,
            orderId,
          }),
        };
      }
      case 1: {
        const err = new Error(`Inventory count mismatch on product ${productId}`);
        err.name = 'InventorySyncError';
        return {
          msg: 'Inventory sync mismatch',
          attrs: errorAttrs(err, {
            productId,
            expectedStock: 24,
            actualStock: 19,
            warehouse: 'us-east-1',
          }),
        };
      }
      case 2: {
        const err = new Error('Upstream payment processor timed out after 5000ms');
        err.name = 'GatewayTimeoutError';
        return {
          msg: 'Payment gateway timeout',
          attrs: errorAttrs(err, {
            orderId,
            paymentMethod,
            timeoutMs: 5000,
          }),
        };
      }
      default: {
        const err = new Error('Redis socket closed unexpectedly (ECONNRESET)');
        err.name = 'RedisConnectionError';
        return {
          msg: 'Redis cache write failed',
          attrs: errorAttrs(err, {
            operation: 'SETEX',
            cacheKey: `product:${productId}`,
            code: 'ECONNRESET',
          }),
        };
      }
    }
  }

  // debug
  switch (seq % 3) {
    case 0:
      return {
        msg: 'Database query completed',
        attrs: {
          queryName: 'get_product_by_id',
          durationMs: Number((1.1 + (seq % 5) * 0.4).toFixed(2)),
          rowCount: 1,
        },
      };
    case 1:
      return {
        msg: 'Product cache key lookup',
        attrs: {
          operation: 'TTL',
          cacheKey: `product:${productId}`,
          ttlRemainingSec: 5 + (seq % 25),
        },
      };
    default:
      return {
        msg: 'http request completed',
        attrs: {
          method: 'GET',
          path: '/healthz',
          status: 200,
          durationMs: Number((0.8 + (seq % 3) * 0.3).toFixed(2)),
          clientIp: '10.244.0.1',
          userAgent: 'kube-probe/1.31',
        },
      };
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
          log('info', 'Redis cache hit', { operation: 'GET', cacheKey, productId: id, hit: true });
          return res.json({ product: JSON.parse(cached), cached: true });
        }
      } else {
        log('debug', 'Redis cache bypassed', {
          operation: 'GET',
          cacheKey,
          status: redis ? redis.status : 'uninitialized',
        });
      }

      const { rows } = await apiQuery(
        'SELECT id, name, category, description, price_cents, stock, image_emoji, created_at FROM products WHERE id = $1',
        [id]
      );
      if (rows.length === 0) {
        log('warn', 'Product lookup not found', { productId: id });
        return res.status(404).json({ error: 'Product not found' });
      }

      const product = rows[0];
      if (redis && redis.status === 'ready') {
        await redis.setex(cacheKey, 30, JSON.stringify(product));
      }
      log('info', 'Redis cache miss', {
        operation: 'SETEX',
        cacheKey,
        productId: id,
        ttlSec: 30,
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
          log('warn', 'Stock update product not found', { productId: id, delta });
          return res.status(404).json({ error: 'Product not found' });
        }
        log('warn', 'Insufficient inventory', {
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
      log('info', 'Product stock updated', { productId: id, delta, stock: rows[0].stock });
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
          log('info', 'Redis cache hit', { operation: 'GET', cacheKey, productId: id, hit: true });
          return res.json({
            productId: id,
            recommendations: JSON.parse(cached),
            cached: true,
          });
        }
      }

      const { rows: targetRows } = await apiQuery(
        'SELECT id, category FROM products WHERE id = $1',
        [id]
      );
      if (targetRows.length === 0) {
        log('warn', 'Recommendations target product not found', { productId: id });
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

      if (redis && redis.status === 'ready') {
        await redis.setex(cacheKey, 20, JSON.stringify(recRows));
      }
      log('info', 'Redis cache miss', {
        operation: 'SETEX',
        cacheKey,
        productId: id,
        category,
        ttlSec: 20,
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
        headers: { 'Content-Type': 'application/json' },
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
        log('info', 'Checkout completed', {
          orderId: body?.order?.id,
          productId,
          itemCount: quantity,
          totalCents: body?.order?.total_cents,
          paymentMethod,
        });
      } else {
        log(upstream.status >= 500 ? 'error' : 'warn', 'Checkout upstream rejected', {
          status: upstream.status,
          productId,
          itemCount: quantity,
          paymentMethod,
          reason: body?.error || 'upstream_error',
        });
      }
      return res.status(upstream.status).json(body);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/orders', async (_req, res, next) => {
    try {
      const upstream = await fetch(`${ORDERS_URL}/orders`);
      const body = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/inventory', async (_req, res, next) => {
    try {
      const upstream = await fetch(`${ORDERS_URL}/inventory`);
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
      log('warn', 'Slow database endpoint completed', { elapsedMs });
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

  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      log('warn', 'Validation rejected', {
        endpoint: req.originalUrl,
        reason: 'Invalid JSON request body',
      });
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    recordErrorOnSpan(err);
    log(
      'error',
      'API request failed',
      errorAttrs(err, {
        'http.method': req.method,
        'http.route': req.originalUrl,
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
      log('warn', 'Order fulfillment step', {
        step: 'product_lookup',
        outcome: 'not_found',
        productId,
      });
      return { status: 404, body: { error: 'Product not found' } };
    }

    const product = prodRows[0];
    log('info', 'Order fulfillment step', {
      step: 'inventory_lock',
      productId,
      productName: product.name,
      requestedQty: quantity,
      currentStock: product.stock,
    });

    if (product.stock < quantity) {
      await client.query('ROLLBACK');
      log('warn', 'Insufficient inventory', {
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
      recordErrorOnSpan(err);
      log(
        'error',
        'Payment settlement failed',
        errorAttrs(err, {
          step: 'payment_settlement',
          productId,
          quantity,
          paymentMethod,
          totalCents,
          latencyMs: settlementLatencyMs,
        })
      );
      return { status: 502, body: { error: 'payment gateway timeout' } };
    }

    log('info', 'Payment settlement latency', {
      step: 'payment_settlement',
      productId,
      quantity,
      paymentMethod,
      totalCents,
      latencyMs: settlementLatencyMs,
      status: 'authorized',
    });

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
    log('info', 'Order created', {
      orderId: order.id,
      productId,
      productName: product.name,
      itemCount: quantity,
      quantity,
      totalCents,
      paymentMethod,
      restocked,
      remainingStock: finalStock,
    });
    log('info', 'Order fulfillment step', {
      step: 'commit_order',
      orderId: order.id,
      productId,
      remainingStock: finalStock,
      restocked,
    });
    if (restocked) {
      log('info', 'Inventory auto-restocked', {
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

  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      log('warn', 'Validation rejected', {
        endpoint: req.originalUrl,
        reason: 'Invalid JSON request body',
      });
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    recordErrorOnSpan(err);
    log(
      'error',
      'Orders service error',
      errorAttrs(err, {
        'http.method': req.method,
        'http.route': req.originalUrl,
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

    log('info', 'Periodic pool & cache telemetry', {
      role: SERVICE_ROLE,
      cacheSize,
      dbPoolActive,
      dbPoolTotal,
      dbPoolIdle,
      dbPoolWaiting,
      uptimeSec,
      rssMb,
      heapUsedMb,
    });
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
    log('info', 'ShopLite service listening', { role: SERVICE_ROLE, port: PORT });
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
