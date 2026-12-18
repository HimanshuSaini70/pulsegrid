#!/usr/bin/env bash
# =============================================================================
# PulseGrid Linux agent installer
#
# Installs the official OpenTelemetry Collector Contrib distribution
# (otelcol-contrib) and configures it to ship host metrics, local log files and
# any OTLP data from local applications to a PulseGrid server.
#
#   curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \
#     | sudo bash -s -- --endpoint https://pulsegrid.example.com [--api-key pgk_xxx] \
#                       [--service-name my-host] [--version 0.166.0] [--no-start]
#
#   curl -fsSL .../install.sh | sudo bash -s -- --uninstall
#
# Supported: Debian/Ubuntu (.deb), RHEL/Rocky/Alma/CentOS Stream/Fedora/Amazon
# Linux/openSUSE/SLES (.rpm), Arch/Alpine/other (tarball + systemd or OpenRC).
# Architectures: x86_64 (amd64), aarch64 (arm64).
#
# The script is idempotent: re-running it upgrades/downgrades the collector to
# the requested version and rewrites the configuration (backing up the previous
# file only when it actually changes).
# =============================================================================
set -euo pipefail

readonly INSTALLER_VERSION="1.0.0"
readonly DEFAULT_OTELCOL_VERSION="0.166.0"
readonly RELEASES_BASE_URL="https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download"
readonly RELEASES_LATEST_API="https://api.github.com/repos/open-telemetry/opentelemetry-collector-releases/releases/latest"
readonly RELEASES_PAGE="https://github.com/open-telemetry/opentelemetry-collector-releases/releases"

readonly SERVICE="otelcol-contrib"
readonly SERVICE_USER="otelcol-contrib"
readonly CONFIG_DIR="/etc/otelcol-contrib"
readonly CONFIG_FILE="${CONFIG_DIR}/config.yaml"
readonly ENV_FILE="${CONFIG_DIR}/otelcol-contrib.conf"
readonly STATE_FILE="${CONFIG_DIR}/.pulsegrid-install"
readonly DATA_DIR="/var/lib/otelcol-contrib"
readonly STORAGE_DIR="${DATA_DIR}/file_storage"
readonly PACKAGE_BIN="/usr/bin/otelcol-contrib"
readonly TARBALL_BIN="/usr/local/bin/otelcol-contrib"
readonly SYSTEMD_UNIT="/etc/systemd/system/otelcol-contrib.service"
readonly SYSTEMD_DROPIN_DIR="/etc/systemd/system/otelcol-contrib.service.d"
readonly SYSTEMD_DROPIN="${SYSTEMD_DROPIN_DIR}/10-pulsegrid.conf"
readonly OPENRC_SCRIPT="/etc/init.d/otelcol-contrib"
readonly OPENRC_CONF="/etc/conf.d/otelcol-contrib"
readonly OPENRC_LOG_DIR="/var/log/otelcol-contrib"
readonly OTLP_GRPC_ENDPOINT="127.0.0.1:4317"
readonly OTLP_HTTP_ENDPOINT="127.0.0.1:4318"
readonly HEALTH_ENDPOINT="127.0.0.1:13133"
readonly LOCK_FILE="/run/pulsegrid-agent-install.lock"

# ----------------------------------------------------------------------------
# Options (environment variables act as defaults; flags win)
# ----------------------------------------------------------------------------
ENDPOINT="${PULSEGRID_ENDPOINT:-}"
API_KEY="${PULSEGRID_API_KEY:-}"
SERVICE_NAME="${PULSEGRID_SERVICE_NAME:-}"
OTELCOL_VERSION="${PULSEGRID_AGENT_VERSION:-${DEFAULT_OTELCOL_VERSION}}"
CACHE_DIR="${PULSEGRID_AGENT_CACHE_DIR:-}"
NO_START=0
UNINSTALL=0

# ----------------------------------------------------------------------------
# Runtime state
# ----------------------------------------------------------------------------
OS_ID=""
OS_ID_LIKE=""
OS_PRETTY=""
OS_FAMILY=""          # debian | rpm | alpine | arch | other
ARCH=""
METHOD=""             # deb | rpm | tarball
PKG_MGR=""            # apt | dnf | microdnf | yum | zypper | pacman | apk | ""
APT_UPDATED=0
TMP_DIR=""
ARTIFACT=""
OTELCOL_BIN=""
CONFIG_BACKUP=""
CREATED_USER=0
SERVICE_STATE="not started"
TIMESTAMP="$(date +%Y%m%d%H%M%S)"

# ----------------------------------------------------------------------------
# Output helpers
# ----------------------------------------------------------------------------
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_RED=$'\033[31m'
  C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_BLUE=$'\033[34m'
else
  C_RESET=""; C_BOLD=""; C_RED=""; C_GREEN=""; C_YELLOW=""; C_BLUE=""
fi

