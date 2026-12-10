import React, { useMemo, useState } from 'react';
import { Activity, Database, Globe, Layers, Server, Zap } from 'lucide-react';
import { useChartTheme } from '../theme/useChartTheme';
import type { ServiceStats, TopologyEdge, TopologyNode } from '../types';
import { fmt } from '../utils/format';
import { Badge } from './Badge';

interface ServiceMapProps {
  nodes?: TopologyNode[];
  services?: ServiceStats[];
  edges?: TopologyEdge[];
  onSelectService?: (serviceName: string) => void;
  selectedService?: string | null;
}

interface UnifiedNode {
  id: string;
  label: string;
  type: 'gateway' | 'service' | 'cache' | 'database';
  rps: number;
  errorRate: number;
  p95Ms: number;
  status: 'healthy' | 'degraded' | 'critical';
}

interface NodeCoord {
  x: number;
  y: number;
  role: string;
}

function inferNodeType(name: string): UnifiedNode['type'] {
  const n = name.toLowerCase();
  if (n.includes('gateway') || n.includes('ingress') || n.includes('proxy')) return 'gateway';
  if (n.includes('redis') || n.includes('cache') || n.includes('memcache')) return 'cache';
  if (n.includes('postgres') || n.includes('mysql') || n.includes('mongo') || n.includes('db')) {
    return 'database';
  }
  return 'service';
}

function roleLabel(node: UnifiedNode): string {
  switch (node.type) {
    case 'gateway':
      return 'Edge Gateway';
    case 'cache':
      return 'In-Memory Cache';
    case 'database':
      return 'Primary Database';
    default:
      return 'Microservice';
  }
}

function getNodeIcon(node: UnifiedNode) {
  if (node.type === 'gateway') return Globe;
  if (node.type === 'cache') return Zap;
  if (node.type === 'database') return Database;
  if (node.id.includes('auth') || node.id.includes('payment')) return Layers;
  return Server;
}

function computeLayout(
  nodeList: UnifiedNode[],
  edgeList: TopologyEdge[]
): { coords: Record<string, NodeCoord>; height: number } {
  if (nodeList.length === 0) {
    return { coords: {}, height: 320 };
  }

  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodeList) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edgeList) {
    if (adj.has(e.source) && inDegree.has(e.target) && e.source !== e.target) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }

  const colMap = new Map<string, number>();
  for (const n of nodeList) {
    if (n.type === 'gateway') {
      colMap.set(n.id, 0);
    } else if (n.type === 'cache' || n.type === 'database') {
      colMap.set(n.id, 3);
    } else if ((inDegree.get(n.id) ?? 0) === 0) {
      colMap.set(n.id, 0);
    } else {
      colMap.set(n.id, 1);
    }
  }

  for (let pass = 0; pass < 3; pass++) {
    for (const e of edgeList) {
      const targetNode = nodeList.find((n) => n.id === e.target);
      if (!targetNode || targetNode.type === 'cache' || targetNode.type === 'database') continue;
      const srcCol = colMap.get(e.source) ?? 0;
      const dstCol = colMap.get(e.target) ?? 1;
      if (dstCol <= srcCol) {
        colMap.set(e.target, Math.min(2, srcCol + 1));
      }
    }
  }

  const usedCols = Array.from(new Set(colMap.values())).sort((a, b) => a - b);
  const colToIdx = new Map(usedCols.map((c, idx) => [c, idx]));

  const columns: UnifiedNode[][] = usedCols.map(() => []);
  for (const n of nodeList) {
    const idx = colToIdx.get(colMap.get(n.id) ?? 0) ?? 0;
    columns[idx].push(n);
  }

  const maxPerCol = Math.max(1, ...columns.map((c) => c.length));
  const height = Math.max(320, maxPerCol * 105 + 50);
  const colCount = columns.length;
  const xStart = colCount === 1 ? 460 : 120;
  const xEnd = colCount === 1 ? 460 : 790;
  const xStep = colCount > 1 ? (xEnd - xStart) / (colCount - 1) : 0;

  const coords: Record<string, NodeCoord> = {};
  columns.forEach((colNodes, cIdx) => {
    const x = xStart + cIdx * xStep;
    const count = colNodes.length;
    colNodes.forEach((node, rIdx) => {
      const y = ((rIdx + 1) / (count + 1)) * height;
      coords[node.id] = { x, y, role: roleLabel(node) };
    });
  });

  return { coords, height };
}

