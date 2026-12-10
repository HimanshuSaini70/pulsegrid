#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://172.18.0.2:30480}"
MODE="${MODE:-mixed}"
DURATION="${DURATION:-60}"
RPS="${RPS:-10}"

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS] [KEY=VALUE ...]

Generate configurable HTTP traffic against ShopLite.

Options:
  --url URL           Target base URL (default: ${BASE_URL})
  --mode MODE         Traffic mode: mixed|browse|checkout|errors|slow|spike|logs (default: ${MODE})
  --duration SECONDS  Duration in seconds (default: ${DURATION})
  --rps N             Target requests per second (default: ${RPS})
  -h, --help          Show this help message

Examples:
  $(basename "$0") MODE=mixed DURATION=60 RPS=10
  $(basename "$0") MODE=logs DURATION=60
  $(basename "$0") --mode checkout --duration 30 --rps 15 --url http://172.18.0.2:30480
  BASE_URL=http://172.18.0.2:30480 MODE=spike DURATION=20 RPS=20 $(basename "$0")

Note:
  MODE=logs posts bursts to /api/admin/generate-logs every 2.5s (respecting the
  2000ms endpoint rate limit) so varied structured logs flow into PulseGrid.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --url)
      BASE_URL="${2:?Missing value for --url}"
      shift 2
      ;;
    --url=*)
      BASE_URL="${1#*=}"
      shift
      ;;
    --mode)
      MODE="${2:?Missing value for --mode}"
      shift 2
      ;;
    --mode=*)
      MODE="${1#*=}"
      shift
      ;;
    --duration)
      DURATION="${2:?Missing value for --duration}"
      shift 2
      ;;
    --duration=*)
      DURATION="${1#*=}"
      shift
      ;;
    --rps)
      RPS="${2:?Missing value for --rps}"
      shift 2
      ;;
    --rps=*)
      RPS="${1#*=}"
      shift
      ;;
    BASE_URL=*)
      BASE_URL="${1#*=}"
      shift
      ;;
    MODE=*)
      MODE="${1#*=}"
      shift
      ;;
    DURATION=*)
      DURATION="${1#*=}"
      shift
      ;;
    RPS=*)
      RPS="${1#*=}"
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

BASE_URL="${BASE_URL%/}"

case "${MODE}" in
  mixed|browse|checkout|errors|slow|spike|logs) ;;
  *)
    echo "Invalid MODE '${MODE}'. Must be one of: mixed, browse, checkout, errors, slow, spike, logs" >&2
    exit 1
    ;;
esac

