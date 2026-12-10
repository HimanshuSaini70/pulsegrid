#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PulseGrid Universal Agent & Stack Installer
# Usage:
#   ./infra/scripts/install-agent.sh --target vm|docker|k8s|redis|postgres \
#       [--endpoint http://localhost:4101] \
#       [--modules metrics,logs,tracing,uptime,alerts,slo,mcp] \
#       [--dry-run]
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

TARGET="vm"
ENDPOINT="http://localhost:4101"
MODULES="metrics,logs,tracing,uptime,alerts,slo,mcp"
DRY_RUN=false
OUTPUT_DIR="${REPO_ROOT}/infra/.generated"

usage() {
  cat <<EOF
PulseGrid Universal Telemetry & Agent Installer

Usage:
  $(basename "$0") [OPTIONS]

Options:
  --target <type>       Target environment: vm | docker | k8s | redis | postgres (default: vm)
  --endpoint <url>      PulseGrid OTLP HTTP / Control Plane endpoint (default: http://localhost:4101)
  --modules <list>      Comma-separated modules (default: metrics,logs,tracing,uptime,alerts,slo,mcp)
  --output-dir <path>   Directory for generated configs (default: infra/.generated)
  --dry-run             Print generated configuration and commands without executing
  -h, --help            Show this help message

Examples:
  $(basename "$0") --target vm --endpoint http://localhost:4101 --modules metrics,logs,tracing
  $(basename "$0") --target docker --modules metrics,logs,tracing,uptime,alerts,grafana
  $(basename "$0") --target k8s --modules metrics,logs,tracing,slo,mcp --dry-run
  $(basename "$0") --target redis --endpoint http://localhost:4101
  $(basename "$0") --target postgres --endpoint http://localhost:4101
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    --endpoint)
      ENDPOINT="${2:-}"
      shift 2
      ;;
    --modules)
      MODULES="${2:-}"
      shift 2
      ;;
    --output-dir)
      OUTPUT_DIR="${2:-}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown argument '$1'" >&2
      usage
      exit 1
      ;;
  esac
done

case "${TARGET}" in
  vm|docker|k8s|redis|postgres) ;;
  *)
    echo "Error: Invalid --target '${TARGET}'. Must be one of: vm, docker, k8s, redis, postgres" >&2
    exit 1
    ;;
esac

has_module() {
  local mod="$1"
  [[ ",${MODULES}," == *",${mod},"* ]]
}

log_info() {
  echo "[pulsegrid-install] $*"
}

generate_vm_otel_yaml() {
  cat <<EOF
extensions:
  health_check:
    endpoint: 0.0.0.0:13133

receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318
  hostmetrics:
    collection_interval: 15s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      network: {}
      load: {}

processors:
  memory_limiter:
    check_interval: 1s
    limit_mib: 256
    spike_limit_mib: 64
  resourcedetection:
    detectors: [env, system]
    timeout: 5s
  batch:
    timeout: 5s
    send_batch_size: 1024

exporters:
  otlphttp/pulsegrid:
    endpoint: ${ENDPOINT}
    compression: gzip

service:
  extensions: [health_check]
  pipelines:
EOF
  if has_module "metrics"; then
    cat <<EOF
    metrics:
      receivers: [otlp, hostmetrics]
      processors: [memory_limiter, resourcedetection, batch]
      exporters: [otlphttp/pulsegrid]
EOF
  fi
  if has_module "traces" || has_module "tracing"; then
    cat <<EOF
    traces:
      receivers: [otlp]
      processors: [memory_limiter, resourcedetection, batch]
      exporters: [otlphttp/pulsegrid]
EOF
  fi
  if has_module "logs"; then
    cat <<EOF
    logs:
      receivers: [otlp]
      processors: [memory_limiter, resourcedetection, batch]
      exporters: [otlphttp/pulsegrid]
EOF
  fi
}

generate_redis_otel_yaml() {
  cat <<EOF
receivers:
  redis:
    endpoint: "localhost:6379"
    collection_interval: 15s

processors:
  batch:
    timeout: 5s

exporters:
  otlphttp/pulsegrid:
    endpoint: ${ENDPOINT}

service:
  pipelines:
    metrics:
      receivers: [redis]
      processors: [batch]
      exporters: [otlphttp/pulsegrid]
EOF
}

generate_postgres_otel_yaml() {
  cat <<EOF
receivers:
  postgresql:
    endpoint: "localhost:5432"
    transport: tcp
    username: "\${env:POSTGRES_USER}"
    password: "\${env:POSTGRES_PASSWORD}"
    databases:
      - postgres
    collection_interval: 15s

processors:
  batch:
    timeout: 5s

exporters:
  otlphttp/pulsegrid:
    endpoint: ${ENDPOINT}

service:
  pipelines:
    metrics:
      receivers: [postgresql]
      processors: [batch]
      exporters: [otlphttp/pulsegrid]
EOF
}

build_docker_profiles() {
  local profiles=()
  local compose_valid=("metrics" "logs" "tracing" "uptime" "alerts" "grafana" "clickhouse" "redis")
  IFS=',' read -ra requested <<< "${MODULES}"
  for m in "${requested[@]}"; do
    m="$(echo "$m" | xargs)"
    for valid in "${compose_valid[@]}"; do
      if [[ "${m}" == "${valid}" ]]; then
        profiles+=("--profile" "${m}")
      fi
    done
  done
  echo "${profiles[*]}"
}