info()  { printf '%s==>%s %s\n' "${C_BLUE}${C_BOLD}" "${C_RESET}" "$*"; }
ok()    { printf '%s[ok]%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn()  { printf '%s[warn]%s %s\n' "${C_YELLOW}" "${C_RESET}" "$*" >&2; }
die()   { printf '%s[error]%s %s\n' "${C_RED}${C_BOLD}" "${C_RESET}" "$*" >&2; exit 1; }
have()  { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<EOF
PulseGrid Linux agent installer v${INSTALLER_VERSION}

Installs OpenTelemetry Collector Contrib (otelcol-contrib) and points it at a
PulseGrid server (OTLP/HTTP JSON).

Usage:
  install.sh --endpoint <url> [--api-key <key>] [--service-name <name>]
             [--version <x.y.z|latest>] [--no-start]
  install.sh --uninstall
  install.sh --help

Options:
  --endpoint <url>       PulseGrid base URL, e.g. https://pulsegrid.example.com
                         (must start with http:// or https://). Required.
  --api-key <key>        PulseGrid ingest API key (pgk_...). Sent as
                         "Authorization: Bearer <key>". Optional.
  --service-name <name>  Value for the service.name resource attribute on host
                         telemetry. Default: this machine's hostname.
  --version <ver>        otelcol-contrib version to install. Default:
                         ${DEFAULT_OTELCOL_VERSION}. "latest" resolves the newest
                         GitHub release (falls back to ${DEFAULT_OTELCOL_VERSION}).
  --no-start             Install and configure only; leave the service stopped
                         and disabled (useful for images and containers).
  --uninstall            Stop and remove the agent. Configuration is backed up
                         and kept in ${CONFIG_DIR}.
  -h, --help             Show this help.

Environment variables (defaults for the flags above):
  PULSEGRID_ENDPOINT, PULSEGRID_API_KEY, PULSEGRID_SERVICE_NAME,
  PULSEGRID_AGENT_VERSION, PULSEGRID_AGENT_CACHE_DIR (directory holding
  pre-downloaded release artifacts; checksums are still verified), NO_COLOR.

Examples:
  curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \\
    | sudo bash -s -- --endpoint https://pulsegrid.example.com --api-key pgk_xxx

  curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \\
    | sudo bash -s -- --uninstall
EOF
}

cleanup() {
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT

# Masks a secret as "<prefix>…<last4>", e.g. pgk_…a1b2. Short values are fully hidden.
mask_key() {
  local key="$1" prefix
  if [[ ${#key} -lt 12 ]]; then
    printf '****'
    return
  fi
  prefix="${key%%_*}"
  if [[ "${prefix}" != "${key}" && ${#prefix} -le 8 ]]; then
    prefix="${prefix}_"
  else
    prefix="${key:0:4}"
  fi
  printf '%s…%s' "${prefix}" "${key: -4}"
}

# ----------------------------------------------------------------------------
# Argument parsing & validation
# ----------------------------------------------------------------------------
require_value() {
  local flag="$1" value="${2-}"
  if [[ -z "${value}" || "${value}" == --* ]]; then
    die "${flag} requires a value. Run with --help for usage."
  fi
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --endpoint)        require_value "$1" "${2-}"; ENDPOINT="$2"; shift 2 ;;
      --endpoint=*)      ENDPOINT="${1#*=}"; shift ;;
      --api-key)         require_value "$1" "${2-}"; API_KEY="$2"; shift 2 ;;
      --api-key=*)       API_KEY="${1#*=}"; shift ;;
      --service-name)    require_value "$1" "${2-}"; SERVICE_NAME="$2"; shift 2 ;;
      --service-name=*)  SERVICE_NAME="${1#*=}"; shift ;;
      --version)         require_value "$1" "${2-}"; OTELCOL_VERSION="$2"; shift 2 ;;
      --version=*)       OTELCOL_VERSION="${1#*=}"; shift ;;
      --no-start)        NO_START=1; shift ;;
      --uninstall)       UNINSTALL=1; shift ;;
      -h|--help)         usage; exit 0 ;;
      *)                 die "Unknown option: $1 (run with --help for usage)" ;;
    esac
  done
}

validate_args() {
  [[ -n "${ENDPOINT}" ]] || die "--endpoint is required, e.g. --endpoint https://pulsegrid.example.com"
  if [[ ! "${ENDPOINT}" =~ ^https?:// ]]; then
    die "--endpoint must start with http:// or https:// (got: ${ENDPOINT})"
  fi
  # Restrict to URL-safe characters; also rejects '$' (collector env expansion), quotes and spaces.
  local url_re="^https?://[]A-Za-z0-9._~:/?#@!&'()*+,;=%[-]+\$"
  if [[ ! "${ENDPOINT}" =~ ${url_re} ]]; then
    die "--endpoint contains unsupported characters (spaces, quotes or '\$'): ${ENDPOINT}"
  fi
  if [[ "${ENDPOINT}" =~ ^https?://[/:]*$ ]]; then
    die "--endpoint is missing a host name (got: ${ENDPOINT})"
  fi
  while [[ "${ENDPOINT}" == */ ]]; do ENDPOINT="${ENDPOINT%/}"; done
  case "${ENDPOINT}" in
    */v1/traces|*/v1/metrics|*/v1/logs)
      die "--endpoint must be the PulseGrid base URL (without /v1/<signal>); the collector appends the OTLP paths itself." ;;
  esac

  if [[ -n "${API_KEY}" && ! "${API_KEY}" =~ ^[A-Za-z0-9._~+/=-]+$ ]]; then
    die "--api-key contains unsupported characters (allowed: letters, digits and . _ ~ + / = -)"
  fi

  if [[ -z "${SERVICE_NAME}" ]]; then
    SERVICE_NAME="$(uname -n 2>/dev/null || true)"
    SERVICE_NAME="${SERVICE_NAME//[^A-Za-z0-9._:-]/-}"
    [[ -n "${SERVICE_NAME}" ]] || SERVICE_NAME="linux-host"
  fi
  if [[ ! "${SERVICE_NAME}" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$ ]]; then
    die "--service-name must start with a letter/digit and contain only letters, digits, '.', '_', ':' or '-' (max 128 chars)"
  fi

  if [[ "${OTELCOL_VERSION}" != "latest" ]]; then
    OTELCOL_VERSION="${OTELCOL_VERSION#v}"
    if [[ ! "${OTELCOL_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      die "--version must look like 0.166.0 or be 'latest' (got: ${OTELCOL_VERSION})"
    fi
  fi
}

require_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    die "This installer must run as root. Re-run it with sudo, e.g.:
    curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh | sudo bash -s -- --endpoint <url>"
  fi
}

acquire_lock() {
  if have flock && [[ -d /run ]]; then
    exec 9>"${LOCK_FILE}"
    flock -n 9 || die "Another PulseGrid agent installation is in progress (lock: ${LOCK_FILE})."
  fi
}

# ----------------------------------------------------------------------------
# Platform detection
# ----------------------------------------------------------------------------
detect_platform() {
  [[ -r /etc/os-release ]] || die "/etc/os-release not found; cannot detect the Linux distribution."
  # shellcheck source=/dev/null
  OS_ID="$( . /etc/os-release && printf '%s' "${ID:-}")"
  # shellcheck source=/dev/null
  OS_ID_LIKE="$( . /etc/os-release && printf '%s' "${ID_LIKE:-}")"
  # shellcheck source=/dev/null
  OS_PRETTY="$( . /etc/os-release && printf '%s' "${PRETTY_NAME:-${ID:-unknown}}")"

  OS_FAMILY="other"
  local word
  for word in ${OS_ID} ${OS_ID_LIKE}; do
    case "${word}" in
      debian|ubuntu|linuxmint|pop|raspbian|kali)                        OS_FAMILY="debian"; break ;;
      rhel|centos|fedora|rocky|almalinux|ol|amzn|suse|sles|sled|opensuse|opensuse-*) OS_FAMILY="rpm"; break ;;
      alpine)                                                           OS_FAMILY="alpine"; break ;;
      arch|archarm|manjaro|endeavouros)                                 OS_FAMILY="arch"; break ;;
    esac
  done

  case "$(uname -m)" in
    x86_64|amd64)  ARCH="amd64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    *) die "Unsupported CPU architecture '$(uname -m)'. The PulseGrid agent installer supports x86_64 and aarch64." ;;
  esac

  case "${OS_FAMILY}" in
    debian) if have dpkg; then METHOD="deb"; else warn "dpkg not found; falling back to the tarball install."; METHOD="tarball"; fi ;;
    rpm)    if have rpm;  then METHOD="rpm"; else warn "rpm not found; falling back to the tarball install."; METHOD="tarball"; fi ;;
    *)      METHOD="tarball" ;;
  esac

  if   have apt-get;  then PKG_MGR="apt"
  elif have dnf;      then PKG_MGR="dnf"
  elif have microdnf; then PKG_MGR="microdnf"
  elif have yum;      then PKG_MGR="yum"
  elif have zypper;   then PKG_MGR="zypper"
  elif have pacman;   then PKG_MGR="pacman"
  elif have apk;      then PKG_MGR="apk"
  else PKG_MGR=""
  fi

  info "Detected ${OS_PRETTY} (${ARCH}); install method: ${METHOD}${PKG_MGR:+, package manager: ${PKG_MGR}}"
}