if ! [[ "${DURATION}" =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid DURATION '${DURATION}'. Must be a positive integer." >&2
  exit 1
fi

if ! [[ "${RPS}" =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid RPS '${RPS}'. Must be a positive integer." >&2
  exit 1
fi

EFFECTIVE_RPS="${RPS}"
if [[ "${MODE}" == "spike" ]]; then
  EFFECTIVE_RPS=$(( RPS * 3 ))
fi

TMP_DIR="$(mktemp -d)"
CODES_FILE="${TMP_DIR}/codes.log"
touch "${CODES_FILE}"
STOP_REQUESTED=0
SUMMARY_PRINTED=0

print_summary() {
  if [[ "${SUMMARY_PRINTED}" -eq 1 ]]; then
    return
  fi
  SUMMARY_PRINTED=1

  local end_ts elapsed
  end_ts="$(date +%s)"
  elapsed=$(( end_ts - START_TS ))
  if [[ "${elapsed}" -lt 1 ]]; then
    elapsed=1
  fi

  local counts
  counts="$(awk '
    BEGIN { total=0; c2=0; c4=0; c5=0; other=0 }
    {
      total++
      code = $1 + 0
      if (code >= 200 && code < 300) c2++
      else if (code >= 400 && code < 500) c4++
      else if (code >= 500 && code < 600) c5++
      else other++
    }
    END { printf "%d %d %d %d %d", total, c2, c4, c5, other }
  ' "${CODES_FILE}")"

  local total c2 c4 c5 other actual_rps
  read -r total c2 c4 c5 other <<< "${counts}"
  actual_rps="$(awk -v t="${total}" -v e="${elapsed}" 'BEGIN { printf "%.2f", t / e }')"

  echo ""
  echo "+--------------------+------------------------------------------+"
  echo "| ShopLite Traffic   | Summary                                  |"
  echo "+--------------------+------------------------------------------+"
  printf "| %-18s | %-40s |\n" "Base URL" "${BASE_URL}"
  printf "| %-18s | %-40s |\n" "Mode" "${MODE} (effective ${EFFECTIVE_RPS} RPS)"
  printf "| %-18s | %-40s |\n" "Elapsed" "${elapsed}s / ${DURATION}s"
  printf "| %-18s | %-40s |\n" "Total Sent" "${total}"
  printf "| %-18s | %-40s |\n" "2xx Success" "${c2}"
  printf "| %-18s | %-40s |\n" "4xx Client Err" "${c4}"
  printf "| %-18s | %-40s |\n" "5xx Server Err" "${c5}"
  printf "| %-18s | %-40s |\n" "Other / Conn Err" "${other}"
  printf "| %-18s | %-40s |\n" "Actual Rate" "${actual_rps} req/s"
  echo "+--------------------+------------------------------------------+"
}

cleanup() {
  rm -rf "${TMP_DIR}"
}

handle_signal() {
  STOP_REQUESTED=1
}

trap handle_signal INT TERM
trap cleanup EXIT

send_req() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  local req_id="req-$(date +%s)-${RANDOM}"
  local ua="ShopLite-TrafficGen/1.0"
  local code

  if [[ -n "${body}" ]]; then
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X "${method}" -H "Content-Type: application/json" -H "User-Agent: ${ua}" -H "X-Request-Id: ${req_id}" -d "${body}" "${BASE_URL}${path}" || echo "000")"
  else
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X "${method}" -H "User-Agent: ${ua}" -H "X-Request-Id: ${req_id}" "${BASE_URL}${path}" || echo "000")"
  fi
  printf '%s\n' "${code}" >> "${CODES_FILE}"
}

dispatch_request() {
  local seq="$1"
  local pid12=$(( (seq % 12) + 1 ))
  local pid15=$(( (seq % 15) + 1 ))

  case "${MODE}" in
    browse)
      case $(( seq % 6 )) in
        0) send_req GET "/api/products" & ;;
        1) send_req GET "/api/products/${pid15}" & ;;
        2) send_req GET "/api/recommendations/${pid12}" & ;;
        3) send_req GET "/api/search?q=audio" & ;;
        4) send_req GET "/api/stats" & ;;
        5) send_req GET "/api/inventory" & ;;
      esac
      ;;
    checkout)
      case $(( seq % 10 )) in
        0) send_req POST "/api/orders" "{\"productId\":${pid12},\"quantity\":999}" & ;;
        1) send_req POST "/api/orders" "{}" & ;;
        2) send_req PATCH "/api/products/${pid12}/stock" '{"delta":1}' & ;;
        3) send_req GET "/api/orders" & ;;
        *) send_req POST "/api/orders" "{\"productId\":${pid12},\"quantity\":1,\"customerEmail\":\"traffic-sh@shoplite.local\"}" & ;;
      esac
      ;;
    errors)
      case $(( seq % 5 )) in
        0) send_req GET "/api/error" & ;;
        1) send_req GET "/api/nonexistent-route" & ;;
        2) send_req GET "/api/products/$(( 13 + (seq % 3) ))" & ;;
        3) send_req POST "/api/orders" "{}" & ;;
        4) send_req PATCH "/api/products/${pid12}/stock" '{"delta":"invalid"}' & ;;
      esac
      ;;
    slow)
      case $(( seq % 5 )) in
        0) send_req GET "/api/health/deep" & ;;
        *) send_req GET "/api/slow" & ;;
      esac
      ;;
    mixed|spike)
      if [[ $(( seq % 20 )) -eq 0 ]]; then
        send_req GET "/api/error" &
      elif [[ $(( seq % 10 )) -eq 5 ]]; then
        send_req GET "/api/slow" &
      else
        case $(( seq % 13 )) in
          0) send_req GET "/api/products" & ;;
          1|2) send_req GET "/api/products/${pid15}" & ;;
          3)
            if [[ $(( seq % 3 )) -eq 0 ]]; then
              send_req GET "/api/search?q=nonexistent" &
            else
              send_req GET "/api/search?q=audio" &
            fi
            ;;
          4) send_req GET "/api/recommendations/${pid12}" & ;;
          5) send_req GET "/api/stats" & ;;
          6) send_req GET "/api/inventory" & ;;
          7) send_req GET "/api/health/deep" & ;;
          8|9)
            if [[ $(( seq % 11 )) -eq 0 ]]; then
              send_req POST "/api/orders" "{\"productId\":${pid12},\"quantity\":999}" &
            elif [[ $(( seq % 13 )) -eq 0 ]]; then
              send_req POST "/api/orders" "{}" &
            else
              send_req POST "/api/orders" "{\"productId\":${pid12},\"quantity\":1,\"customerEmail\":\"traffic-sh@shoplite.local\"}" &
            fi
            ;;
          10) send_req PATCH "/api/products/${pid12}/stock" '{"delta":1}' & ;;
          11) send_req GET "/api/orders" & ;;
          12) send_req GET "/api/nonexistent-route" & ;;
        esac
      fi
      ;;
  esac
}

