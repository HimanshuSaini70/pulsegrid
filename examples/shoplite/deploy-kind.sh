#!/usr/bin/env bash
set -euo pipefail

KIND_CLUSTER="${KIND_CLUSTER:-kind}"
GATEWAY_ENDPOINT="${GATEWAY_ENDPOINT:-172.18.0.1:4317}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

echo "==> [1/5] Building shoplite-app:1.0.0 image..."
docker build -t shoplite-app:1.0.0 "${SCRIPT_DIR}/app"

IMAGES=(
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

echo "==> [2/5] Pulling external images and loading all images into kind cluster '${KIND_CLUSTER}'..."
load_kind_image shoplite-app:1.0.0
for img in "${IMAGES[@]}"; do
  docker pull --platform linux/amd64 "${img}" >/dev/null 2>&1 || docker pull "${img}"
  load_kind_image "${img}"
done

echo "==> [3/5] Installing PulseGrid OTel Collector into namespace 'pulsegrid-system' (gateway=${GATEWAY_ENDPOINT})..."
helm upgrade --install pulsegrid "${REPO_ROOT}/infra/helm/pulsegrid" \
  -n pulsegrid-system \
  --create-namespace \
  -f "${REPO_ROOT}/infra/helm/pulsegrid/values-kind.yaml" \
  --set "otelCollector.gateway.endpoint=${GATEWAY_ENDPOINT}"

echo "==> [4/5] Deploying ShopLite manifests into namespace 'shoplite'..."
kubectl apply -k "${SCRIPT_DIR}/k8s"

echo "==> [5/5] Waiting for rollouts to complete..."
if kubectl -n pulsegrid-system get deployment/pulsegrid-otel-collector >/dev/null 2>&1; then
  kubectl -n pulsegrid-system rollout status deployment/pulsegrid-otel-collector --timeout=120s
elif kubectl -n pulsegrid-system get daemonset/pulsegrid-otel-collector >/dev/null 2>&1; then
  kubectl -n pulsegrid-system rollout status daemonset/pulsegrid-otel-collector --timeout=120s
fi

for deploy in postgres redis shoplite-api shoplite-orders shoplite-web shoplite-loadgen; do
  kubectl -n shoplite rollout status "deployment/${deploy}" --timeout=120s
done

NODE_IP="$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}' 2>/dev/null || true)"
NODE_IP="${NODE_IP:-172.18.0.2}"

echo ""
echo "ShopLite + PulseGrid kind deployment complete!"
echo "  ShopLite Storefront : http://${NODE_IP}:30480 (or http://172.18.0.2:30480)"
echo "  PulseGrid UI        : http://localhost:4100"
echo "  OTLP Collector      : http://pulsegrid-otel-collector.pulsegrid-system.svc.cluster.local:4318 -> ${GATEWAY_ENDPOINT}"
