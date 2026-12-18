import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Layers,
  Lock,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { C, Callout, DocLink, DocTable, H2, P, Strong } from '../components';
import type { DocPageDef } from '../types';

type StorageMode = 'mvp' | 'scale';

const ComponentRow: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  detail: string;
  badge?: string;
}> = ({ icon: Icon, title, detail, badge }) => (
  <div className="flex items-start gap-2.5 rounded-lg border border-pg-border bg-pg-bg px-3 py-2">
    <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pg-accent" />
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12.5px] font-medium text-pg-text">{title}</span>
        {badge && (
          <span className="rounded border border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] px-1.5 py-px font-mono text-[10px] text-pg-accent">
            {badge}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-[11.5px] leading-4 text-pg-muted">{detail}</div>
    </div>
  </div>
);

const FlowArrow: React.FC<{
  label: string;
  sublabel: string;
  className?: string;
}> = ({ label, sublabel, className = '' }) => (
  <div className={`flex flex-col items-center justify-center gap-1 px-1 py-2 text-center ${className}`}>
    <div className="hidden lg:flex items-center w-full justify-center">
      <svg
        viewBox="0 0 64 16"
        className="h-4 w-16 text-pg-accent"
        fill="none"
        aria-hidden="true"
      >
        <line x1="0" y1="8" x2="56" y2="8" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
        <path d="M51 3L59 8L51 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
    <ArrowDown className="h-4 w-4 text-pg-accent lg:hidden" aria-hidden="true" />
    <div className="font-mono text-[10px] font-medium leading-tight text-pg-text">{label}</div>
    <div className="font-mono text-[9.5px] leading-tight text-pg-subtle">{sublabel}</div>
  </div>
);

const ArchitectureDiagram: React.FC = () => {
  const [storageMode, setStorageMode] = useState<StorageMode>('scale');

  return (
    <div className="my-5 rounded-xl border border-pg-border bg-pg-surface p-4 sm:p-5">
      {/* Header & storage mode toggle */}
      <div className="mb-4 flex flex-col gap-3 border-b border-pg-border pb-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[13px] font-semibold text-pg-text">End-to-end deployment topology</div>
          <div className="mt-0.5 text-[11.5px] text-pg-muted">
            Switch storage mode to compare single-node self-hosting with the production scalable stack.
          </div>
        </div>
        <div
          role="group"
          aria-label="Storage layer mode"
          className="inline-flex shrink-0 rounded-lg border border-pg-border bg-pg-bg p-0.5"
        >
          <button
            type="button"
            onClick={() => setStorageMode('mvp')}
            aria-pressed={storageMode === 'mvp'}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
              storageMode === 'mvp'
                ? 'bg-pg-accent text-white'
                : 'text-pg-muted hover:text-pg-text'
            }`}
          >
            Single-Node (Today)
          </button>
          <button
            type="button"
            onClick={() => setStorageMode('scale')}
            aria-pressed={storageMode === 'scale'}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
              storageMode === 'scale'
                ? 'bg-pg-accent text-white'
                : 'text-pg-muted hover:text-pg-text'
            }`}
          >
            Production Scale
          </button>
        </div>
      </div>

      {/* 3-column flow grid */}
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_auto_1.08fr_auto_1fr] lg:items-stretch">
        {/* Column 1: Customer Environment / Edge */}
        <section className="flex flex-col rounded-lg border border-pg-border bg-pg-elevated/60 p-3">
          <div className="mb-2.5 flex items-center justify-between border-b border-pg-border pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
              1. Customer Edge
            </span>
            <span className="font-mono text-[10px] text-pg-subtle">Your infra</span>
          </div>
          <div className="space-y-2">
            <ComponentRow
              icon={Layers}
              title="App SDKs"
              detail="Node, Python, Java, Go, .NET, Ruby, PHP, Rust"
              badge="OTel"
            />
            <ComponentRow
              icon={Terminal}
              title="Linux VM Agent"
              detail="otelcol-contrib via install.sh (systemd / OpenRC)"
            />
            <ComponentRow
              icon={Server}
              title="Kubernetes Collector"
              detail="Helm DaemonSet for node & pod logs, metrics, traces"
            />
            <ComponentRow
              icon={Cpu}
              title="Docker Collector"
              detail="Container stats, stdout/stderr logs, health"
            />
            <ComponentRow
              icon={Database}
              title="DB Receivers"
              detail="PostgreSQL & Redis metrics scraped locally"
            />
          </div>
        </section>

        {/* Arrow 1 -> 2 */}
        <FlowArrow
          label="OTLP/HTTP"
          sublabel="protobuf/JSON, gzip · Bearer pgk_"
          className="lg:w-28"
        />

        {/* Column 2: PulseGrid Server */}
        <section className="flex flex-col rounded-lg border border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] p-3">
          <div className="mb-2.5 flex items-center justify-between border-b border-[var(--pg-accent-border)] pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-pg-accent">
              2. PulseGrid Server
            </span>
            <span className="font-mono text-[10px] text-pg-muted">VPS or Cloud</span>
          </div>
          <div className="space-y-2">
            <ComponentRow
              icon={Lock}
              title="Reverse Proxy / TLS"
              detail="Caddy (auto Let's Encrypt) or K8s Ingress :443"
            />
            <ComponentRow
              icon={ShieldCheck}
              title="Backend Control Plane API"
              detail="Express 5 routers, Auth/RBAC, Alert, SLO & correlation engines"
              badge=":4101"
            />
            <ComponentRow
              icon={Globe}
              title="Web UI Console"
              detail="React 19 SPA serving dashboards, traces, logs & docs"
            />
            <ComponentRow
              icon={Cpu}
              title="MCP Server"
              detail="Streamable HTTP endpoint for AI coding & SRE assistants"
              badge=":4102"
            />
          </div>
          <div className="mt-auto pt-2.5">
            <div className="rounded-md border border-pg-border bg-pg-bg/80 px-2.5 py-1.5 font-mono text-[10.5px] text-pg-muted">
              POST /v1/traces · /v1/metrics · /v1/logs
            </div>
          </div>
        </section>

        {/* Arrow 2 -> 3 */}
        <FlowArrow
          label={storageMode === 'mvp' ? 'Local I/O' : 'Internal VPC'}
          sublabel={storageMode === 'mvp' ? 'PVC / disk volume' : 'TLS + private net'}
          className="lg:w-24"
        />

        {/* Column 3: Storage Layer */}
        <section className="flex flex-col rounded-lg border border-pg-border bg-pg-elevated/60 p-3">
          <div className="mb-2.5 flex items-center justify-between border-b border-pg-border pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
              3. Storage Layer
            </span>
            <span className="font-mono text-[10px] text-pg-accent">
              {storageMode === 'mvp' ? 'MVP' : 'Scale'}
            </span>
          </div>

          {storageMode === 'mvp' ? (
            <div className="space-y-2">
              <ComponentRow
                icon={Cpu}
                title="In-Memory Ring Buffers"
                detail="Recent spans, logs, and RED metric rollups for sub-second queries"
                badge="RAM"
              />
              <ComponentRow
                icon={HardDrive}
                title="Local JSON Files (0600)"
                detail="Users, API keys, dashboards, alerts, SLOs & settings persisted on disk/PVC"
                badge="PVC"
              />
              <div className="mt-2 rounded-md border border-pg-border bg-pg-bg px-3 py-2 text-[11.5px] leading-5 text-pg-muted">
                Zero external database dependencies. Ideal for single-team deployments, evaluation, and
                2–4 vCPU VMs.
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <ComponentRow
                icon={Database}
                title="ClickHouse (ZSTD)"
                detail="Columnar storage for high-volume logs, traces & metrics with fast aggregations"
                badge="HOT"
              />
              <ComponentRow
                icon={HardDrive}
                title="S3 / Cloudflare R2"
                detail="Cold object-storage tier for long-term retention & compliance archives"
                badge="COLD"
              />
              <ComponentRow
                icon={ShieldCheck}
                title="PostgreSQL 16"
                detail="Transactional store for users, IAM/RBAC, SSO, alerts, SLOs & dashboards"
                badge="META"
              />
              <ComponentRow
                icon={Cpu}
                title="Redis"
                detail="Shared session state, distributed rate limits & hot query caches"
                badge="CACHE"
              />
            </div>
          )}
        </section>
      </div>

      {/* Subtle legend */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-pg-border pt-2.5 text-[11px] text-pg-subtle">
        <span>All customer telemetry exits outbound over HTTPS (port 443) — no inbound firewall holes on your hosts.</span>
        <span className="inline-flex items-center gap-1 font-mono">
          <ArrowRight className="h-3 w-3 text-pg-accent" />
          One-way push model
        </span>
      </div>
    </div>
  );
};

