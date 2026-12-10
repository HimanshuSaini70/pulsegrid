import React, { useMemo, useState } from 'react';
import { Activity, Database, Globe, Layers, Server, Zap } from 'lucide-react';
import type { ServiceNodeSummary, TopologyEdge } from '../types';
import { Badge } from './Badge';

interface ServiceMapProps {
  services?: ServiceNodeSummary[];
  edges?: TopologyEdge[];
  onSelectService?: (serviceName: string) => void;
  selectedService?: string | null;
}

interface NodeCoord {
  x: number;
  y: number;
  role: string;
}

const NODE_LAYOUT: Record<string, NodeCoord> = {
  'api-gateway': { x: 110, y: 180, role: 'Edge Proxy' },
  'auth-service': { x: 325, y: 85, role: 'Identity / JWT' },
  'checkout-service': { x: 325, y: 270, role: 'Order Orchestrator' },
  'payments-service': { x: 560, y: 120, role: 'Payment Processor' },
  'inventory-service': { x: 560, y: 270, role: 'Stock Service' },
  'redis-cache': { x: 790, y: 95, role: 'In-Memory Cache' },
  'postgres-primary': { x: 790, y: 260, role: 'Primary RDBMS' },
};

const DEFAULT_EDGES: TopologyEdge[] = [
  { source: 'api-gateway', target: 'auth-service', rps: 420, errorRate: 0.1, latencyMs: 14, protocol: 'gRPC' },
  { source: 'api-gateway', target: 'checkout-service', rps: 310, errorRate: 0.3, latencyMs: 42, protocol: 'HTTP' },
  { source: 'auth-service', target: 'redis-cache', rps: 610, errorRate: 0.0, latencyMs: 2.1, protocol: 'RESP' },
  { source: 'checkout-service', target: 'payments-service', rps: 195, errorRate: 0.4, latencyMs: 58, protocol: 'gRPC' },
  { source: 'checkout-service', target: 'inventory-service', rps: 280, errorRate: 0.2, latencyMs: 26, protocol: 'gRPC' },
  { source: 'payments-service', target: 'postgres-primary', rps: 195, errorRate: 0.1, latencyMs: 11, protocol: 'TCP' },
  { source: 'inventory-service', target: 'postgres-primary', rps: 240, errorRate: 0.1, latencyMs: 9, protocol: 'TCP' },
  { source: 'inventory-service', target: 'redis-cache', rps: 390, errorRate: 0.0, latencyMs: 1.8, protocol: 'RESP' },
];

const DEFAULT_SERVICES: ServiceNodeSummary[] = [
  { name: 'api-gateway', status: 'healthy', rps: 730, errorRate: 0.2, p95Ms: 48 },
  { name: 'auth-service', status: 'healthy', rps: 420, errorRate: 0.1, p95Ms: 19 },
  { name: 'checkout-service', status: 'healthy', rps: 310, errorRate: 0.3, p95Ms: 74 },
  { name: 'payments-service', status: 'healthy', rps: 195, errorRate: 0.4, p95Ms: 66 },
  { name: 'inventory-service', status: 'healthy', rps: 280, errorRate: 0.2, p95Ms: 31 },
  { name: 'redis-cache', status: 'healthy', rps: 1000, errorRate: 0.0, p95Ms: 2.4 },
  { name: 'postgres-primary', status: 'healthy', rps: 435, errorRate: 0.1, p95Ms: 14 },
];

function getNodeIcon(name: string) {
  if (name.includes('gateway')) return Globe;
  if (name.includes('redis')) return Zap;
  if (name.includes('postgres')) return Database;
  if (name.includes('auth') || name.includes('payment')) return Layers;
  return Server;
}

function statusStroke(status: string, errorRate: number): string {
  if (status === 'critical' || errorRate >= 5) return '#f43f5e';
  if (status === 'degraded' || errorRate >= 1.5) return '#f59e0b';
  return '#10b981';
}

