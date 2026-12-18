# PulseGrid Linux Agent

One-command Linux installer for the **OpenTelemetry Collector Contrib** (`otelcol-contrib`) preconfigured to ship host metrics, system logs, and local application OTLP telemetry to a PulseGrid server.

## Quick Start

Install and start the agent on any supported Linux host:

```bash
curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \
  | sudo bash -s -- \
    --endpoint https://pulsegrid.example.com \
    --api-key pgk_your_ingest_key
```

Once installed, open `https://pulsegrid.example.com/console/infra` to view host metrics and logs.

### Uninstall

```bash
curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \
  | sudo bash -s -- --uninstall
```

Configuration backups are preserved in `/etc/otelcol-contrib/config.yaml.bak.<timestamp>`.

---

## Installer Options

| Flag | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `--endpoint <url>` | `PULSEGRID_ENDPOINT` | *(required)* | PulseGrid base URL (`http://` or `https://`), without `/v1/<signal>`. |
| `--api-key <key>` | `PULSEGRID_API_KEY` | *(none)* | PulseGrid ingest API key (`pgk_...`), sent as `Authorization: Bearer <key>`. |
| `--service-name <name>` | `PULSEGRID_SERVICE_NAME` | Hostname (`uname -n`) | Value for the `service.name` resource attribute on host telemetry. |
| `--version <ver>` | `PULSEGRID_AGENT_VERSION` | `0.166.0` | `otelcol-contrib` version to install (e.g., `0.166.0` or `latest`). |
| `--no-start` | — | *(off)* | Install, configure, and validate only; leave the service stopped and disabled (ideal for container images and golden AMIs). |
| `--uninstall` | — | *(off)* | Stop and remove the collector package/binary and service units while keeping a timestamped backup of `/etc/otelcol-contrib/config.yaml`. |
| `-h`, `--help` | — | — | Print usage information and exit. |

Additional environment variables:
- `PULSEGRID_AGENT_CACHE_DIR`: Directory containing pre-downloaded release artifacts (SHA-256 checksums are still verified).
- `NO_COLOR`: Disable ANSI color output.

---

## What Gets Installed & Configured

- **Collector**: Official `otelcol-contrib` release verified against published SHA-256 checksums.
  - `.deb` on Debian/Ubuntu (`/usr/bin/otelcol-contrib`)
  - `.rpm` on RHEL/Rocky/Alma/Fedora/Amazon Linux/openSUSE (`/usr/bin/otelcol-contrib`)
  - `.tar.gz` on Alpine, Arch, and other distributions (`/usr/local/bin/otelcol-contrib`)
- **Configuration**: `/etc/otelcol-contrib/config.yaml` (mode `0640`, owner `root:otelcol-contrib`), validated with `otelcol-contrib validate` before activation.
  - **Host Metrics (`hostmetrics`)**: CPU, memory, disk, filesystem, load, network, paging, and processes (30s interval).
  - **System Logs (`filelog`)**: `/var/log/syslog`, `/var/log/messages`, `/var/log/secure`, and `/var/log/*.log` with persistent file offsets in `/var/lib/otelcol-contrib/file_storage`.
  - **Local OTLP Proxy (`otlp`)**: Listens on `127.0.0.1:4317` (gRPC) and `127.0.0.1:4318` (HTTP) so local apps can forward traces, metrics, and logs through the host agent.
  - **Health Check (`health_check`)**: Available at `http://127.0.0.1:13133/`.
  - **Exporter (`otlphttp/pulsegrid`)**: OTLP/HTTP JSON with persistent `file_storage` sending queue and exponential retry.
- **Service Management**:
  - `systemd` unit + drop-in (`/etc/systemd/system/otelcol-contrib.service.d/10-pulsegrid.conf`) granting `CAP_DAC_READ_SEARCH` for read-only access to root-owned logs.
  - `OpenRC` init script (`/etc/init.d/otelcol-contrib`) on Alpine Linux.
- **Idempotent Re-runs**: Re-running `install.sh` upgrades/downgrades if the version changed and only creates a config backup when `/etc/otelcol-contrib/config.yaml` actually changes.

---

## Supported Distributions & Architectures

**Architectures:** `x86_64` (`amd64`), `aarch64` (`arm64`)

| Distribution Family | Package Method | Init System |
| :--- | :--- | :--- |
| Ubuntu (20.04, 22.04, 24.04), Debian (11, 12) | `.deb` (`dpkg`) | `systemd` |
| RHEL, Rocky Linux 9, AlmaLinux 9, CentOS Stream | `.rpm` (`dnf`/`yum`/`rpm`) | `systemd` |
| Fedora (40, 41+) | `.rpm` (`dnf`) | `systemd` |
| Amazon Linux 2023 | `.rpm` (`dnf`) | `systemd` |
| openSUSE Leap / SLES | `.rpm` (`zypper`) | `systemd` |
| Alpine Linux (3.20+) | `.tar.gz` | `OpenRC` |
| Arch Linux / other Linux | `.tar.gz` | `systemd` or manual |

---

## Multi-Distro Verification (`test-distros.sh`)

`deploy/agent/test-distros.sh` runs `install.sh` inside throwaway Docker containers (`docker run --rm`) and verifies 8 assertions per distribution:

1. `install` — `install.sh --no-start` exits `0`.
2. `binary` — `otelcol-contrib --version` runs cleanly.
3. `config` — `/etc/otelcol-contrib/config.yaml` exists, has mode `0640`, and contains the configured endpoint.
4. `validate` — `otelcol-contrib validate --config=/etc/otelcol-contrib/config.yaml` passes.
5. `smoke` — Collector starts with the generated config and logs `Everything is ready`.
6. `rerun` — Re-running `install.sh` is idempotent (no redundant config backup created).
7. `uninstall` — `install.sh --uninstall` removes the binary and retains a timestamped config backup.
8. `nokeyleak` — The raw API key never appears in installer stdout/stderr.

### Running the Test Harness

```bash
# Run across all default distros
./deploy/agent/test-distros.sh

# Run a specific subset of distros
./deploy/agent/test-distros.sh ubuntu:24.04 debian:12 rockylinux:9 fedora:41 amazonlinux:2023 alpine:3.20

# Run in parallel and keep container logs
./deploy/agent/test-distros.sh --parallel --keep-logs

# Test a specific otelcol-contrib version
./deploy/agent/test-distros.sh --version 0.166.0 ubuntu:24.04 alpine:3.20

# Remove the shared download cache volume
./deploy/agent/test-distros.sh --clean-cache
```