# ----------------------------------------------------------------------------
# Prerequisites
# ----------------------------------------------------------------------------
pkg_install() {
  case "${PKG_MGR}" in
    apt)
      if [[ "${APT_UPDATED}" -eq 0 ]]; then
        DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null
        APT_UPDATED=1
      fi
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" >/dev/null ;;
    dnf)      dnf install -y -q "$@" >/dev/null ;;
    microdnf) microdnf install -y "$@" >/dev/null ;;
    yum)      yum install -y -q "$@" >/dev/null ;;
    zypper)   zypper --non-interactive --quiet install --no-recommends "$@" >/dev/null ;;
    pacman)   pacman -S --noconfirm --needed "$@" >/dev/null 2>&1 || pacman -Sy --noconfirm --needed "$@" >/dev/null ;;
    apk)      apk add --no-cache --quiet "$@" >/dev/null ;;
    *)        return 1 ;;
  esac
}

has_ca_bundle() {
  local f
  for f in /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt \
           /etc/ssl/ca-bundle.pem /etc/ssl/cert.pem /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem; do
    [[ -s "${f}" ]] && return 0
  done
  return 1
}

ensure_prerequisites() {
  local -a missing=()
  have curl || have wget || missing+=("curl")
  has_ca_bundle || missing+=("ca-certificates")
  have sha256sum || have shasum || have openssl || missing+=("coreutils")
  if [[ "${METHOD}" == "tarball" ]]; then
    have tar  || missing+=("tar")
    have gzip || missing+=("gzip")
  fi
  # The deb/rpm pre-install scripts and our tarball path create a system user.
  if ! have useradd && [[ "${OS_FAMILY}" != "alpine" ]]; then
    case "${PKG_MGR}" in
      apt)                missing+=("passwd") ;;
      dnf|microdnf|yum)   missing+=("shadow-utils") ;;
      zypper|pacman)      missing+=("shadow") ;;
    esac
  fi

  if [[ ${#missing[@]} -eq 0 ]]; then
    return
  fi
  [[ -n "${PKG_MGR}" ]] || die "Missing required tools (${missing[*]}) and no supported package manager was found. Install them and re-run."
  info "Installing prerequisites: ${missing[*]}"
  pkg_install "${missing[@]}" || die "Failed to install prerequisites (${missing[*]}) with ${PKG_MGR}. Install them manually and re-run."
  have curl || have wget || die "Neither curl nor wget is available after installing prerequisites."
}

# ----------------------------------------------------------------------------
# Downloads & checksum verification
# ----------------------------------------------------------------------------
download() {
  local url="$1" dest="$2" quiet="${3:-0}"
  if have curl; then
    if [[ "${quiet}" -eq 0 && -t 2 ]]; then
      curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --progress-bar -o "${dest}" "${url}"
    else
      curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 -o "${dest}" "${url}"
    fi
  else
    wget -q -T 30 -O "${dest}" "${url}"
  fi
}

sha256_of() {
  if have sha256sum; then
    sha256sum "$1" | awk '{print $1}'
  elif have shasum; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif have openssl; then
    openssl dgst -sha256 -r "$1" | awk '{print $1}'
  else
    return 1
  fi
}

resolve_version() {
  if [[ "${OTELCOL_VERSION}" != "latest" ]]; then
    return
  fi
  info "Resolving the latest otelcol-contrib release from GitHub"
  local json="${TMP_DIR}/latest.json" tag=""
  if download "${RELEASES_LATEST_API}" "${json}" 1 2>/dev/null; then
    tag="$(sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"v\{0,1\}\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p' "${json}" | head -n1)"
  fi
  if [[ -n "${tag}" ]]; then
    OTELCOL_VERSION="${tag}"
    ok "Latest release is ${OTELCOL_VERSION}"
  else
    OTELCOL_VERSION="${DEFAULT_OTELCOL_VERSION}"
    warn "Could not resolve the latest release (GitHub API unreachable or rate-limited); using pinned ${OTELCOL_VERSION}."
  fi
}

# Prints the expected SHA-256 for a release asset, or nothing if the release
# publishes no checksum. Newer releases ship "<asset>.sha256"; older ones ship
# an aggregated "opentelemetry-collector-releases_otelcol-contrib_checksums.txt".
expected_sha256() {
  local asset="$1" base="${RELEASES_BASE_URL}/v${OTELCOL_VERSION}" sum_file="${TMP_DIR}/checksum.txt" sum=""
  if download "${base}/${asset}.sha256" "${sum_file}" 1 2>/dev/null; then
    sum="$(awk 'NF {print $1; exit}' "${sum_file}")"
  elif download "${base}/opentelemetry-collector-releases_otelcol-contrib_checksums.txt" "${sum_file}" 1 2>/dev/null; then
    sum="$(awk -v a="${asset}" '$2 == a || $2 == "*" a {print $1; exit}' "${sum_file}")"
  fi
  sum="$(printf '%s' "${sum}" | tr 'A-F' 'a-f')"
  if [[ "${sum}" =~ ^[0-9a-f]{64}$ ]]; then
    printf '%s' "${sum}"
  fi
}

# Downloads (or reuses from PULSEGRID_AGENT_CACHE_DIR) and verifies a release
# artifact. Sets ARTIFACT to its local path.
fetch_artifact() {
  local ext="$1"
  local asset="otelcol-contrib_${OTELCOL_VERSION}_linux_${ARCH}.${ext}"
  local url="${RELEASES_BASE_URL}/v${OTELCOL_VERSION}/${asset}"
  local dest="${TMP_DIR}/${asset}" expected actual

  if [[ -n "${CACHE_DIR}" && -s "${CACHE_DIR}/${asset}" ]]; then
    info "Using cached ${asset} from ${CACHE_DIR}"
    cp "${CACHE_DIR}/${asset}" "${dest}"
  else
    info "Downloading ${asset}"
    download "${url}" "${dest}" || die "Failed to download ${url}
    Check that version ${OTELCOL_VERSION} publishes otelcol-contrib for linux/${ARCH}: ${RELEASES_PAGE}
    and that this host can reach github.com (proxies: set HTTPS_PROXY)."
  fi

  expected="$(expected_sha256 "${asset}")"
  if [[ -n "${expected}" ]]; then
    actual="$(sha256_of "${dest}")" || die "No SHA-256 tool (sha256sum/shasum/openssl) available to verify ${asset}."
    if [[ "${actual}" != "${expected}" ]]; then
      rm -f "${dest}"
      die "Checksum mismatch for ${asset} (expected ${expected}, got ${actual}). Aborting; the download may be corrupted or tampered with."
    fi
    ok "SHA-256 verified (${actual:0:16}…)"
  else
    warn "No checksum published for ${asset}; skipping integrity verification."
  fi

  if [[ -n "${CACHE_DIR}" && ! -s "${CACHE_DIR}/${asset}" ]]; then
    if mkdir -p "${CACHE_DIR}" 2>/dev/null && cp "${dest}" "${CACHE_DIR}/.${asset}.$$" 2>/dev/null; then
      mv -f "${CACHE_DIR}/.${asset}.$$" "${CACHE_DIR}/${asset}"
    else
      warn "Could not write ${asset} to cache directory ${CACHE_DIR}."
    fi
  fi
  ARTIFACT="${dest}"
}

# ----------------------------------------------------------------------------
# Users & permissions
# ----------------------------------------------------------------------------
nologin_shell() {
  local s
  for s in /usr/sbin/nologin /sbin/nologin /usr/bin/nologin; do
    [[ -x "${s}" ]] && { printf '%s' "${s}"; return; }
  done
  printf '/bin/false'
}

ensure_service_user() {
  if id -u "${SERVICE_USER}" >/dev/null 2>&1; then
    return
  fi
  local shell
  shell="$(nologin_shell)"
  if have useradd; then
    useradd --system --user-group --no-create-home --home-dir "${DATA_DIR}" --shell "${shell}" "${SERVICE_USER}"
  elif have adduser && have addgroup; then
    addgroup -S "${SERVICE_USER}" 2>/dev/null || true
    adduser -S -D -H -h "${DATA_DIR}" -s "${shell}" -G "${SERVICE_USER}" "${SERVICE_USER}"
  else
    die "Cannot create system user '${SERVICE_USER}': neither useradd nor adduser is available."
  fi
  CREATED_USER=1
  ok "Created system user ${SERVICE_USER}"
}

group_exists() {
  if have getent; then
    getent group "$1" >/dev/null 2>&1
  else
    grep -q "^$1:" /etc/group 2>/dev/null
  fi
}

user_in_group() {
  local groups
  groups="$(id -nG "$1" 2>/dev/null || true)"
  [[ " ${groups} " == *" $2 "* ]]
}

# The filelog receiver needs read access to /var/log. On Debian/Ubuntu the
# syslog files are group "adm"; elsewhere (e.g. /var/log/messages and
# /var/log/secure on RHEL are 0600 root) we grant CAP_DAC_READ_SEARCH to the
# service (read-only bypass of file permissions, no write/root powers).
grant_log_access() {
  if [[ "${OS_FAMILY}" == "debian" ]] && group_exists adm && ! user_in_group "${SERVICE_USER}" adm; then
    if have usermod; then
      usermod -a -G adm "${SERVICE_USER}"
      ok "Added ${SERVICE_USER} to group 'adm' (read access to /var/log)"
    elif have gpasswd; then
      gpasswd -a "${SERVICE_USER}" adm >/dev/null
      ok "Added ${SERVICE_USER} to group 'adm' (read access to /var/log)"
    fi
  fi

  if has_systemd; then
    mkdir -p "${SYSTEMD_DROPIN_DIR}"
    cat >"${SYSTEMD_DROPIN}" <<'EOF'
# Managed by the PulseGrid agent installer.
# Lets the collector (running as the unprivileged otelcol-contrib user) read
# root-only log files such as /var/log/messages and /var/log/secure for the
# filelog receiver. CAP_DAC_READ_SEARCH only bypasses read/search permission
# checks. Delete this file and run `systemctl daemon-reload` to opt out.
[Service]
AmbientCapabilities=CAP_DAC_READ_SEARCH
EOF
    chmod 0644 "${SYSTEMD_DROPIN}"
  fi
}

# ----------------------------------------------------------------------------
# Init system helpers
# ----------------------------------------------------------------------------
has_systemd()     { have systemctl || [[ -d /run/systemd/system ]]; }
systemd_running() { [[ -d /run/systemd/system ]] && have systemctl; }
has_openrc()      { have openrc-run || have rc-service; }
openrc_running()  { have rc-service && have rc-update && [[ -e /run/openrc/softlevel ]]; }

write_env_file() {
  local desired="OTELCOL_OPTIONS=\"--config=${CONFIG_FILE}\""
  if [[ -f "${ENV_FILE}" ]] && grep -qxF "${desired}" "${ENV_FILE}"; then
    return
  fi
  if [[ -f "${ENV_FILE}" ]]; then
    cp -p "${ENV_FILE}" "${ENV_FILE}.bak.${TIMESTAMP}"
    warn "Replaced ${ENV_FILE} (previous version saved as ${ENV_FILE}.bak.${TIMESTAMP})"
  fi
  cat >"${ENV_FILE}" <<EOF
# Systemd environment file for the otelcol-contrib service (managed by the PulseGrid agent installer).
# Run \`otelcol-contrib --help\` to see all available options.
${desired}
EOF
  chmod 0644 "${ENV_FILE}"
}

write_systemd_unit() {
  cat >"${SYSTEMD_UNIT}" <<EOF
# Managed by the PulseGrid agent installer (tarball install).
[Unit]
Description=OpenTelemetry Collector Contrib (PulseGrid agent)
Documentation=https://opentelemetry.io/docs/collector/
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
EnvironmentFile=-${ENV_FILE}
ExecStart=${TARBALL_BIN} \$OTELCOL_OPTIONS
ExecReload=/bin/kill -HUP \$MAINPID
KillMode=mixed
Restart=on-failure
RestartSec=5s
NoNewPrivileges=true
LockPersonality=true
RestrictRealtime=true
RestrictSUIDSGID=true
ProtectControlGroups=true
ProtectKernelModules=true
ProtectKernelTunables=true
ProtectHostname=true

[Install]
WantedBy=multi-user.target
EOF
  chmod 0644 "${SYSTEMD_UNIT}"
  ok "Wrote systemd unit ${SYSTEMD_UNIT}"
}

write_openrc_service() {
  mkdir -p "$(dirname "${OPENRC_SCRIPT}")" "$(dirname "${OPENRC_CONF}")" "${OPENRC_LOG_DIR}"
  chown "${SERVICE_USER}:${SERVICE_USER}" "${OPENRC_LOG_DIR}"
  chmod 0750 "${OPENRC_LOG_DIR}"
  cat >"${OPENRC_CONF}" <<EOF
# Options for the otelcol-contrib OpenRC service (managed by the PulseGrid agent installer).
OTELCOL_OPTIONS="--config=${CONFIG_FILE}"
EOF
  chmod 0644 "${OPENRC_CONF}"
  cat >"${OPENRC_SCRIPT}" <<EOF
#!/sbin/openrc-run
# Managed by the PulseGrid agent installer (tarball install).
name="otelcol-contrib"
description="OpenTelemetry Collector Contrib (PulseGrid agent)"
command="${TARBALL_BIN}"
command_args="\${OTELCOL_OPTIONS:---config=${CONFIG_FILE}}"
command_user="${SERVICE_USER}:${SERVICE_USER}"
supervisor="supervise-daemon"
respawn_delay=5
respawn_max=0
# Read-only access to root-owned log files for the filelog receiver.
capabilities="^cap_dac_read_search"
output_log="${OPENRC_LOG_DIR}/otelcol-contrib.log"
error_log="${OPENRC_LOG_DIR}/otelcol-contrib.log"

depend() {
	need net
	use dns logger
	after firewall
}

start_pre() {
	checkpath -d -m 0750 -o ${SERVICE_USER}:${SERVICE_USER} ${DATA_DIR} ${STORAGE_DIR} ${OPENRC_LOG_DIR}
}
EOF
  chmod 0755 "${OPENRC_SCRIPT}"
  ok "Wrote OpenRC service ${OPENRC_SCRIPT}"
}

# ----------------------------------------------------------------------------
# Collector installation
# ----------------------------------------------------------------------------
version_gt() {
  [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" == "$1" ]]
}

install_deb() {
  local status
  status="$(dpkg-query -W -f='${Status} ${Version}' "${SERVICE}" 2>/dev/null || true)"
  if [[ "${status}" == "install ok installed ${OTELCOL_VERSION}" ]]; then
    ok "otelcol-contrib ${OTELCOL_VERSION} is already installed (deb)"
    return
  fi
  fetch_artifact deb
  info "Installing ${ARTIFACT##*/} with dpkg"
  DEBIAN_FRONTEND=noninteractive dpkg -i --force-confdef --force-confold "${ARTIFACT}" >/dev/null \
    || die "dpkg failed to install ${ARTIFACT##*/}. See the output above; fix the dpkg state (e.g. 'dpkg --configure -a') and re-run."
  ok "Installed otelcol-contrib ${OTELCOL_VERSION} (deb)"
}

install_rpm() {
  local current=""
  if rpm -q "${SERVICE}" >/dev/null 2>&1; then
    current="$(rpm -q --qf '%{VERSION}' "${SERVICE}")"
  fi
  if [[ "${current}" == "${OTELCOL_VERSION}" ]]; then
    ok "otelcol-contrib ${OTELCOL_VERSION} is already installed (rpm)"
    return
  fi
  fetch_artifact rpm
  info "Installing ${ARTIFACT##*/}"

  local installed=0
  if [[ -n "${current}" ]] && version_gt "${current}" "${OTELCOL_VERSION}"; then
    info "Downgrading otelcol-contrib ${current} -> ${OTELCOL_VERSION}"
  else
    case "${PKG_MGR}" in
      dnf)      dnf install -y -q --nogpgcheck "${ARTIFACT}" >/dev/null && installed=1 ;;
      yum)      yum install -y -q --nogpgcheck "${ARTIFACT}" >/dev/null && installed=1 ;;
      zypper)   zypper --non-interactive --quiet --no-gpg-checks install --allow-unsigned-rpm "${ARTIFACT}" >/dev/null && installed=1 ;;
    esac
    if [[ "${installed}" -eq 0 && -n "${PKG_MGR}" && "${PKG_MGR}" =~ ^(dnf|yum|zypper)$ ]]; then
      warn "${PKG_MGR} could not install the package; falling back to rpm -Uvh."
    fi
  fi
  if [[ "${installed}" -eq 0 ]]; then
    rpm -Uvh --quiet --replacepkgs --oldpackage "${ARTIFACT}" \
      || die "rpm failed to install ${ARTIFACT##*/}. See the output above."
  fi
  ok "Installed otelcol-contrib ${OTELCOL_VERSION} (rpm)"
}