const ArchitecturePage: React.FC = () => (
  <>
    <P>
      PulseGrid separates telemetry collection, control plane processing, and storage into clear boundaries. Every
      component uses standard OpenTelemetry protocols — there is no proprietary agent to install on your servers,
      and you can start on a single VM before graduating to horizontally scaled storage.
    </P>

    <H2>Where every piece lives</H2>
    <ArchitectureDiagram />

    <P>
      Your apps and hosts push telemetry outward to the PulseGrid server over <C>OTLP/HTTP</C> (protobuf or JSON,
      optionally gzip-compressed) authenticated with a <C>Bearer pgk_...</C> API key. The control plane API runs
      modular Express 5 routers for ingestion, query, Auth/RBAC, alert evaluation, SLO burn-rate calculation, and
      cross-signal correlation. The React 19 web console and the Streamable HTTP MCP server sit alongside it behind
      your reverse proxy.
    </P>

    <H2>Collector placement matrix</H2>
    <P>
      Choose the collector that matches how a workload runs. Most teams combine app SDKs for request traces with one
      host or cluster collector for infrastructure metrics and logs.
    </P>
    <DocTable
      head={['Collector', 'Where it runs', 'What it collects', 'Protocol / Port', 'Install guide']}
      rows={[
        [
          <Strong>OpenTelemetry App SDKs</Strong>,
          'Inside your app process (Node, Python, Java, Go, .NET, Ruby, PHP, Rust)',
          'Distributed traces, RED metrics, structured logs with trace_id',
          <C>OTLP/HTTP :443</C>,
          <DocLink to="nodejs">Language guides</DocLink>,
        ],
        [
          <Strong>Linux VM Agent</Strong>,
          'Directly on each Linux host (systemd or OpenRC)',
          'CPU, memory, disk, network, load, processes, syslog / journald',
          <C>OTLP/HTTP :443</C>,
          <DocLink to="linux-agent">Linux agent</DocLink>,
        ],
        [
          <Strong>Kubernetes Collector</Strong>,
          'DaemonSet per cluster node (plus optional Deployment gateway)',
          'Node & pod metrics, container logs, Kubernetes events, app spans',
          <C>OTLP/HTTP :443</C>,
          <DocLink to="kubernetes-agent">Kubernetes agent</DocLink>,
        ],
        [
          <Strong>Docker Collector</Strong>,
          'Sidecar container on each Docker host with socket mount',
          'Container CPU/RAM/network stats and stdout/stderr logs',
          <C>OTLP/HTTP :443</C>,
          <DocLink to="docker">Docker guide</DocLink>,
        ],
        [
          <Strong>PostgreSQL Receiver</Strong>,
          'Inside your VM or K8s otelcol-contrib collector near Postgres',
          'Connections, cache hit ratio, locks, replication lag, tuple stats',
          <C>TCP :5432 -&gt; OTLP</C>,
          <DocLink to="postgresql">PostgreSQL</DocLink>,
        ],
        [
          <Strong>Redis Receiver</Strong>,
          'Inside your VM or K8s otelcol-contrib collector near Redis',
          'Memory usage, hit/miss ratio, evicted keys, ops/sec, clients',
          <C>TCP :6379 -&gt; OTLP</C>,
          <DocLink to="redis">Redis</DocLink>,
        ],
      ]}
    />

    <H2>Where data is stored</H2>
    <P>
      PulseGrid runs out of the box with zero external databases for fast evaluation and small teams. For sustained
      multi-tenant or high-cardinality production workloads, the storage layer splits telemetry from control-plane
      metadata.
    </P>
    <DocTable
      head={['Data category', 'Single-Node MVP (Today)', 'Production Scalable Stack']}
      rows={[
        [
          <Strong>Logs</Strong>,
          'In-memory ring buffer (capped rolling window)',
          'ClickHouse (ZSTD compression) + S3 / R2 cold archive tier',
        ],
        [
          <Strong>Traces &amp; Spans</Strong>,
          'In-memory ring buffer indexed by traceId &amp; service',
          'ClickHouse (ZSTD compression) + S3 / R2 cold archive tier',
        ],
        [
          <Strong>Metrics</Strong>,
          'In-memory time-series rollups &amp; RED summaries',
          'ClickHouse (ZSTD compression) with downsampling &amp; TTLs',
        ],
        [
          <Strong>Users, Roles &amp; SSO</Strong>,
          <>
            Local JSON files (<C>0600</C> permissions) on PVC / disk
          </>,
          'PostgreSQL 16 with row-level tenant isolation',
        ],
        [
          <Strong>Dashboards, Alerts &amp; SLOs</Strong>,
          <>
            Local JSON files (<C>0600</C> permissions) on PVC / disk
          </>,
          'PostgreSQL 16 with automated backups &amp; point-in-time recovery',
        ],
        [
          <Strong>Sessions &amp; Rate Limits</Strong>,
          'In-process memory maps (single control plane instance)',
          'Redis for horizontally scaled API replicas &amp; ingest quotas',
        ],
      ]}
    />

    <H2>Infrastructure cost breakdown</H2>
    <P>
      Honest infrastructure estimates for running PulseGrid yourself versus operating isolated Dedicated SaaS
      environments. Actual spend varies with ingestion volume, retention window, and backup policy.
    </P>
    <DocTable
      head={['Deployment profile', 'Typical topology', 'Base cost / mo', 'Incremental tenant / GB']}
      rows={[
        [
          <Strong>Self-Hosted VPS</Strong>,
          '1 server (4 vCPU / 8 GB RAM) running Caddy + PulseGrid + MCP',
          <Strong>~$15–40 / mo</Strong>,
          'No per-tenant fee; scale disk as retention grows',
        ],
        [
          <Strong>Budget Cloud Dedicated SaaS</Strong>,
          'Hetzner / managed k3s baseline cluster with ClickHouse + Postgres',
          <Strong>~$50–120 / mo</Strong>,
          '+ ~$15–40 / small tenant',
        ],
        [
          <Strong>AWS EKS Dedicated SaaS</Strong>,
          'us-east-1 EKS control plane, ClickHouse, RDS Postgres, S3, Redis',
          <Strong>~$260–300 / mo</Strong>,
          '+ ~$15–40 / small tenant + ~$0.03–0.08 / GB',
        ],
      ]}
    />

    <Callout tone="tip" title="Dedicated Cloud pricing &amp; unit economics">
      <p>
        Our managed <Strong>Dedicated Cloud</Strong> tier starts at <Strong>$299 / month</Strong> including{' '}
        <Strong>200 GB</Strong> of telemetry ingest, then <Strong>$0.20 / GB</Strong> for additional volume. On a
        consolidated Kubernetes stack with ZSTD-compressed ClickHouse and S3/R2 cold tiering, this delivers an
        expected <Strong>~70–80% gross margin</Strong> while keeping customer data fully isolated.
      </p>
    </Callout>

    <H2>Next steps</H2>
    <DocTable
      head={['Goal', 'Recommended guide']}
      rows={[
        ['Deploy in 5 minutes on a single machine', <DocLink to="quickstart">5-minute quickstart</DocLink>],
        ['Production Docker Compose with HTTPS', <DocLink to="docker-compose">Docker Compose install</DocLink>],
        ['Deploy on Kubernetes via Helm', <DocLink to="kubernetes">Kubernetes server install</DocLink>],
        ['Verify firewall ports and OTLP URLs', <DocLink to="ports-endpoints">Ports &amp; endpoints</DocLink>],
      ]}
    />
  </>
);

export const architecturePages: DocPageDef[] = [
  {
    slug: 'architecture',
    title: 'Architecture & Cost Guide',
    navTitle: 'Architecture & Cost',
    group: 'get-started',
    description:
      'Visual guide to where collectors, the PulseGrid control plane, and storage live — plus honest VPS, Hetzner, and AWS EKS cost breakdowns.',
    keywords: [
      'architecture',
      'diagram',
      'collector',
      'control plane',
      'storage',
      'clickhouse',
      'postgres',
      'cost',
      'pricing',
      'where',
      'install',
      'scale',
    ],
    body: ArchitecturePage,
  },
];