export const ServiceMap: React.FC<ServiceMapProps> = ({
  services,
  edges,
  onSelectService,
  selectedService,
}) => {
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);

  const activeSelection = selectedService !== undefined ? selectedService : internalSelected;

  const serviceMap = useMemo(() => {
    const list = services && services.length > 0 ? services : DEFAULT_SERVICES;
    const map = new Map<string, ServiceNodeSummary>();
    for (const s of list) {
      map.set(s.name, s);
    }
    for (const def of DEFAULT_SERVICES) {
      if (!map.has(def.name)) {
        map.set(def.name, def);
      }
    }
    return map;
  }, [services]);

  const resolvedEdges = useMemo(() => {
    if (edges && edges.length > 0) return edges;
    return DEFAULT_EDGES.map((edge) => {
      const targetSvc = serviceMap.get(edge.target);
      const srcSvc = serviceMap.get(edge.source);
      const err = Math.max(edge.errorRate, targetSvc?.errorRate ?? 0);
      const lat = targetSvc ? Math.max(edge.latencyMs, Math.round(targetSvc.p95Ms * 0.7)) : edge.latencyMs;
      const rps = srcSvc && targetSvc ? Math.round(Math.min(srcSvc.rps, targetSvc.rps) * 0.85) : edge.rps;
      return { ...edge, errorRate: Number(err.toFixed(2)), latencyMs: lat, rps };
    });
  }, [edges, serviceMap]);

  const nodeNames = Object.keys(NODE_LAYOUT);
  const inspectedService = activeSelection ? serviceMap.get(activeSelection) : null;

  const handleNodeClick = (name: string) => {
    const next = activeSelection === name ? null : name;
    setInternalSelected(next);
    onSelectService?.(name);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative w-full overflow-x-auto rounded-lg border border-white/[0.08] bg-[#09090b] p-2">
        <svg
          viewBox="0 0 920 355"
          className="h-[310px] w-full min-w-[740px] select-none"
          role="img"
          aria-label="Service Dependency Topology Map"
        >
          <defs>
            <pattern id="pg-topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="rgba(255,255,255,0.035)"
                strokeWidth="1"
              />
            </pattern>
            <marker
              id="arrow-healthy"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#10b981" />
            </marker>
            <marker
              id="arrow-degraded"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#f59e0b" />
            </marker>
            <marker
              id="arrow-critical"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#f43f5e" />
            </marker>
          </defs>

          <rect width="920" height="355" fill="url(#pg-topo-grid)" rx="8" />

          {/* Edges */}
          {resolvedEdges.map((edge) => {
            const src = NODE_LAYOUT[edge.source];
            const dst = NODE_LAYOUT[edge.target];
            if (!src || !dst) return null;

            const targetSvc = serviceMap.get(edge.target);
            const srcSvc = serviceMap.get(edge.source);
            const isCrit =
              targetSvc?.status === 'critical' ||
              srcSvc?.status === 'critical' ||
              edge.errorRate >= 5;
            const isWarn =
              !isCrit &&
              (targetSvc?.status === 'degraded' ||
                srcSvc?.status === 'degraded' ||
                edge.errorRate >= 1.5);

            const stroke = isCrit ? '#f43f5e' : isWarn ? '#f59e0b' : '#10b981';
            const markerId = isCrit
              ? 'url(#arrow-critical)'
              : isWarn
              ? 'url(#arrow-degraded)'
              : 'url(#arrow-healthy)';

            const x1 = src.x + 76;
            const y1 = src.y;
            const x2 = dst.x - 82;
            const y2 = dst.y;
            const midX = (x1 + x2) / 2;
            const pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

            const highlighted =
              !hoveredNode || hoveredNode === edge.source || hoveredNode === edge.target;

            return (
              <g key={`${edge.source}->${edge.target}`} opacity={highlighted ? 1 : 0.25}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke}
                  strokeOpacity={0.28}
                  strokeWidth={2.5}
                />
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={1.75}
                  strokeDasharray="6 6"
                  className="animate-flow-dash"
                  markerEnd={markerId}
                />
                <g transform={`translate(${midX}, ${(y1 + y2) / 2})`}>
                  <rect
                    x="-36"
                    y="-10"
                    width="72"
                    height="20"
                    rx="4"
                    fill="#0f1117"
                    stroke="rgba(255,255,255,0.1)"
                    strokeWidth="1"
                  />
                  <text
                    textAnchor="middle"
                    y="3"
                    fill={isCrit ? '#fda4af' : isWarn ? '#fcd34d' : '#a1a1aa'}
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {edge.rps}r/s · {edge.latencyMs}ms
                  </text>
                </g>
              </g>
            );
          })}

          {/* Nodes */}
          {nodeNames.map((name) => {
            const coord = NODE_LAYOUT[name];
            const svc = serviceMap.get(name) ?? {
              name,
              status: 'healthy' as const,
              rps: 0,
              errorRate: 0,
              p95Ms: 0,
            };
            const stroke = statusStroke(svc.status, svc.errorRate);
            const isSelected = activeSelection === name;
            const Icon = getNodeIcon(name);

            return (
              <g
                key={name}
                transform={`translate(${coord.x - 76}, ${coord.y - 34})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredNode(name)}
                onMouseLeave={() => setHoveredNode(null)}
                onClick={() => handleNodeClick(name)}
              >
                <rect
                  width="152"
                  height="68"
                  rx="8"
                  fill={isSelected ? '#161b26' : '#0f1117'}
                  stroke={isSelected ? '#22d3ee' : stroke}
                  strokeWidth={isSelected ? 2 : 1.25}
                  strokeOpacity={isSelected ? 1 : 0.75}
                />
                <circle cx="14" cy="17" r="4" fill={stroke} />
                <foreignObject x="22" y="8" width="18" height="18">
                  <div className="flex h-full w-full items-center justify-center text-zinc-400">
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                </foreignObject>
                <text
                  x="42"
                  y="20"
                  fill="#f4f4f5"
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="Inter, sans-serif"
                >
                  {name}
                </text>
                <text
                  x="12"
                  y="36"
                  fill="#71717a"
                  fontSize="9.5"
                  fontFamily="Inter, sans-serif"
                >
                  {coord.role}
                </text>
                <text
                  x="12"
                  y="54"
                  fill="#e4e4e7"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {svc.rps} rps · p95 {svc.p95Ms}ms
                </text>
                <text
                  x="140"
                  y="54"
                  textAnchor="end"
                  fill={svc.errorRate >= 1.5 ? '#fda4af' : '#34d399'}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {svc.errorRate.toFixed(1)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected service quick bar */}
      {inspectedService && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-500/25 bg-[#0f1117] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3">
            <Activity className="h-4 w-4 text-cyan-400" />
            <span className="font-mono font-semibold text-zinc-100">{inspectedService.name}</span>
            <Badge status={inspectedService.status} pulse={inspectedService.status !== 'healthy'} />
          </div>
          <div className="flex flex-wrap items-center gap-5 font-mono text-zinc-300 tabular-nums">
            <span>
              Throughput: <strong className="text-white">{inspectedService.rps} req/s</strong>
            </span>
            <span>
              Error Rate:{' '}
              <strong
                className={
                  inspectedService.errorRate >= 1.5 ? 'text-rose-400' : 'text-emerald-400'
                }
              >
                {inspectedService.errorRate.toFixed(2)}%
              </strong>
            </span>
            <span>
              P95 Latency: <strong className="text-cyan-300">{inspectedService.p95Ms} ms</strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
