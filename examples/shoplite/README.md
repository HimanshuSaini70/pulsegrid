# ShopLite — PulseGrid Kubernetes Demo Application

ShopLite is a lightweight, full-stack e-commerce microservices demo instrumented end-to-end with **OpenTelemetry** (traces, metrics, and correlated structured logs) exporting into an in-cluster **PulseGrid** observability stack on a local `kind` cluster.

## Architecture

```
Browser / curl / traffic.sh
       ├──► PulseGrid UI / API (NodePort :30410)
       ├──► PulseGrid MCP Server (NodePort :30412/health)
       └──► shoplite-web (nginx:1.27-alpine, NodePort :30480)
                 │  proxies /api/*
                 ▼
            shoplite-api (Node 22 + Express + OTel SDK, :8080)
                 ├──► Redis (redis:7-alpine, :6379)          [product & rec cache]
                 ├──► PostgreSQL (postgres:16-alpine, :5432) [products, stats, self-healing schema]
                 └──► shoplite-orders (Node 22 + Express + OTel SDK, :8081)
                           └──► PostgreSQL (:5432)           [transactional orders & inventory]

  shoplite-loadgen (curlimages/curl:8.11.1, RPS=3 default) ──► shoplite-api

Telemetry path (Traces / Metrics / Logs):
  shoplite-api & shoplite-orders
       ──(OTLP/HTTP :4318)──► pulsegrid-otel-collector DaemonSet (ns: pulsegrid-system)
       ──► pulsegrid-control-plane (ns: pulsegrid-system, UI/API :30410) & pulsegrid-mcp-server (:30412)
```

### Self-Healing Database Schema

Because the demo `postgres` Deployment uses ephemeral `emptyDir` storage, deleting or recreating the `postgres` pod wipes the tables:
- `shoplite-api` detects Postgres `42P01` (`undefined_table`) errors and connection recovery, automatically re-running `ensureSchema()` + catalog seeding, plus a 15-second background schema monitor while DB/schema was recently unhealthy.
- `shoplite-orders` retries `waitForTables()` on demand and in a 15-second background monitor without crashing if tables disappear.

## Endpoints

### `shoplite-api` (`:8080`, exposed via `shoplite-web` under `/api/*`)
| Method & Path | Description |
|---|---|
| `GET /healthz` | Postgres connectivity & schema readiness probe (triggers self-healing if needed) |
| `GET /api/health/deep` | Deep health check across Postgres (`SELECT 1`), Redis (`PING`), and `shoplite-orders` (`/healthz`), returning `200` or `503` with per-component breakdown |
| `GET /api/products` | Lists all 12 seeded products from PostgreSQL |
| `GET /api/products/:id` | Redis cache-aside lookup (`product:${id}`, 30s TTL) falling back to PostgreSQL (`404` if missing) |
| `PATCH /api/products/:id/stock` | Adjusts stock by integer `{ delta }`, invalidates product/recommendation caches, returns `400` on invalid input or `404` if missing |
| `GET /api/recommendations/:id` | Redis cache-aside (`rec:${id}`, 20s TTL) for same-category product recommendations |
| `GET /api/search?q=` | Case-insensitive `ILIKE` search across name, category, and description |
| `POST /api/orders` | Validates positive integer `productId` and `quantity` (`400` otherwise), proxies to `shoplite-orders` with W3C `traceparent` propagation |
| `GET /api/orders` | Proxies recent orders list to `shoplite-orders` (`GET /orders`) |
| `GET /api/inventory` | Proxies category inventory summary to `shoplite-orders` (`GET /inventory`) |
| `GET /api/stats` | Aggregate SQL metrics (revenue, order count, units sold, low stock, top products) |
| `GET /api/slow` | Executes `SELECT pg_sleep(0.6 + random() * 0.6)` to simulate slow DB queries |
| `GET /api/error` | Fails ~50% of requests with HTTP `500`, recording span exceptions and `ERROR` logs |
| `* /api/*` | JSON `404` catch-all returning `{ "error": "Route not found", "path": "..." }` |

### `shoplite-orders` (`:8081`)
| Method & Path | Description |
|---|---|
| `GET /healthz` | Postgres connectivity & table readiness probe |
| `POST /orders` | Transactional `SELECT ... FOR UPDATE`, stock check (`409` on out-of-stock), auto-restock when `< 5`, and configurable `PAYMENT_FAILURE_RATE` (default `0.03`) returning `502 payment gateway timeout` |
| `GET /orders` | Latest 20 orders joined with product metadata |
| `GET /inventory` | Aggregate stock count, low-stock count, and total inventory value grouped by category |

## Traffic Generation

### 1. In-Cluster Load Generator (`shoplite-loadgen`)
Runs continuously inside the `shoplite` namespace (`RPS=3` by default) exercising all endpoints—including catalog reads, cache hits/misses (`1..15`), searches, recommendations, stats, inventory, deep health checks, valid/out-of-stock/invalid orders, stock updates, slow queries (~1 in 10), injected errors (~1 in 20), and `404` routes.

