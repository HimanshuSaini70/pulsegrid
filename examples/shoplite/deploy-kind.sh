#!/usr/bin/env bash
set -euo pipefail

KIND_CLUSTER="${KIND_CLUSTER:-kind}"
GATEWAY_ENDPOINT="${GATEWAY_ENDPOINT:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BUILT_IMAGES=(
  "shoplite-app:1.0.0"
  "ghcr.io/himanshusaini70/pulsegrid-control-plane:latest"
  "ghcr.io/himanshusaini70/pulsegrid-mcp-server:latest"
)

EXTERNAL_IMAGES=(
  "postgres:16-alpine"
  "redis:7-alpine"
  "nginx:1.27-alpine"
  "curlimages/curl:8.11.1"
  "otel/opentelemetry-collector-contrib:0.114.0"
)

load_kind_image() {
  local img="$1"
  if ! kind load docker-image --name "${KIND_CLUSTER}" "${img}" 2>/dev/null; then
    echo "    -> Falling back to linux/amd64 ctr import for ${img}..."
    docker save --platform linux/amd64 "${img}" \
      | docker exec -i "${KIND_CLUSTER}-control-plane" ctr --namespace=k8s.io images import --platform linux/amd64 - >/dev/null
  fi
}

echo "==> [1/5] Building ShopLite and PulseGrid images..."
docker build -t shoplite-app:1.0.0 "${SCRIPT_DIR}/app"
(
  cd "${REPO_ROOT}"
  docker build -f deploy/docker/control-plane.Dockerfile -t ghcr.io/himanshusaini70/pulsegrid-control-plane:latest "${REPO_ROOT}"
  docker build -f deploy/docker/mcp-server.Dockerfile -t ghcr.io/himanshusaini70/pulsegrid-mcp-server:latest "${REPO_ROOT}"
)

echo "==> [2/5] Loading built and external images into kind cluster '${KIND_CLUSTER}'..."
for img in "${BUILT_IMAGES[@]}"; do
  load_kind_image "${img}"
done
for img in "${EXTERNAL_IMAGES[@]}"; do
  docker pull --platform linux/amd64 "${img}" >/dev/null 2>&1 || docker pull "${img}"
  load_kind_image "${img}"
done

echo "==> [3/5] Installing PulseGrid Helm release into namespace 'pulsegrid-system'..."
if kubectl -n pulsegrid-system get deploy pulsegrid-otel-collector >/dev/null 2>&1; then
  echo "    -> Removing legacy pulsegrid-otel-collector Deployment before switching to DaemonSet..."
  kubectl -n pulsegrid-system delete deploy pulsegrid-otel-collector --ignore-not-found
fi

HELM_ARGS=(
  upgrade --install pulsegrid "${REPO_ROOT}/infra/helm/pulsegrid"
  -n pulsegrid-system
  --create-namespace
  -f "${REPO_ROOT}/infra/helm/pulsegrid/values-kind.yaml"
)
if [[ -n "${GATEWAY_ENDPOINT}" ]]; then
  HELM_ARGS+=(--set "otelCollector.gateway.endpoint=${GATEWAY_ENDPOINT}")
fi

if ! helm "${HELM_ARGS[@]}"; then
  echo "    -> Helm upgrade hit an immutable resource conflict; reinstalling 'pulsegrid' release cleanly..."
  helm -n pulsegrid-system uninstall pulsegrid --wait || true
  helm "${HELM_ARGS[@]}"
fi

echo "==> [4/5] Deploying ShopLite manifests into namespace 'shoplite'..."
kubectl apply -k "${SCRIPT_DIR}/k8s"

echo "==> [5/5] Waiting for PulseGrid and ShopLite rollouts to complete..."
kubectl -n pulsegrid-system rollout status deployment/pulsegrid-control-plane --timeout=180s
kubectl -n pulsegrid-system rollout status deployment/pulsegrid-mcp-server --timeout=180s
kubectl -n pulsegrid-system rollout status daemonset/pulsegrid-otel-collector --timeout=180s

for deploy in postgres redis shoplite-api shoplite-orders shoplite-web shoplite-loadgen; do
  kubectl -n shoplite rollout status "deployment/${deploy}" --timeout=180s
done

NODE_IP="$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}' 2>/dev/null || true)"
NODE_IP="${NODE_IP:-172.18.0.2}"

echo ""
echo "ShopLite + PulseGrid kind deployment complete!"
echo "  PulseGrid UI           : http://${NODE_IP}:30410"
echo "  PulseGrid MCP          : http://${NODE_IP}:30412/health"
echo "  ShopLite + Traffic Lab : http://${NODE_IP}:30480"
echo ""
echo "Generate additional load with traffic.sh:"
echo "  ./examples/shoplite/traffic.sh MODE=mixed DURATION=60 RPS=10"
echo "  ./examples/shoplite/traffic.sh --mode checkout --duration 30 --rps 15 --url http://${NODE_IP}:30480"
echo "  ./examples/shoplite/traffic.sh --mode errors --duration 20 --rps 10 --url http://${NODE_IP}:30480"
echo "  ./examples/shoplite/traffic.sh --mode spike --duration 20 --rps 20 --url http://${NODE_IP}:30480"
