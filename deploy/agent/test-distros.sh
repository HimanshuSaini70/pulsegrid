#!/usr/bin/env bash
# =============================================================================
# PulseGrid agent installer — multi-distro test harness
#
# Runs deploy/agent/install.sh inside throwaway Docker containers (docker run
# --rm) for each supported distribution and asserts that:
#   install    the installer exits 0 with --no-start
#   binary     `otelcol-contrib --version` runs
#   config     /etc/otelcol-contrib/config.yaml exists, mode 0640, endpoint set
#   validate   `otelcol-contrib validate --config=...` passes
#   smoke      the collector actually starts with the config ("Everything is ready")
#   rerun      re-running the installer is idempotent (no new config backup)
#   uninstall  `--uninstall` removes the binary and keeps a config backup
#   nokeyleak  the full API key never appears in installer output
#
# Usage:
#   deploy/agent/test-distros.sh [--parallel] [--version X.Y.Z] [--keep-logs] [image ...]
#   deploy/agent/test-distros.sh --clean-cache
#
# Downloads are cached in the Docker volume "pulsegrid-agent-test-cache"
# (mounted at /cache, passed via PULSEGRID_AGENT_CACHE_DIR; checksums are
# still verified on every install). Existing containers are never touched.
# =============================================================================
set -euo pipefail

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly INSTALLER="${SCRIPT_DIR}/install.sh"
readonly CACHE_VOLUME="pulsegrid-agent-test-cache"
readonly TEST_ENDPOINT="http://host.docker.internal:4101"
readonly TEST_API_KEY="pgk_harness_9f8e7d6c5b4a3210"
readonly CHECKS=(install binary config validate smoke rerun uninstall nokeyleak)

DEFAULT_IMAGES=(
  ubuntu:24.04
  debian:12
  rockylinux:9
  almalinux:9
  fedora:41
  amazonlinux:2023
  opensuse/leap:15.6
  archlinux:latest
  alpine:3.20
)

PARALLEL=0
KEEP_LOGS=0
VERSION=""
IMAGES=()

usage() {
  sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --parallel)    PARALLEL=1; shift ;;
    --keep-logs)   KEEP_LOGS=1; shift ;;
    --version)     VERSION="${2:?--version requires a value}"; shift 2 ;;
    --clean-cache) docker volume rm "${CACHE_VOLUME}" >/dev/null 2>&1 && echo "Removed volume ${CACHE_VOLUME}" || echo "Volume ${CACHE_VOLUME} not present"; exit 0 ;;
    -h|--help)     usage; exit 0 ;;
    -*)            echo "Unknown option: $1" >&2; exit 2 ;;
    *)             IMAGES+=("$1"); shift ;;
  esac
