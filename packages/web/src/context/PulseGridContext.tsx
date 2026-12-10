import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AUTH_CHANGED_EVENT, api, appendAuthToken } from '../api/client';
import type {
  ChaosType,
  LogEntry,
  ModuleConfig,
  ModuleId,
  OverviewResponse,
  StreamTelemetryEvent,
} from '../types';

interface PulseGridContextValue {
  overview: OverviewResponse | null;
  modules: ModuleConfig[];
  latestLogs: LogEntry[];
  sseConnected: boolean;
  backendHealthy: boolean;
  lastTimestamp: string | null;
  loading: boolean;
  error: string | null;
  refreshOverview: () => Promise<void>;
  refreshModules: () => Promise<void>;
  toggleModule: (id: string, enabled?: boolean) => Promise<void>;
  injectChaos: (type: ChaosType | 'clear') => Promise<void>;
  toggleDemoWorkload: (enabled: boolean) => Promise<void>;
  isModuleEnabled: (id: ModuleId | string) => boolean;
}

const PulseGridContext = createContext<PulseGridContextValue | undefined>(undefined);

export const PulseGridProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [modules, setModules] = useState<ModuleConfig[]>([]);
  const [latestLogs, setLatestLogs] = useState<LogEntry[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [backendHealthy, setBackendHealthy] = useState(false);
  const [lastTimestamp, setLastTimestamp] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshOverview = useCallback(async () => {
    try {
      const data = await api.getOverview();
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview');
    }
  }, []);

  const refreshModules = useCallback(async () => {
    try {
      const list = await api.getModules();
      setModules(list);
    } catch {
      // ignore if backend starting
    }
  }, []);

  const checkHealth = useCallback(async () => {
    try {
      const health = await api.getHealth();
      setBackendHealthy(health.status === 'ok' || health.status === 'healthy');
    } catch {
      setBackendHealthy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoading(true);
      await Promise.all([checkHealth(), refreshOverview(), refreshModules()]);
      if (active) setLoading(false);
    };
    init();
    return () => {
      active = false;
    };
  }, [checkHealth, refreshOverview, refreshModules]);

  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      es?.close();
      es = new EventSource(appendAuthToken('/api/stream'));

      es.onopen = () => {
        setSseConnected(true);
        setBackendHealthy(true);
      };

      es.addEventListener('telemetry', (event: MessageEvent) => {
        try {
          const payload = JSON.parse(event.data) as StreamTelemetryEvent;
          if (payload.overview) {
            setOverview(payload.overview);
          }
          if (Array.isArray(payload.latestLogs) && payload.latestLogs.length > 0) {
            setLatestLogs((prev) => {
              const seen = new Set(prev.map((l) => l.id));
              const incoming = payload.latestLogs.filter((l) => !seen.has(l.id));
              return [...incoming, ...prev].slice(0, 200);
            });
          }
          if (payload.timestamp) {
            setLastTimestamp(payload.timestamp);
          }
          setSseConnected(true);
          setBackendHealthy(true);
        } catch {
          // ignore malformed frame
        }
      });

      es.onerror = () => {
        setSseConnected(false);
        es?.close();
        if (!closed) {
          if (reconnectTimer) {
            window.clearTimeout(reconnectTimer);
          }
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };
    };

    const handleAuthChanged = () => {
      connect();
      refreshOverview();
      refreshModules();
    };

    connect();
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);

    return () => {
      closed = true;
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);
      es?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [refreshOverview, refreshModules]);

  const toggleModule = useCallback(
    async (id: string, enabled?: boolean) => {
      await api.toggleModule(id, enabled);
      await Promise.all([refreshModules(), refreshOverview()]);
    },
    [refreshModules, refreshOverview]
  );

  const injectChaos = useCallback(
    async (type: ChaosType | 'clear') => {
      await api.injectChaos(type);
      await refreshOverview();
    },
    [refreshOverview]
  );

  const toggleDemoWorkload = useCallback(
    async (enabled: boolean) => {
      await api.toggleDemoWorkload(enabled);
      await refreshOverview();
    },
    [refreshOverview]
  );

  const isModuleEnabled = useCallback(
    (id: ModuleId | string) => {
      if (modules.length > 0) {
        const mod = modules.find((m) => m.id === id);
        if (mod) return mod.enabled;
      }
      if (overview?.enabledModules) {
        return overview.enabledModules.includes(id as ModuleId);
      }
      return true;
    },
    [modules, overview]
  );

  return (
    <PulseGridContext.Provider
      value={{
        overview,
        modules,
        latestLogs,
        sseConnected,
        backendHealthy,
        lastTimestamp,
        loading,
        error,
        refreshOverview,
        refreshModules,
        toggleModule,
        injectChaos,
        toggleDemoWorkload,
        isModuleEnabled,
      }}
    >
      {children}
    </PulseGridContext.Provider>
  );
};

export function usePulseGrid(): PulseGridContextValue {
  const ctx = useContext(PulseGridContext);
  if (!ctx) {
    throw new Error('usePulseGrid must be used within a PulseGridProvider');
  }
  return ctx;
}
