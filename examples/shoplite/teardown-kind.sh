#!/usr/bin/env bash
set -euo pipefail

echo "==> Deleting namespaces 'shoplite' and 'pulsegrid-system'..."
kubectl delete namespace shoplite pulsegrid-system --ignore-not-found
echo "==> Teardown complete."