export const ServiceMap: React.FC<ServiceMapProps> = ({
  nodes,
  services,
  edges,
  onSelectService,
  selectedService,
}) => {
  const chartTheme = useChartTheme();
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);

  const activeSelection = selectedService !== undefined ? selectedService : internalSelected;

  const healthyColor = chartTheme.series[0];
  const selectedColor = chartTheme.series[1];
  const warnColor = chartTheme.series[2];
  const critColor = chartTheme.series[3];

  const statusStroke = (status: string, errorRate: number): string => {
    if (status === 'critical' || errorRate >= 5) return critColor;
    if (status === 'degraded' || errorRate >= 1.5) return warnColor;
    return healthyColor;
  };

  const resolvedNodes = useMemo<UnifiedNode[]>(() => {
    const map = new Map<string, UnifiedNode>();
    if (nodes && nodes.length > 0) {
      for (const n of nodes) {
        map.set(n.id, {
          id: n.id,
          label: n.label || n.id,
          type: n.type || inferNodeType(n.id),
          rps: Number(n.rps ?? 0),
          errorRate: Number(n.errorRate ?? 0),
          p95Ms: Number(n.p95Ms ?? 0),
          status: n.status || 'healthy',
        });
      }
    } else if (services && services.length > 0) {
      for (const s of services) {
        map.set(s.name, {
          id: s.name,
          label: s.name,
          type: inferNodeType(s.name),
          rps: Number(s.rps ?? 0),
          errorRate: Number(s.errorRate ?? 0),
          p95Ms: Number(s.p95Ms ?? 0),
          status: s.status || 'healthy',
        });
      }
    }

    for (const e of edges ?? []) {
      for (const id of [e.source, e.target]) {
        if (!map.has(id)) {
          map.set(id, {
            id,
            label: id,
            type: inferNodeType(id),
            rps: 0,
            errorRate: 0,
            p95Ms: 0,
            status: 'healthy',
          });
        }
      }
    }

    return Array.from(map.values());
  }, [nodes, services, edges]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, UnifiedNode>();
    for (const n of resolvedNodes) map.set(n.id, n);
    return map;
  }, [resolvedNodes]);

  const resolvedEdges = useMemo(() => edges ?? [], [edges]);

  const { coords, height } = useMemo(
    () => computeLayout(resolvedNodes, resolvedEdges),
    [resolvedNodes, resolvedEdges]
  );

  const inspectedService = activeSelection ? nodeMap.get(activeSelection) : null;

  const handleNodeClick = (name: string) => {
    const next = activeSelection === name ? null : name;
    setInternalSelected(next);
    onSelectService?.(name);
  };

  if (resolvedNodes.length === 0) {
    return (
      <div className="rounded-lg border border-pg-border bg-pg-bg p-8 text-center text-xs text-pg-subtle">
        No active service topology detected yet. Enable Demo Workload or send OTLP traces to{' '}
        <code className="text-cyan-300">POST /v1/traces</code>.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative w-full overflow-x-auto rounded-lg border border-pg-border bg-pg-bg p-2">
        <svg
          viewBox={`0 0 920 ${height}`}
          className="h-[310px] w-full min-w-[740px] select-none"
          role="img"
          aria-label="Service Dependency Topology Map"
        >
          <defs>
            <pattern id="pg-topo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke={chartTheme.grid}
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
              <path d="M0,1 L7,4 L0,7 Z" fill={healthyColor} />
            </marker>
            <marker
              id="arrow-degraded"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill={warnColor} />
            </marker>
            <marker
              id="arrow-critical"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill={critColor} />
            </marker>
          </defs>

          <rect width="920" height={height} fill="url(#pg-topo-grid)" rx="8" />

          {/* Edges */}
          {resolvedEdges.map((edge) => {
            const src = coords[edge.source];
            const dst = coords[edge.target];
            if (!src || !dst) return null;

            const targetSvc = nodeMap.get(edge.target);
            const srcSvc = nodeMap.get(edge.source);
            const edgeErr = Number(edge.errorRate ?? 0);
            const isCrit =
              targetSvc?.status === 'critical' || srcSvc?.status === 'critical' || edgeErr >= 5;
            const isWarn =
              !isCrit &&
              (targetSvc?.status === 'degraded' || srcSvc?.status === 'degraded' || edgeErr >= 1.5);

            const stroke = isCrit ? critColor : isWarn ? warnColor : healthyColor;
            const markerId = isCrit
              ? 'url(#arrow-critical)'
              : isWarn
                ? 'url(#arrow-degraded)'
                : 'url(#arrow-healthy)';

            const x1 = src.x + 86;
            const y1 = src.y;
            const x2 = dst.x - 92;
            const y2 = dst.y;
            const midX = (x1 + x2) / 2;
            const spanDist = Math.abs(dst.x - src.x);
            const isLongSkip = spanDist > 360 && Math.abs(y1 - y2) < 90;
            const curveOffset = isLongSkip ? (y2 <= height / 2 ? -68 : 68) : 0;
            const ctrlY1 = y1 + curveOffset;
            const ctrlY2 = y2 + curveOffset;
            const pathD = `M ${x1} ${y1} C ${midX} ${ctrlY1}, ${midX} ${ctrlY2}, ${x2} ${y2}`;
            const labelX = midX;
            const labelY = 0.125 * y1 + 0.375 * ctrlY1 + 0.375 * ctrlY2 + 0.125 * y2;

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
                <g transform={`translate(${labelX}, ${labelY})`}>
                  <rect
                    x="-42"
                    y="-10"
                    width="84"
                    height="20"
                    rx="4"
                    fill={chartTheme.surfaceBg}
                    stroke={chartTheme.tooltipBorder}
                    strokeWidth="1"
                  />
                  <text
                    textAnchor="middle"
                    y="3"
                    fill={isCrit ? critColor : isWarn ? warnColor : chartTheme.mutedText}
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmt(edge.rps, 1)}r/s · {fmt(edge.avgLatencyMs, 1)}ms
                  </text>
                </g>
              </g>
            );
          })}

          {/* Nodes */}
          {resolvedNodes.map((svc) => {
            const coord = coords[svc.id];
            if (!coord) return null;
            const stroke = statusStroke(svc.status, svc.errorRate);
            const isSelected = activeSelection === svc.id;
            const Icon = getNodeIcon(svc);

            return (
              <g
                key={svc.id}
                transform={`translate(${coord.x - 86}, ${coord.y - 34})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredNode(svc.id)}
                onMouseLeave={() => setHoveredNode(null)}
                onClick={() => handleNodeClick(svc.id)}
              >
                <rect
                  width="172"
                  height="68"
                  rx="8"
                  fill={isSelected ? chartTheme.elevatedBg : chartTheme.surfaceBg}
                  stroke={isSelected ? selectedColor : stroke}
                  strokeWidth={isSelected ? 2 : 1.25}
                  strokeOpacity={isSelected ? 1 : 0.75}
                />
                <circle cx="14" cy="17" r="4" fill={stroke} />
                <foreignObject x="22" y="8" width="18" height="18">
                  <div className="flex h-full w-full items-center justify-center text-pg-muted">
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                </foreignObject>
                <text
                  x="42"
                  y="20"
                  fill={chartTheme.text}
                  fontSize="11"
                  fontWeight="600"
                  fontFamily="Inter, sans-serif"
                >
                  {svc.label.length > 18 ? `${svc.label.slice(0, 17)}…` : svc.label}
                </text>
                <text
                  x="12"
                  y="36"
                  fill={chartTheme.axis}
                  fontSize="9.5"
                  fontFamily="Inter, sans-serif"
                >
                  {coord.role}
                </text>
                <text
                  x="12"
                  y="54"
                  fill={chartTheme.text}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmt(svc.rps, 2)} rps · p95 {fmt(svc.p95Ms, 0)}ms
                </text>
                <text
                  x="160"
                  y="54"
                  textAnchor="end"
                  fill={svc.errorRate >= 1.5 ? critColor : healthyColor}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmt(svc.errorRate, 1)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected service quick bar */}
      {inspectedService && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-500/25 bg-pg-surface px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3">
            <Activity className="h-4 w-4 text-cyan-400" />
            <span className="font-mono font-semibold text-pg-text">{inspectedService.label}</span>
            <Badge
              status={inspectedService.status}
              pulse={inspectedService.status !== 'healthy'}
            />
          </div>
          <div className="flex flex-wrap items-center gap-5 font-mono text-pg-muted tabular-nums">
            <span>
              Throughput:{' '}
              <strong className="text-pg-text">{fmt(inspectedService.rps, 2)} req/s</strong>
            </span>
            <span>
              Error Rate:{' '}
              <strong
                className={
                  inspectedService.errorRate >= 1.5 ? 'text-rose-400' : 'text-emerald-400'
                }
              >
                {fmt(inspectedService.errorRate, 2)}%
              </strong>
            </span>
            <span>
              P95 Latency:{' '}
              <strong className="text-cyan-300">{fmt(inspectedService.p95Ms, 1)} ms</strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