log_info "Target:   ${TARGET}"
log_info "Endpoint: ${ENDPOINT}"
log_info "Modules:  ${MODULES}"
log_info "Dry-Run:  ${DRY_RUN}"
echo ""

case "${TARGET}" in
  vm)
    CFG_FILE="${OUTPUT_DIR}/otel-agent-vm.yaml"
    YAML_CONTENT="$(generate_vm_otel_yaml)"
    echo "--- Generated OTel Collector VM Config (${CFG_FILE}) ---"
    echo "${YAML_CONTENT}"
    echo ""
    RUN_CMD="docker run -d --name pulsegrid-otel-agent --restart unless-stopped --network host -v ${CFG_FILE}:/etc/otelcol-contrib/config.yaml:ro otel/opentelemetry-collector-contrib:0.114.0 --config=/etc/otelcol-contrib/config.yaml"
    if [[ "${DRY_RUN}" == "true" ]]; then
      log_info "[dry-run] Would write ${CFG_FILE}"
      log_info "[dry-run] Would run: ${RUN_CMD}"
    else
      mkdir -p "${OUTPUT_DIR}"
      printf '%s\n' "${YAML_CONTENT}" > "${CFG_FILE}"
      log_info "Wrote ${CFG_FILE}"
      if command -v docker >/dev/null 2>&1; then
        log_info "Starting OTel Collector agent container..."
        docker rm -f pulsegrid-otel-agent >/dev/null 2>&1 || true
        eval "${RUN_CMD}"
        log_info "pulsegrid-otel-agent is running and streaming to ${ENDPOINT}"
      else
        log_info "Docker not found. Run manually with otelcol-contrib binary:"
        echo "  otelcol-contrib --config=${CFG_FILE}"
      fi
    fi
    ;;

  docker)
    PROFILES="$(build_docker_profiles)"
    COMPOSE_CMD="docker compose -f ${REPO_ROOT}/infra/docker-compose.yml ${PROFILES} up -d"
    echo "--- Docker Compose Command ---"
    echo "${COMPOSE_CMD}"
    echo ""
    if [[ "${DRY_RUN}" == "true" ]]; then
      log_info "[dry-run] Would run: ${COMPOSE_CMD}"
    else
      if ! command -v docker >/dev/null 2>&1; then
        echo "Error: docker CLI is required for --target docker" >&2
        exit 1
      fi
      log_info "Launching PulseGrid Docker infrastructure stack..."
      eval "${COMPOSE_CMD}"
    fi
    ;;

  k8s)
    HELM_SET_ARGS=()
    for m in metrics logs tracing uptime alerts slo mcp ebpf grafana clickhouse; do
      if has_module "${m}"; then
        HELM_SET_ARGS+=("--set" "modules.${m}=true")
      else
        HELM_SET_ARGS+=("--set" "modules.${m}=false")
      fi
    done
    HELM_CMD="helm upgrade --install pulsegrid ${REPO_ROOT}/infra/helm/pulsegrid --namespace pulsegrid --create-namespace ${HELM_SET_ARGS[*]}"
    echo "--- Kubernetes Helm Command ---"
    echo "${HELM_CMD}"
    echo ""
    if [[ "${DRY_RUN}" == "true" ]]; then
      log_info "[dry-run] Would run: ${HELM_CMD}"
    else
      if ! command -v helm >/dev/null 2>&1; then
        echo "Error: helm CLI is required for --target k8s" >&2
        exit 1
      fi
      log_info "Deploying PulseGrid Helm chart..."
      eval "${HELM_CMD}"
    fi
    ;;

  redis)
    CFG_FILE="${OUTPUT_DIR}/otel-agent-redis.yaml"
    YAML_CONTENT="$(generate_redis_otel_yaml)"
    echo "--- Generated OTel Redis Receiver Config (${CFG_FILE}) ---"
    echo "${YAML_CONTENT}"
    echo ""
    if [[ "${DRY_RUN}" == "true" ]]; then
      log_info "[dry-run] Would write ${CFG_FILE}"
      log_info "[dry-run] Would launch redis-exporter profile via docker compose"
    else
      mkdir -p "${OUTPUT_DIR}"
      printf '%s\n' "${YAML_CONTENT}" > "${CFG_FILE}"
      log_info "Wrote ${CFG_FILE}"
      if command -v docker >/dev/null 2>&1; then
        docker compose -f "${REPO_ROOT}/infra/docker-compose.yml" --profile redis up -d
      fi
    fi
    ;;

  postgres)
    CFG_FILE="${OUTPUT_DIR}/otel-agent-postgres.yaml"
    YAML_CONTENT="$(generate_postgres_otel_yaml)"
    echo "--- Generated OTel PostgreSQL Receiver Config (${CFG_FILE}) ---"
    echo "${YAML_CONTENT}"
    echo ""
    if [[ "${DRY_RUN}" == "true" ]]; then
      log_info "[dry-run] Would write ${CFG_FILE}"
      log_info "[dry-run] Run with: POSTGRES_USER=postgres POSTGRES_PASSWORD=secret otelcol-contrib --config=${CFG_FILE}"
    else
      mkdir -p "${OUTPUT_DIR}"
      printf '%s\n' "${YAML_CONTENT}" > "${CFG_FILE}"
      log_info "Wrote ${CFG_FILE}"
      log_info "Start collector with: POSTGRES_USER=postgres POSTGRES_PASSWORD=secret otelcol-contrib --config=${CFG_FILE}"
    fi
    ;;
esac
