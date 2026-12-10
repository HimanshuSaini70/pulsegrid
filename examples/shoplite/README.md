# ShopLite — PulseGrid Kubernetes Demo Application

ShopLite is a lightweight, full-stack e-commerce microservices demo instrumented end-to-end with **OpenTelemetry** (traces, metrics, and correlated structured logs) exporting into **PulseGrid** on a local `kind` cluster.

## Architecture

```
Browser / curl (NodePort :30480)
       │
       ▼
  shoplite-web (nginx:1.27-alpine, :80)
       │  proxies /api/*
       ▼
  shoplite-api (Node 22 + Express + OTel SDK, :8080)
       ├──► Redis (redis:7-alpine, :6379)          [cache-aside /api/products/:id]
       ├──► PostgreSQL (postgres:16-alpine, :5432) [products & stats]
       └──► shoplite-orders (Node 22 + Express + OTel SDK, :8081)
                 └──► PostgreSQL (:5432)           [transactional orders + stock]

  shoplite-loadgen (curlimages/curl:8.11.1) ──(~2 req/s)──► shoplite-api

Telemetry path (Traces / Metrics / Logs):
  shoplite-api & shoplite-orders
       ──(OTLP/HTTP :4318)──► pulsegrid-otel-collector (ns: pulsegrid-system)
       ──(OTLP/gRPC 172.18.0.1:4317)──► Host PulseGrid Stack (Backend :4101, Tempo, Loki, Prometheus, UI :4100)
```

## Endpoints

### `shoplite-api` (`:8080`, exposed via `shoplite-web` under `/api/*`)
| Method & Path | Description |
|---|---|
| `GET /healthz` | Postgres connectivity health probe |
| `GET /api/products` | Lists all 12 seeded products from PostgreSQL |
| `GET /api/products/:id` | Redis cache-aside lookup (30s TTL) falling back to PostgreSQL |
| `GET /api/search?q=` | Case-insensitive `ILIKE` search across name, category, and description |
| `POST /api/orders` | Proxies order creation to `shoplite-orders` (`POST /orders`) with W3C `traceparent` propagation |
| `GET /api/orders` | Proxies recent orders list to `shoplite-orders` (`GET /orders`) |
| `GET /api/stats` | Aggregate SQL metrics (revenue, order count, units sold, low stock, top products) |
| `GET /api/slow` | Executes `SELECT pg_sleep(0.6 + random() * 0.6)` to simulate slow DB queries |
| `GET /api/error` | Fails ~50% of requests with HTTP `500`, recording span exceptions and `ERROR` logs |

### `shoplite-orders` (`:8081`)
| Method & Path | Description |
|---|---|
| `GET /healthz` | Postgres connectivity health probe |
| `POST /orders` | Transactional `SELECT ... FOR UPDATE`, stock check (`409` on out-of-stock), auto-restock when `< 5`, and configurable `PAYMENT_FAILURE_RATE` (default `0.03`) returning `502 payment gateway timeout` |
| `GET /orders` | Latest 20 orders joined with product metadata |

## Resource Budget (Namespace `shoplite` + Collector)

| Component | Image | CPU Req / Limit | Mem Req / Limit |
|---|---|---|---|
| `postgres` | `postgres:16-alpine` | `50m` / `300m` | `64Mi` / `256Mi` |
| `redis` | `redis:7-alpine` | `10m` / `100m` | `16Mi` / `64Mi` |
| `shoplite-api` | `shoplite-app:1.0.0` | `25m` / `300m` | `96Mi` / `256Mi` |
| `shoplite-orders` | `shoplite-app:1.0.0` | `25m` / `300m` | `96Mi` / `256Mi` |
| `shoplite-web` | `nginx:1.27-alpine` | `5m` / `50m` | `16Mi` / `48Mi` |
| `shoplite-loadgen` | `curlimages/curl:8.11.1` | `5m` / `50m` | `8Mi` / `32Mi` |
| `pulsegrid-otel-collector` | `otel/opentelemetry-collector-contrib:0.114.0` | `50m` / `200m` | `96Mi` / `256Mi` |
| **Total Requests** | | **170m** | **392Mi** |

## Deploy on `kind`

Ensure the PulseGrid host stack (backend `:4101`, Tempo, Loki, Prometheus, UI `:4100`) and your `kind` cluster are running, then run:

```bash
./examples/shoplite/deploy-kind.sh
```

Optional overrides:
```bash
KIND_CLUSTER=kind GATEWAY_ENDPOINT=172.18.0.1:4317 ./examples/shoplite/deploy-kind.sh
```

Access:
- **ShopLite Storefront**: `http://172.18.0.2:30480`
- **PulseGrid UI**: `http://localhost:4100`

## Teardown

Removes only the `shoplite` and `pulsegrid-system` namespaces:

```bash
./examples/shoplite/teardown-kind.sh
```

## What to Look At in PulseGrid

1. **Service Map & Distributed Traces**: Filter for `shoplite-api` and `shoplite-orders`. Click a `POST /api/orders` trace to see the end-to-end waterfall across Express (`shoplite-api`) -> HTTP `fetch` propagation -> Express (`shoplite-orders`) -> PostgreSQL transaction spans (`BEGIN`, `SELECT ... FOR UPDATE`, `UPDATE`, `INSERT`, `COMMIT`).
2. **Cache Hits vs. Cache Misses**: Inspect `GET /api/products/:id` traces — cache misses include a `pg.query` child span plus Redis `SETEX`, while cache hits resolve solely via Redis `GET`.
3. **Latency Outliers (`/api/slow`)**: Look at p95/p99 latency spikes caused by `pg_sleep(0.6 + random()*0.6)` (~600–1200ms) and trace them directly to the slow SQL span.
4. **Error Traces & Correlated Logs (`/api/error` & `502` Payment Timeouts)**: Filter for `status=ERROR` traces (~50% on `/api/error` and ~3% `"payment gateway timeout"` on `POST /orders`), then jump straight to the trace-correlated `ERROR` logs emitted via `@opentelemetry/sdk-logs` with `trace_id` and `span_id`.
5. **Kubernetes Infrastructure & Metrics**: Check pod CPU/memory utilization and 10-second OTLP metric exports for `shoplite-api` and `shoplite-orders` alongside host/cluster telemetry.
