# Vendored OpenTelemetry protocol definitions

Source: https://github.com/open-telemetry/opentelemetry-proto — tag `v1.12.0`
License: Apache License 2.0 (see [LICENSE](./LICENSE); each `.proto` keeps its original header).

These files are loaded at startup by `src/collector/otlpProtobuf.ts` (via `protobufjs`) to decode
OTLP/HTTP `application/x-protobuf` requests on `/v1/traces`, `/v1/logs` and `/v1/metrics`.
They are resolved relative to the compiled module (`dist/collector/../../proto`), so the directory must
ship next to `dist/` (the control-plane Docker image copies it). Override the location with
`PULSEGRID_OTLP_PROTO_DIR` if needed.

Included:

- `opentelemetry/proto/common/v1/common.proto`
- `opentelemetry/proto/resource/v1/resource.proto`
- `opentelemetry/proto/trace/v1/trace.proto`
- `opentelemetry/proto/logs/v1/logs.proto`
- `opentelemetry/proto/metrics/v1/metrics.proto`
- `opentelemetry/proto/collector/{trace,logs,metrics}/v1/*_service.proto`

To upgrade, replace the files with the same paths from a newer opentelemetry-proto release tag.