install_tarball() {
  local current=""
  if [[ -x "${TARBALL_BIN}" ]]; then
    current="$("${TARBALL_BIN}" --version 2>/dev/null | awk '{print $NF}' | sed 's/^v//')" || current=""
  fi
  if [[ "${current}" == "${OTELCOL_VERSION}" ]]; then
    ok "otelcol-contrib ${OTELCOL_VERSION} is already installed (${TARBALL_BIN})"
  else
    fetch_artifact tar.gz
    info "Extracting ${ARTIFACT##*/}"
    local extract_dir="${TMP_DIR}/extract"
    mkdir -p "${extract_dir}"
    tar -xzf "${ARTIFACT}" -C "${extract_dir}"
    [[ -f "${extract_dir}/otelcol-contrib" ]] || die "The tarball does not contain an 'otelcol-contrib' binary."
    mkdir -p "$(dirname "${TARBALL_BIN}")"
    cp "${extract_dir}/otelcol-contrib" "${TARBALL_BIN}.new"
    chmod 0755 "${TARBALL_BIN}.new"
    mv -f "${TARBALL_BIN}.new" "${TARBALL_BIN}"
    ok "Installed ${TARBALL_BIN} (${OTELCOL_VERSION})"
  fi

  ensure_service_user
  mkdir -p "${CONFIG_DIR}"
  write_env_file

  if has_systemd; then
    write_systemd_unit
  elif [[ "${OS_FAMILY}" == "alpine" ]] || has_openrc; then
    write_openrc_service
    has_openrc || warn "OpenRC is not installed; install it ('apk add openrc') to manage otelcol-contrib as a service."
  else
    warn "No supported init system (systemd/OpenRC) found; otelcol-contrib will not run as a service.
    Run it manually: ${TARBALL_BIN} --config=${CONFIG_FILE}"
  fi
}