done
[[ ${#IMAGES[@]} -gt 0 ]] || IMAGES=("${DEFAULT_IMAGES[@]}")

command -v docker >/dev/null 2>&1 || { echo "docker is required" >&2; exit 2; }
[[ -f "${INSTALLER}" ]] || { echo "installer not found: ${INSTALLER}" >&2; exit 2; }

LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pulsegrid-agent-test.XXXXXX")"
docker volume create "${CACHE_VOLUME}" >/dev/null

# POSIX sh executed inside each container (Alpine has no bash by default).
# Every check prints a machine-readable "PGTEST <check> PASS|FAIL" line.
read -r -d '' INNER_SCRIPT <<'INNER' || true
set -u
CFG=/etc/otelcol-contrib/config.yaml
result() { echo "PGTEST $1 $2"; }
section() { echo; echo "----- $1 -----"; }

if ! command -v bash >/dev/null 2>&1; then
  section "bootstrap bash"
  if command -v apk >/dev/null 2>&1; then apk add --no-cache --quiet bash; fi
fi

VERSION_ARGS=""
[ -n "${PG_VERSION}" ] && VERSION_ARGS="--version ${PG_VERSION}"

section "install"
# shellcheck disable=SC2086
if bash /opt/pulsegrid/install.sh --no-start --endpoint "${PG_ENDPOINT}" --api-key "${PG_API_KEY}" \
     --service-name "pg-harness" ${VERSION_ARGS}; then
  result install PASS
else
  result install FAIL
fi

section "binary"
if otelcol-contrib --version; then result binary PASS; else result binary FAIL; fi

section "config"
if [ -f "$CFG" ] && grep -q "endpoint: \"${PG_ENDPOINT}\"" "$CFG" \
   && [ "$(stat -c %a "$CFG" 2>/dev/null)" = "640" ]; then
  ls -l "$CFG"
  result config PASS
else
  ls -l /etc/otelcol-contrib 2>&1
  result config FAIL
fi

section "validate"
if otelcol-contrib validate --config="$CFG"; then result validate PASS; else result validate FAIL; fi

section "smoke"
timeout 25 otelcol-contrib --config="$CFG" >/tmp/otelcol-run.log 2>&1
if grep -q "Everything is ready" /tmp/otelcol-run.log; then
  result smoke PASS
else
  tail -n 40 /tmp/otelcol-run.log
  result smoke FAIL
fi

section "rerun"
before="$(ls /etc/otelcol-contrib | grep -c 'config.yaml.bak' || true)"
sleep 1
# shellcheck disable=SC2086
if bash /opt/pulsegrid/install.sh --no-start --endpoint "${PG_ENDPOINT}" --api-key "${PG_API_KEY}" \
     --service-name "pg-harness" ${VERSION_ARGS}; then
  after="$(ls /etc/otelcol-contrib | grep -c 'config.yaml.bak' || true)"
  if [ "$before" = "$after" ]; then result rerun PASS; else echo "new backup created ($before -> $after)"; result rerun FAIL; fi
else
  result rerun FAIL
fi

section "uninstall"
if bash /opt/pulsegrid/install.sh --uninstall \
   && { hash -r 2>/dev/null || true; ! command -v otelcol-contrib >/dev/null 2>&1; } \
   && ls /etc/otelcol-contrib/config.yaml.bak.* >/dev/null 2>&1; then
  result uninstall PASS
else
  result uninstall FAIL
fi
INNER

run_one() {
  local image="$1" slug log start rc
  slug="$(printf '%s' "${image}" | tr '/:.' '---')"
  log="${LOG_DIR}/${slug}.log"
  start=$(date +%s)
  set +e
  docker run --rm \
    --name "pg-agent-test-${slug}-$$" \
    --add-host=host.docker.internal:host-gateway \
    -v "${INSTALLER}:/opt/pulsegrid/install.sh:ro" \
    -v "${CACHE_VOLUME}:/cache" \
    -e PULSEGRID_AGENT_CACHE_DIR=/cache \
    -e PG_ENDPOINT="${TEST_ENDPOINT}" \
    -e PG_API_KEY="${TEST_API_KEY}" \
    -e PG_VERSION="${VERSION}" \
    -e NO_COLOR=1 \
    "${image}" /bin/sh -c "${INNER_SCRIPT}" >"${log}" 2>&1
  rc=$?
  set -e
  # The harness passes the key via env; it must never be echoed by the installer.
  if grep -v '^PGTEST' "${log}" | grep -qF "${TEST_API_KEY}"; then
    echo "PGTEST nokeyleak FAIL" >>"${log}"
  else
    echo "PGTEST nokeyleak PASS" >>"${log}"
  fi
  echo "PGTEST __docker_rc ${rc}" >>"${log}"
  echo "PGTEST __seconds $(( $(date +%s) - start ))" >>"${log}"
}

echo "PulseGrid agent installer test — ${#IMAGES[@]} image(s), logs in ${LOG_DIR}"
for image in "${IMAGES[@]}"; do
  if [[ "${PARALLEL}" -eq 1 ]]; then
    run_one "${image}" &
  else
    printf '  running %-22s ... ' "${image}"
    run_one "${image}"
    echo "done"
  fi
done
[[ "${PARALLEL}" -eq 1 ]] && wait

# ---------------------------------------------------------------------------
# Results table
# ---------------------------------------------------------------------------
printf '\n%-22s' "DISTRO"
for c in "${CHECKS[@]}"; do printf ' %-9s' "${c^^}"; done
printf ' %-6s %s\n' "TIME" "RESULT"

failures=0
for image in "${IMAGES[@]}"; do
  slug="$(printf '%s' "${image}" | tr '/:.' '---')"
  log="${LOG_DIR}/${slug}.log"
  overall="PASS"
  printf '%-22s' "${image}"
  for c in "${CHECKS[@]}"; do
    r="$(awk -v c="${c}" '$1 == "PGTEST" && $2 == c {r = $3} END {print r}' "${log}")"
    [[ -n "${r}" ]] || r="FAIL"
    [[ "${r}" == "PASS" ]] || overall="FAIL"
    printf ' %-9s' "${r}"
  done
  secs="$(awk '$1 == "PGTEST" && $2 == "__seconds" {print $3}' "${log}")"
  printf ' %-6s %s\n' "${secs:-?}s" "${overall}"
  [[ "${overall}" == "PASS" ]] || failures=$((failures + 1))
done

echo
if [[ "${failures}" -eq 0 ]]; then
  echo "All ${#IMAGES[@]} distributions passed."
  [[ "${KEEP_LOGS}" -eq 1 ]] && echo "Logs: ${LOG_DIR}" || rm -rf "${LOG_DIR}"
  exit 0
fi
echo "${failures} distribution(s) failed. Logs: ${LOG_DIR}"
exit 1