if [[ "${MODE}" == "logs" ]]; then
  echo "Starting ShopLite traffic generator: url=${BASE_URL} mode=logs duration=${DURATION}s interval=2.5s"

  START_TS="$(date +%s)"
  END_TS=$(( START_TS + DURATION ))
  SEQ=0
  NEXT_REPORT_TS=$(( START_TS + 5 ))

  while [[ "${STOP_REQUESTED}" -eq 0 ]]; do
    NOW_TS="$(date +%s)"
    if [[ "${NOW_TS}" -ge "${END_TS}" ]]; then
      break
    fi

    SEQ=$(( SEQ + 1 ))
    case $(( SEQ % 4 )) in
      1) payload='{"count":100,"level":"mixed","mode":"traffic-sh"}' ;;
      2) payload='{"count":50,"level":"error","mode":"traffic-sh"}' ;;
      3) payload='{"count":40,"level":"warn","mode":"traffic-sh"}' ;;
      0) payload='{"count":80,"level":"info","mode":"traffic-sh"}' ;;
    esac
    send_req POST "/api/admin/generate-logs" "${payload}"

    NOW_TS="$(date +%s)"
    if [[ "${NOW_TS}" -ge "${NEXT_REPORT_TS}" ]]; then
      echo "  ... ${SEQ} log bursts dispatched ($(( NOW_TS - START_TS ))s elapsed)"
      NEXT_REPORT_TS=$(( NOW_TS + 5 ))
    fi

    # Sleep 2.5s in 0.5s increments so rate limit (>=2s) is respected and exits stay responsive.
    for _ in 1 2 3 4 5; do
      if [[ "${STOP_REQUESTED}" -eq 1 ]] || [[ "$(date +%s)" -ge "${END_TS}" ]]; then
        break
      fi
      sleep 0.5
    done
  done

  print_summary
  exit 0
fi

echo "Starting ShopLite traffic generator: url=${BASE_URL} mode=${MODE} duration=${DURATION}s rps=${EFFECTIVE_RPS}"

START_TS="$(date +%s)"
END_TS=$(( START_TS + DURATION ))
SEQ=0
NEXT_REPORT_TS=$(( START_TS + 5 ))

# Use 0.2s ticks (5 ticks/sec) with fixed-point milli-request accumulator for smooth pacing.
TICK_SEC="0.2"
MILLI_PER_TICK=$(( EFFECTIVE_RPS * 200 ))
ACCUM=0

while [[ "${STOP_REQUESTED}" -eq 0 ]]; do
  NOW_TS="$(date +%s)"
  if [[ "${NOW_TS}" -ge "${END_TS}" ]]; then
    break
  fi

  ACCUM=$(( ACCUM + MILLI_PER_TICK ))
  BATCH=$(( ACCUM / 1000 ))
  ACCUM=$(( ACCUM % 1000 ))

  for (( b = 0; b < BATCH; b++ )); do
    if [[ "${STOP_REQUESTED}" -eq 1 ]]; then
      break
    fi
    SEQ=$(( SEQ + 1 ))
    dispatch_request "${SEQ}"
    if [[ $(( SEQ % 64 )) -eq 0 ]]; then
      wait
    fi
  done

  if [[ "${NOW_TS}" -ge "${NEXT_REPORT_TS}" ]]; then
    echo "  ... ${SEQ} requests dispatched ($(( NOW_TS - START_TS ))s elapsed)"
    NEXT_REPORT_TS=$(( NOW_TS + 5 ))
  fi

  sleep "${TICK_SEC}"
done

wait
print_summary
