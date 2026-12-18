import { createApp } from './app.js';
import {
  collectHostTelemetry,
  startHostCollector,
  stopHostCollector,
} from './collector/hostCollector.js';
import { startK8sCollector, stopK8sCollector } from './collector/k8sCollector.js';
import { startUptimeRunner, stopUptimeRunner } from './collector/uptimeRunner.js';
import {
  seedInitialWorkload,
  startWorkloadSimulator,
  stopWorkloadSimulator,
} from './collector/workloadSim.js';
import {
  startExternalBackendPoller,
  stopExternalBackendPoller,
} from './connectors/externalBackends.js';
import {
  startRetentionScheduler,
  stopRetentionScheduler,
} from './engine/compliance/index.js';
import { startTsdbRecorder, stopTsdbRecorder } from './engine/dashboards/index.js';
import {
  startNotificationDispatcher,
  stopNotificationDispatcher,
} from './engine/notifications/index.js';
import { refreshOtlpServices } from './engine/serviceAggregator.js';
import { stopSloRecorder } from './engine/sloRecorder.js';
import { activeSseClients, runEngines } from './services/overviewService.js';
import { store } from './store.js';

const PORT = Number(process.env.PORT || 4101);
const app = createApp();

async function bootstrap(): Promise<void> {
  await collectHostTelemetry();
  if (store.demoWorkloadEnabled) {
    seedInitialWorkload(20);
  }
  refreshOtlpServices({ recordMetricPoint: !store.demoWorkloadEnabled });
  runEngines();

  startHostCollector();
  startK8sCollector();
  startWorkloadSimulator();
  startUptimeRunner();
  startExternalBackendPoller();
  startNotificationDispatcher();
  startTsdbRecorder();
  startRetentionScheduler();

  // Keep OTLP service aggregation and metric series synchronized every 5s
  const otlpSyncTimer = setInterval(() => {
    try {
      refreshOtlpServices({ recordMetricPoint: !store.demoWorkloadEnabled });
    } catch (err) {
      console.error('[PulseGrid Backend] OTLP sync error:', err);
    }
  }, 5000);

  // Keep SLOs, Alerts, and RCA synchronized with simulated & OTLP telemetry
  const enginesTimer = setInterval(() => {
    try {
      runEngines();
    } catch (err) {
      console.error('[PulseGrid Backend] Engine tick error:', err);
    }
  }, 2500);

  const httpServer = app.listen(PORT, () => {
    console.log(`[PulseGrid Backend] Control Plane listening on http://localhost:${PORT}`);
  });

  httpServer.on('error', (err) => {
    console.error('[PulseGrid Backend] HTTP server error:', err);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PulseGrid Backend] Received ${signal}, shutting down gracefully...`);

    clearInterval(otlpSyncTimer);
    clearInterval(enginesTimer);
    stopHostCollector();
    stopK8sCollector();
    stopWorkloadSimulator();
    stopUptimeRunner();
    stopExternalBackendPoller();
    stopNotificationDispatcher();
    stopTsdbRecorder();
    stopRetentionScheduler();
    stopSloRecorder();

    for (const client of activeSseClients) {
      try {
        client.end();
      } catch {
        // ignore closed client
      }
    }
    activeSseClients.clear();

    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 5000);
    forceTimer.unref();

    httpServer.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[PulseGrid Backend] Fatal startup error:', err);
  process.exit(1);
});