### 2. Storefront **Traffic Lab** UI (`http://172.18.0.2:30480`)
Built directly into the ShopLite storefront:
- **Burst buttons**: `Browse ×50`, `Checkout storm ×30`, `Cache miss storm ×40`, `Slow queries ×10`, `Error burst ×20`, and `404/400 mix ×20`.
- **Continuous traffic toggle** with a `1–20` RPS slider.
- **Live telemetry counters**: `Sent`, `2xx`, `4xx`, `5xx`, and `Avg Latency (ms)`.
- **Open PulseGrid Console** quick links (`http://172.18.0.2:30410` and `http://localhost:4100`).

### 3. CLI Load Generator (`examples/shoplite/traffic.sh`)
Run targeted bursts from your terminal with concurrent `curl` workers and a status summary table:

```bash
# Default mixed mode (60s @ 10 RPS against http://172.18.0.2:30480)
./examples/shoplite/traffic.sh

# Key=value overrides
./examples/shoplite/traffic.sh MODE=checkout DURATION=30 RPS=15

# Flag-style arguments
./examples/shoplite/traffic.sh --mode errors --duration 20 --rps 10 --url http://172.18.0.2:30480
./examples/shoplite/traffic.sh --mode spike --duration 20 --rps 20
```

Supported modes: `mixed` (default), `browse`, `checkout`, `errors`, `slow`, `spike` (`3× RPS`).

## Resource Budget (Namespace `shoplite`)

| Component | Image | CPU Req / Limit | Mem Req / Limit |
|---|---|---|---|
| `postgres` | `postgres:16-alpine` | `50m` / `300m` | `64Mi` / `256Mi` |
| `redis` | `redis:7-alpine` | `10m` / `100m` | `16Mi` / `64Mi` |
| `shoplite-api` | `shoplite-app:1.0.0` | `25m` / `300m` | `96Mi` / `256Mi` |
| `shoplite-orders` | `shoplite-app:1.0.0` | `25m` / `300m` | `96Mi` / `256Mi` |
| `shoplite-web` | `nginx:1.27-alpine` | `5m` / `50m` | `16Mi` / `48Mi` |
| `shoplite-loadgen` | `curlimages/curl:8.11.1` | `5m` / `50m` | `8Mi` / `32Mi` |

## Deploy on `kind`

Ensure Docker and your `kind` cluster are running, then run:

```bash
./examples/shoplite/deploy-kind.sh
```

This builds `shoplite-app:1.0.0`, `pulsegrid-control-plane:latest`, and `pulsegrid-mcp-server:latest`, loads all required images into `kind`, installs the `pulsegrid` Helm release (`infra/helm/pulsegrid/values-kind.yaml`), and deploys `examples/shoplite/k8s`.

Optional overrides:
```bash
KIND_CLUSTER=kind GATEWAY_ENDPOINT=172.18.0.1:4317 ./examples/shoplite/deploy-kind.sh
```

Access:
- **PulseGrid UI**: `http://172.18.0.2:30410`
- **PulseGrid MCP Health**: `http://172.18.0.2:30412/health`
- **ShopLite + Traffic Lab**: `http://172.18.0.2:30480`

## Teardown

Removes only the `shoplite` and `pulsegrid-system` namespaces:

```bash
./examples/shoplite/teardown-kind.sh
```

## What to Look At in PulseGrid

1. **Service Map & Distributed Traces**: Filter for `shoplite-api` and `shoplite-orders`. Inspect `POST /api/orders` traces to see the waterfall across Express (`shoplite-api`) -> HTTP `fetch` propagation -> Express (`shoplite-orders`) -> PostgreSQL transaction spans.
2. **Cache Hits vs. Cache Misses**: Inspect `GET /api/products/:id` and `GET /api/recommendations/:id` traces — misses include `pg.query` + Redis `SETEX`, while hits resolve solely via Redis `GET`. Use **Cache miss storm ×40** in Traffic Lab to trigger `PATCH /api/products/:id/stock` invalidations followed by cold reads.
3. **Latency Outliers (`/api/slow`)**: Trigger **Slow queries ×10** and inspect p95/p99 latency spikes traced directly to `pg_sleep(0.6 + random() * 0.6)`.
4. **Error Traces & Correlated Logs**: Trigger **Error burst ×20** or **404/400 mix ×20** to observe `5xx`/`4xx` status distributions, span exceptions, and trace-correlated `ERROR` logs with `trace_id` and `span_id`.
5. **Self-Healing Recovery**: Delete the `postgres` pod (`kubectl -n shoplite delete pod -l app=postgres`) and watch `/api/health/deep` recover automatically without restarting `shoplite-api` or `shoplite-orders`.
