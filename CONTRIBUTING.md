# Contributing to PulseGrid

Thank you for your interest in contributing to **PulseGrid**! All contributions are licensed under the [Apache License 2.0](LICENSE).

## Repository Layout

- `packages/backend` — Node.js / TypeScript control plane API & OTLP HTTP receiver (`:4101`)
- `packages/mcp-server` — Model Context Protocol server (`:4102` / stdio)
- `packages/web` — React + Vite observability console (`:4100`)
- `infra/` — Docker Compose profiles, OTel Collector, Prometheus, Tempo, Loki, Grafana, and Helm chart (`infra/helm/pulsegrid`)
- `examples/` — Reference instrumented workloads (including `examples/shoplite` for Kubernetes / kind)

## Local Setup

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/HimanshuSaini70/pulsegrid.git
   cd pulsegrid
   ```
2. Install dependencies (requires Node.js >= 20):
   ```bash
   npm install
   ```
3. Start the development servers:
   ```bash
   npm run dev
   ```

## Verification Before Opening a Pull Request

Please verify all builds and infrastructure manifests pass locally:

```bash
# Build all TypeScript workspaces
npm run build

# Validate Docker Compose configuration
docker compose -f infra/docker-compose.yml \
  --profile metrics --profile logs --profile tracing \
  --profile uptime --profile alerts --profile grafana \
  --profile clickhouse --profile redis config --quiet

# Lint the Helm chart
helm lint infra/helm/pulsegrid
helm lint infra/helm/pulsegrid -f infra/helm/pulsegrid/values-kind.yaml
```

## Pull Request Guidelines

- Keep changes focused and scoped to a single feature or bug fix.
- Follow existing TypeScript, React, and YAML conventions in the repository.
- Update `README.md` or `packages/web/src/pages/DocsPage.tsx` when introducing new user-facing flags or integrations.
- Open an issue first using the provided templates for major architectural changes.