install_collector() {
  case "${METHOD}" in
    deb)     install_deb ;;
    rpm)     install_rpm ;;
    tarball) install_tarball ;;
  esac
  # deb/rpm pre-install scripts create the user; make sure it exists regardless.
  ensure_service_user

  if [[ "${METHOD}" == "tarball" ]]; then
    OTELCOL_BIN="${TARBALL_BIN}"
  else
    OTELCOL_BIN="${PACKAGE_BIN}"
    write_env_file
  fi
  [[ -x "${OTELCOL_BIN}" ]] || die "otelcol-contrib binary not found at ${OTELCOL_BIN} after installation."

  local reported
  reported="$("${OTELCOL_BIN}" --version 2>/dev/null)" || die "${OTELCOL_BIN} failed to run on this host. Check the architecture and libc compatibility."
  ok "${reported}"

  mkdir -p "${STORAGE_DIR}"
  chown "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}" "${STORAGE_DIR}"
  chmod 0750 "${DATA_DIR}" "${STORAGE_DIR}"
}

# ----------------------------------------------------------------------------
# Configuration
# ----------------------------------------------------------------------------
render_config() {
  local headers=""
  if [[ -n "${API_KEY}" ]]; then
    headers=$'\n'"    headers:"$'\n'"      Authorization: \"Bearer ${API_KEY}\""
  fi
  cat <<EOF
# =============================================================================
# PulseGrid agent configuration for OpenTelemetry Collector Contrib.
# Generated by the PulseGrid agent installer v${INSTALLER_VERSION} on $(date -u +%Y-%m-%dT%H:%M:%SZ).
# Re-running the installer regenerates this file (the previous one is backed up
# as config.yaml.bak.<timestamp>).
# =============================================================================

extensions:
  health_check:
    endpoint: ${HEALTH_ENDPOINT}
  file_storage:
    directory: ${STORAGE_DIR}
    timeout: 2s

receivers:
  hostmetrics:
    collection_interval: 30s
    scrapers:
      cpu:
        metrics:
          system.cpu.utilization:
            enabled: true
      memory:
        metrics:
          system.memory.utilization:
            enabled: true
      disk: {}
      filesystem:
        exclude_fs_types:
          match_type: strict
          fs_types: [autofs, binfmt_misc, bpf, cgroup, cgroup2, configfs, debugfs, devpts, devtmpfs, fusectl, hugetlbfs, mqueue, nsfs, overlay, proc, procfs, pstore, rpc_pipefs, securityfs, selinuxfs, squashfs, sysfs, tracefs, tmpfs]
        exclude_mount_points:
          match_type: regexp
          mount_points: ["^/(dev|proc|sys|run|snap)(/.*)?$", "^/var/lib/(docker|containerd|kubelet)/.*"]
        metrics:
          system.filesystem.utilization:
            enabled: true
      load: {}
      network: {}
      paging: {}
      processes: {}

  filelog:
    include:
      - /var/log/syslog
      - /var/log/messages
      - /var/log/secure
      - /var/log/*.log
    exclude:
      - /var/log/otelcol-contrib*.log
    start_at: end
    include_file_path: true
    include_file_name: false
    storage: file_storage

  otlp:
    protocols:
      grpc:
        endpoint: ${OTLP_GRPC_ENDPOINT}
      http:
        endpoint: ${OTLP_HTTP_ENDPOINT}

processors:
  memory_limiter:
    check_interval: 1s
    limit_mib: 512
    spike_limit_mib: 128
  resourcedetection:
    detectors: [env, system, ec2, gcp, azure]
    timeout: 2s
    override: false
    system:
      hostname_sources: [os]
  resource:
    attributes:
      # "insert" keeps service.name sent by local applications via OTLP.
      - key: service.name
        value: "${SERVICE_NAME}"
        action: insert
  batch:
    send_batch_size: 1024
    send_batch_max_size: 2048
    timeout: 5s

exporters:
  otlphttp/pulsegrid:
    endpoint: "${ENDPOINT}"
    encoding: json
    compression: none
    timeout: 15s${headers}
    sending_queue:
      enabled: true
      num_consumers: 4
      queue_size: 1000
      storage: file_storage
    retry_on_failure:
      enabled: true
      initial_interval: 5s
      max_interval: 30s
      max_elapsed_time: 300s

service:
  extensions: [health_check, file_storage]
  pipelines:
    metrics:
      receivers: [hostmetrics, otlp]
      processors: [memory_limiter, resourcedetection, resource, batch]
      exporters: [otlphttp/pulsegrid]
    logs:
      receivers: [filelog, otlp]
      processors: [memory_limiter, resourcedetection, resource, batch]
      exporters: [otlphttp/pulsegrid]
    traces:
      receivers: [otlp]
      processors: [memory_limiter, resourcedetection, resource, batch]
      exporters: [otlphttp/pulsegrid]
EOF
}

validate_config_file() {
  local file="$1" output
  if ! "${OTELCOL_BIN}" validate --help >/dev/null 2>&1; then
    warn "This otelcol-contrib build has no 'validate' command; skipping configuration validation."
    return 0
  fi
  if output="$("${OTELCOL_BIN}" validate --config="${file}" 2>&1)"; then
    ok "Configuration validated with otelcol-contrib validate"
    return 0
  fi
  printf '%s\n' "${output}" >&2
  return 1
}

write_config() {
  mkdir -p "${CONFIG_DIR}"
  chmod 0755 "${CONFIG_DIR}"
  local staged="${CONFIG_DIR}/.config.yaml.new.$$"
  render_config >"${staged}"
  chown "root:${SERVICE_USER}" "${staged}"
  chmod 0640 "${staged}"

  if ! validate_config_file "${staged}"; then
    rm -f "${staged}"
    die "The generated configuration failed validation with otelcol-contrib ${OTELCOL_VERSION}; ${CONFIG_FILE} was left unchanged.
    Try the installer's default version (--version ${DEFAULT_OTELCOL_VERSION}) or report this issue."
  fi

  if [[ -f "${CONFIG_FILE}" ]] && [[ "$(grep -v '^# Generated by' "${staged}")" == "$(grep -v '^# Generated by' "${CONFIG_FILE}")" ]]; then
    rm -f "${staged}"
    chown "root:${SERVICE_USER}" "${CONFIG_FILE}"
    chmod 0640 "${CONFIG_FILE}"
    ok "Configuration unchanged: ${CONFIG_FILE}"
    return
  fi
  if [[ -f "${CONFIG_FILE}" ]]; then
    CONFIG_BACKUP="${CONFIG_FILE}.bak.${TIMESTAMP}"
    cp -p "${CONFIG_FILE}" "${CONFIG_BACKUP}"
    info "Backed up existing configuration to ${CONFIG_BACKUP}"
  fi
  mv -f "${staged}" "${CONFIG_FILE}"
  ok "Wrote ${CONFIG_FILE} (mode 0640, owner root:${SERVICE_USER})"
}

write_state() {
  local created="${CREATED_USER}"
  if [[ -f "${STATE_FILE}" ]] && grep -qx 'CREATED_USER=1' "${STATE_FILE}"; then
    created=1
  fi
  cat >"${STATE_FILE}" <<EOF
# PulseGrid agent installer state (used by --uninstall). Do not edit.
METHOD=${METHOD}
VERSION=${OTELCOL_VERSION}
CREATED_USER=${created}
INSTALLED_AT=${TIMESTAMP}
EOF
  chmod 0644 "${STATE_FILE}"
}

# ----------------------------------------------------------------------------
# Service management
# ----------------------------------------------------------------------------
manage_service() {
  if [[ "${NO_START}" -eq 1 ]]; then
    if systemd_running; then
      systemctl daemon-reload
      systemctl stop "${SERVICE}" >/dev/null 2>&1 || true
      systemctl disable "${SERVICE}" >/dev/null 2>&1 || true
    elif have systemctl; then
      # Offline (e.g. image build): undo the package's "systemctl enable".
      systemctl disable "${SERVICE}" >/dev/null 2>&1 || true
    elif openrc_running; then
      rc-service "${SERVICE}" stop >/dev/null 2>&1 || true
    fi
    SERVICE_STATE="not started (--no-start)"
    info "--no-start given: service left stopped and disabled."
    return
  fi

  if systemd_running; then
    info "Enabling and starting ${SERVICE} (systemd)"
    systemctl daemon-reload
    systemctl enable "${SERVICE}" >/dev/null 2>&1
    systemctl restart "${SERVICE}"
    sleep 3
    if systemctl is-active --quiet "${SERVICE}"; then
      SERVICE_STATE="running (systemd, enabled at boot)"
      ok "${SERVICE} is running"
    else
      journalctl -u "${SERVICE}" -n 30 --no-pager >&2 || true
      die "${SERVICE} failed to start. Inspect: systemctl status ${SERVICE}; journalctl -u ${SERVICE} -e"
    fi
  elif openrc_running && [[ -x "${OPENRC_SCRIPT}" ]]; then
    info "Enabling and starting ${SERVICE} (OpenRC)"
    rc-update add "${SERVICE}" default >/dev/null
    rc-service "${SERVICE}" restart >/dev/null
    sleep 3
    if rc-service "${SERVICE}" status >/dev/null 2>&1; then
      SERVICE_STATE="running (OpenRC, enabled at boot)"
      ok "${SERVICE} is running"
    else
      tail -n 30 "${OPENRC_LOG_DIR}/otelcol-contrib.log" >&2 2>/dev/null || true
      die "${SERVICE} failed to start. Inspect: rc-service ${SERVICE} status; ${OPENRC_LOG_DIR}/otelcol-contrib.log"
    fi
  else
    SERVICE_STATE="not started (no running init system detected)"
    warn "No running systemd/OpenRC detected (container or chroot?); the service was not started.
    Run in the foreground with: ${OTELCOL_BIN} --config=${CONFIG_FILE}"
  fi
}

print_summary() {
  local key_display="(none)"
  [[ -n "${API_KEY}" ]] && key_display="$(mask_key "${API_KEY}")"
  printf '\n%sPulseGrid agent installed successfully%s\n\n' "${C_GREEN}${C_BOLD}" "${C_RESET}"
  printf '  %-14s %s\n' "Collector:"    "otelcol-contrib ${OTELCOL_VERSION} (${METHOD}, ${OTELCOL_BIN})"
  printf '  %-14s %s\n' "Endpoint:"     "${ENDPOINT} (OTLP/HTTP JSON)"
  printf '  %-14s %s\n' "API key:"      "${key_display}"
  printf '  %-14s %s\n' "Service name:" "${SERVICE_NAME}"
  printf '  %-14s %s\n' "Config:"       "${CONFIG_FILE}${CONFIG_BACKUP:+ (previous: ${CONFIG_BACKUP})}"
  printf '  %-14s %s\n' "Local OTLP:"   "grpc ${OTLP_GRPC_ENDPOINT}, http http://${OTLP_HTTP_ENDPOINT}"
  printf '  %-14s %s\n' "Service:"      "${SERVICE_STATE}"
  printf '\n'
  if [[ -x "${OPENRC_SCRIPT}" ]] && ! has_systemd; then
    printf '  Status:  rc-service %s status\n' "${SERVICE}"
    printf '  Logs:    tail -f %s/otelcol-contrib.log\n' "${OPENRC_LOG_DIR}"
    if [[ "${NO_START}" -eq 1 ]]; then
      printf '  Start:   rc-update add %s default && rc-service %s start\n' "${SERVICE}" "${SERVICE}"
    fi
  else
    printf '  Status:  systemctl status %s\n' "${SERVICE}"
    printf '  Logs:    journalctl -u %s -f\n' "${SERVICE}"
    if [[ "${NO_START}" -eq 1 ]]; then
      printf '  Start:   systemctl enable --now %s\n' "${SERVICE}"
    fi
  fi
  printf '  Health:  curl -s http://%s/\n' "${HEALTH_ENDPOINT}"
  printf '  Remove:  curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh | sudo bash -s -- --uninstall\n'
  printf '\nOpen %s%s/console/infra%s to see this host.\n' "${C_BOLD}" "${ENDPOINT}" "${C_RESET}"
}

# ----------------------------------------------------------------------------
# Uninstall
# ----------------------------------------------------------------------------
state_value() {
  [[ -f "${STATE_FILE}" ]] || return 0
  sed -n "s/^$1=//p" "${STATE_FILE}" | head -n1
}

deb_installed() {
  have dpkg-query || return 1
  [[ "$(dpkg-query -W -f='${Status}' "${SERVICE}" 2>/dev/null || true)" == "install ok installed" ]]
}

uninstall() {
  local method created removed=()
  method="$(state_value METHOD)"
  created="$(state_value CREATED_USER)"
  if [[ -z "${method}" ]]; then
    if deb_installed; then
      method="deb"
    elif have rpm && rpm -q "${SERVICE}" >/dev/null 2>&1; then
      method="rpm"
    elif [[ -e "${TARBALL_BIN}" || -e "${SYSTEMD_UNIT}" || -e "${OPENRC_SCRIPT}" ]]; then
      method="tarball"
    fi
  fi
  if [[ -z "${method}" ]]; then
    ok "otelcol-contrib is not installed; nothing to uninstall."
    return
  fi
  info "Uninstalling the PulseGrid agent (${method} install)"

  if [[ -f "${CONFIG_FILE}" ]]; then
    cp -p "${CONFIG_FILE}" "${CONFIG_FILE}.bak.${TIMESTAMP}"
    ok "Backed up configuration to ${CONFIG_FILE}.bak.${TIMESTAMP}"
  fi

  if systemd_running; then
    if [[ "$(systemctl list-unit-files "${SERVICE}.service" 2>/dev/null || true)" == *"${SERVICE}.service"* ]]; then
      systemctl disable --now "${SERVICE}" >/dev/null 2>&1 || true
      removed+=("systemd service ${SERVICE} (stopped and disabled)")
    fi
  elif have systemctl; then
    systemctl disable "${SERVICE}" >/dev/null 2>&1 || true
  fi
  if have rc-service && [[ -x "${OPENRC_SCRIPT}" ]]; then
    rc-service "${SERVICE}" stop >/dev/null 2>&1 || true
    rc-update del "${SERVICE}" default >/dev/null 2>&1 || true
    removed+=("OpenRC service ${SERVICE} (stopped and removed from runlevel)")
  fi

  if [[ -d "${STORAGE_DIR}" ]]; then
    rm -rf "${STORAGE_DIR}"
    removed+=("${STORAGE_DIR} (log offsets and export queue)")
  fi

  case "${method}" in
    deb)
      if deb_installed; then
        DEBIAN_FRONTEND=noninteractive dpkg -r "${SERVICE}" >/dev/null
        removed+=("package ${SERVICE} (deb; conffiles kept)")
      fi ;;
    rpm)
      if rpm -q "${SERVICE}" >/dev/null 2>&1; then
        case "${PKG_MGR}" in
          dnf)    dnf remove -y -q "${SERVICE}" >/dev/null ;;
          yum)    yum remove -y -q "${SERVICE}" >/dev/null ;;
          zypper) zypper --non-interactive --quiet remove "${SERVICE}" >/dev/null ;;
          *)      rpm -e "${SERVICE}" ;;
        esac
        removed+=("package ${SERVICE} (rpm)")
      fi ;;
    tarball)
      local f
      for f in "${TARBALL_BIN}" "${SYSTEMD_UNIT}" "${OPENRC_SCRIPT}" "${OPENRC_CONF}"; do
        if [[ -e "${f}" ]]; then
          rm -f "${f}"
          removed+=("${f}")
        fi
      done
      if [[ "${created}" == "1" ]] && id -u "${SERVICE_USER}" >/dev/null 2>&1; then
        if have userdel; then
          userdel "${SERVICE_USER}" >/dev/null 2>&1 || true
        elif have deluser; then
          deluser "${SERVICE_USER}" >/dev/null 2>&1 || true
        fi
        if group_exists "${SERVICE_USER}"; then
          if have groupdel; then groupdel "${SERVICE_USER}" >/dev/null 2>&1 || true
          elif have delgroup; then delgroup "${SERVICE_USER}" >/dev/null 2>&1 || true
          fi
        fi
        removed+=("system user ${SERVICE_USER}")
      fi ;;
  esac

  if [[ -d "${SYSTEMD_DROPIN_DIR}" ]]; then
    rm -rf "${SYSTEMD_DROPIN_DIR}"
    removed+=("${SYSTEMD_DROPIN_DIR}")
  fi
  if systemd_running; then
    systemctl daemon-reload || true
  fi
  rm -f "${STATE_FILE}"

  printf '\n%sPulseGrid agent uninstalled%s\n' "${C_GREEN}${C_BOLD}" "${C_RESET}"
  if [[ ${#removed[@]} -gt 0 ]]; then
    printf '  Removed:\n'
    printf '    - %s\n' "${removed[@]}"
  fi
  if [[ -d "${CONFIG_DIR}" ]]; then
    printf '  Kept:\n    - %s (configuration and backups; delete manually if no longer needed)\n' "${CONFIG_DIR}"
  fi
}

# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------
main() {
  parse_args "$@"
  [[ "${UNINSTALL}" -eq 1 ]] || validate_args
  require_root
  acquire_lock
  TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pulsegrid-agent.XXXXXX")"

  if [[ "${UNINSTALL}" -eq 1 ]]; then
    detect_platform
    uninstall
    return
  fi

  info "PulseGrid agent installer v${INSTALLER_VERSION}"
  detect_platform
  ensure_prerequisites
  resolve_version
  info "Target: otelcol-contrib ${OTELCOL_VERSION} -> ${ENDPOINT}${API_KEY:+ (API key $(mask_key "${API_KEY}"))}, service.name=${SERVICE_NAME}"
  install_collector
  grant_log_access
  write_config
  write_state
  manage_service
  print_summary
}

main "$@"
