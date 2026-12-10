'use strict';

const express = require('express');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { trace, SpanStatusCode } = require('@opentelemetry/api');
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

pool.on('error', (err) => {
  log('error', 'Unexpected Postgres pool error', { 'error.message': err.message });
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function initSchemaAndSeed() {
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
    log('info', 'Seeded products catalog', { count: SEED_PRODUCTS.length });
  }
}

async function waitForTables(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    try {
      const { rows } = await pool.query(
        `SELECT to_regclass('public.products') AS p, to_regclass('public.orders') AS o`
      );
      if (rows[0] && rows[0].p && rows[0].o) {
        log('info', 'Verified products and orders tables exist', { attempt });
        return;
      }
    } catch (err) {
      log('warn', 'Error checking schema readiness', { 'error.message': err.message });
    }
    log('info', 'Waiting for schema initialization by api service...', { attempt });
    await sleep(1500);
  }
  throw new Error('Timed out waiting for products and orders tables');
}

function recordErrorOnSpan(err) {
  const span = trace.getActiveSpan();
  if (span) {
    span.recordException(err);
    span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
  }
}

function createApiApp(redis) {
  const app = express();
  app.use(express.json());

  app.get('/healthz', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', role: 'api' });
    } catch (err) {
      log('error', 'Healthcheck failed', { 'error.message': err.message });
      res.status(503).json({ status: 'unhealthy', error: err.message });
    }
  });

  app.get('/api/products', async (_req, res, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, name, category, description, price_cents, stock, image_emoji, created_at FROM products ORDER BY id ASC'
      );
      res.json({ products: rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/products/:id', async (req, res, next) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const cacheKey = `product:${id}`;
    try {
      if (redis && redis.status === 'ready') {
        const cached = await redis.get(cacheKey);
        if (cached) {
          log('debug', 'Product cache hit', { productId: id });
          return res.json({ product: JSON.parse(cached), cached: true });
        }
      }

      const { rows } = await pool.query(
        'SELECT id, name, category, description, price_cents, stock, image_emoji, created_at FROM products WHERE id = $1',
        [id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Product not found' });
      }

      const product = rows[0];
      if (redis && redis.status === 'ready') {
        await redis.setex(cacheKey, 30, JSON.stringify(product));
      }
      log('debug', 'Product cache miss loaded from DB', { productId: id });
      return res.json({ product, cached: false });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/search', async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const pattern = `%${q}%`;
      const { rows } = await pool.query(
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
    try {
      const upstream = await fetch(`${ORDERS_URL}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      });
      const body = await upstream.json().catch(() => ({}));
      if (upstream.ok && req.body && req.body.productId && redis && redis.status === 'ready') {
        redis.del(`product:${Number.parseInt(req.body.productId, 10)}`).catch(() => {});
      }
      res.status(upstream.status).json(body);
    } catch (err) {
      next(err);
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

  app.get('/api/stats', async (_req, res, next) => {
    try {
      const [orderAgg, prodAgg, topProds] = await Promise.all([
        pool.query(
          `SELECT COALESCE(SUM(total_cents), 0)::bigint AS total_revenue_cents,
                  COUNT(*)::int AS order_count,
                  COALESCE(SUM(quantity), 0)::int AS total_units_sold
           FROM orders`
        ),
        pool.query(
          `SELECT COUNT(*)::int AS product_count,
                  COUNT(*) FILTER (WHERE stock <= 5)::int AS low_stock_count
           FROM products`
        ),
        pool.query(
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
      await pool.query('SELECT pg_sleep(0.6 + random() * 0.6)');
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

  app.use((err, req, res, _next) => {
    recordErrorOnSpan(err);
    log('error', 'API request failed', {
      'http.method': req.method,
      'http.route': req.originalUrl,
      'error.message': err.message,
    });
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}

function createOrdersApp() {
  const app = express();
  app.use(express.json());

  app.get('/healthz', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', role: 'orders' });
    } catch (err) {
      log('error', 'Orders healthcheck failed', { 'error.message': err.message });
      res.status(503).json({ status: 'unhealthy', error: err.message });
    }
  });

  app.post('/orders', async (req, res, next) => {
    const productId = Number.parseInt(req.body && req.body.productId, 10);
    const quantity = req.body && req.body.quantity !== undefined
      ? Number.parseInt(req.body.quantity, 10)
      : 1;
    const customerEmail = (req.body && req.body.customerEmail) || 'guest@shoplite.local';

    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).json({ error: 'productId must be a positive integer' });
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 50) {
      return res.status(400).json({ error: 'quantity must be an integer between 1 and 50' });
    }

    if (Math.random() < PAYMENT_FAILURE_RATE) {
      const err = new Error('payment gateway timeout');
      recordErrorOnSpan(err);
      log('error', 'payment gateway timeout', { productId, quantity });
      return res.status(502).json({ error: 'payment gateway timeout' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: prodRows } = await client.query(
        'SELECT id, name, price_cents, stock FROM products WHERE id = $1 FOR UPDATE',
        [productId]
      );

      if (prodRows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Product not found' });
      }

      const product = prodRows[0];
      if (product.stock < quantity) {
        await client.query('ROLLBACK');
        log('warn', 'Order rejected due to insufficient stock', {
          productId,
          requested: quantity,
          available: product.stock,
        });
        return res.status(409).json({
          error: 'Out of stock',
          available: product.stock,
        });
      }

      const remaining = product.stock - quantity;
      const restocked = remaining < 5;
      const finalStock = restocked ? remaining + 25 : remaining;
      const totalCents = product.price_cents * quantity;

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
        quantity,
        totalCents,
        restocked,
      });

      return res.status(201).json({
        order: { ...order, product_name: product.name },
        restocked,
        remainingStock: finalStock,
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  });

  app.get('/orders', async (_req, res, next) => {
    try {
      const { rows } = await pool.query(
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

  app.use((err, req, res, _next) => {
    recordErrorOnSpan(err);
    log('error', 'Orders service error', {
      'http.method': req.method,
      'http.route': req.originalUrl,
      'error.message': err.message,
    });
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}

async function start() {
  await waitForPostgres(60000);

  let redis = null;
  let app;

  if (SERVICE_ROLE === 'api') {
    await initSchemaAndSeed();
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
    app = createApiApp(redis);
  } else {
    await waitForTables(60000);
    app = createOrdersApp();
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    log('info', 'ShopLite service listening', { role: SERVICE_ROLE, port: PORT });
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', 'Shutting down ShopLite service', { signal, role: SERVICE_ROLE });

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
  log('error', 'Fatal startup error', { role: SERVICE_ROLE, 'error.message': err.message });
  if (typeof global.__shopliteShutdownTelemetry === 'function') {
    await global.__shopliteShutdownTelemetry();
  }
  process.exit(1);
});
