import { store } from '../store.js';
import { LogPatternSummary, LogSeverity } from '../types.js';

const SEVERITY_RANK: Record<LogSeverity, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

export function maskLogMessage(message: string): string {
  return message
    // URL query params
    .replace(/\?[^\s"'`]+/g, '?<query>')
    // UUIDs
    .replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '<UUID>')
    // IPv4 addresses (with optional port)
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<IP>')
    // Double-quoted and single-quoted strings
    .replace(/"[^"]*"/g, '"<STR>"')
    .replace(/'[^']*'/g, "'<STR>'")
    // Hex IDs >= 8 chars (including 0x-prefixed or pure hex with at least one alpha char, or >=8 hex chars)
    .replace(/\b0x[0-9a-fA-F]{8,}\b/g, '<HEX>')
    .replace(/\b(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{8,}\b/g, '<HEX>')
    // Numbers (integers & decimals)
    .replace(/\b\d+(?:\.\d+)?\b/g, '<NUM>');
}

export function extractLogPatterns(options?: {
  service?: string;
  severity?: string;
  namespace?: string;
  limit?: number;
}): LogPatternSummary[] {
  const serviceFilter = (options?.service || '').trim();
  const severityFilter = (options?.severity || '').trim().toUpperCase();
  const namespaceFilter = (options?.namespace || '').trim();
  const limit = Math.min(200, Math.max(1, Math.floor(options?.limit ?? 50)));

  let logs = store.logs;
  if (serviceFilter) {
    logs = logs.filter((l) => l.service === serviceFilter);
  }
  if (severityFilter && severityFilter !== 'ALL') {
    logs = logs.filter((l) => l.severity === severityFilter);
  }
  if (namespaceFilter) {
    logs = logs.filter(
      (l) => String(l.attributes?.['k8s.namespace.name'] ?? '') === namespaceFilter
    );
  }

  const groups = new Map<
    string,
    {
      pattern: string;
      count: number;
      severity: LogSeverity;
      services: Set<string>;
      firstSeen: string;
      lastSeen: string;
      sample: string;
    }
  >();

  for (const log of logs) {
    const pattern = maskLogMessage(log.message);
    const existing = groups.get(pattern);
    if (!existing) {
      groups.set(pattern, {
        pattern,
        count: 1,
        severity: log.severity,
        services: new Set([log.service]),
        firstSeen: log.timestamp,
        lastSeen: log.timestamp,
        sample: log.message,
      });
    } else {
      existing.count += 1;
      if (SEVERITY_RANK[log.severity] > SEVERITY_RANK[existing.severity]) {
        existing.severity = log.severity;
      }
      existing.services.add(log.service);
      if (log.timestamp < existing.firstSeen) {
        existing.firstSeen = log.timestamp;
      }
      if (log.timestamp > existing.lastSeen) {
        existing.lastSeen = log.timestamp;
      }
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, limit)
    .map((g) => ({
      pattern: g.pattern,
      count: g.count,
      severity: g.severity,
      services: Array.from(g.services),
      firstSeen: g.firstSeen,
      lastSeen: g.lastSeen,
      sample: g.sample,
    }));
}
