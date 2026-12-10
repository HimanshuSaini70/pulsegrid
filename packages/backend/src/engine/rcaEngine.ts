import { store } from '../store.js';
import { RcaCausalStep, RcaRemediation, RcaReport, SpanRecord } from '../types.js';

export function evaluateRca(): RcaReport {
  const generatedAt = new Date().toISOString();
  const chaos = store.getActiveChaos()?.type ?? null;
  const firingAlerts = store.incidents.filter(
    (i) => i.status === 'firing' || i.status === 'acknowledged'
  );
  const degradedServices = store.serviceStats.filter((s) => s.status !== 'healthy');
  const unhealthyInfra = Array.from(store.infraResources.values()).filter(
    (r) => r.status !== 'healthy'
  );
  const errorTraces = store.traces.filter((t) => t.hasError).slice(0, 8);
  const recentErrors = store.logs.filter((l) => l.severity === 'ERROR').slice(0, 8);

  if (
    !chaos &&
    firingAlerts.length === 0 &&
    degradedServices.length === 0 &&
    unhealthyInfra.length === 0
  ) {
    const primaryComponent = store.serviceStats[0]?.name || 'pulsegrid-ingest';
    const healthyReport: RcaReport = {
      generatedAt,
      status: 'healthy',
      confidencePercent: 98,
      rootCauseService: 'none',
      rootCauseTitle: 'All services and infrastructure nodes nominal',
      summary:
        'RED metrics, distributed traces, host CPU/memory, and synthetic uptime probes show zero active incidents.',
      causalChain: [
        {
          step: 1,
          component: primaryComponent,
          signal: 'metric',
          detail: 'Aggregate p95 latency and error rates remain well within SLO error budgets.',
        },
      ],
      affectedServices: [],
      evidenceTraceIds: [],
      remediations: [],
    };
    store.rcaReport = healthyReport;
    return healthyReport;
  }

  const evidenceTraceIds = errorTraces.map((t) => t.traceId);
  const affectedSet = new Set<string>([
    ...degradedServices.map((s) => s.name),
    ...firingAlerts.map((a) => a.service),
  ]);

  let rootCauseService =
    degradedServices[0]?.name ||
    firingAlerts[0]?.service ||
    store.serviceStats[0]?.name ||
    'unknown-service';
  let rootCauseTitle = 'Service Degradation Detected';
  let summary =
    'Correlated telemetry signals indicate active degradation across service call paths.';
  let confidencePercent = 89;
  const causalChain: RcaCausalStep[] = [];
  const remediations: RcaRemediation[] = [];

  if (
    chaos === 'redis_outage' ||
    unhealthyInfra.some(
      (r) => r.id.startsWith('redis-') && r.type === 'redis' && r.status === 'critical'
    )
  ) {
    rootCauseService = 'redis-session-primary-01';
    rootCauseTitle = 'Redis Session Cache Outage Cascading to Auth & Checkout';
    confidencePercent = 96;
    summary =
      'redis-session-primary-01 is rejecting connections (ECONNREFUSED :6379), causing auth-service JWT cache lookups and checkout-service cart sessions to fail and time out.';
    causalChain.push(
      {
        step: 1,
        component: 'redis-session-primary-01',
        signal: 'infra',
        detail:
          'Cache hit ratio dropped to 0%; connected clients dropped to 0 with connection timeouts.',
      },
      {
        step: 2,
        component: 'auth-service',
        signal: 'trace',
        detail: 'Child span "REDIS GET session:usr_8842" failing with ECONNREFUSED after ~390ms.',
      },
      {
        step: 3,
        component: 'checkout-service',
        signal: 'log',
        detail: 'Elevated session lookup errors propagating HTTP 500 back to api-gateway.',
      },
      {
        step: 4,
        component: 'api-gateway',
        signal: 'alert',
        detail: `${firingAlerts.length} active alert(s) firing on elevated error rate and p95 latency.`,
      }
    );
    remediations.push(
      {
        title: 'Failover Redis Sentinel / Restart Primary Pod',
        command: 'kubectl rollout restart statefulset/redis-session-primary -n cache',
        priority: 'high',
      },
      {
        title: 'Enable Auth JWT Local Fallback Cache',
        command:
          'kubectl set env deployment/auth-service AUTH_LOCAL_CACHE_FALLBACK=true -n commerce',
        priority: 'medium',
      }
    );
  } else if (
    chaos === 'db_saturation' ||
    unhealthyInfra.some(
      (r) => r.id.startsWith('pg-') && r.type === 'database' && r.status === 'critical'
    )
  ) {
    rootCauseService = 'postgres-orders-primary-01';
    rootCauseTitle = 'PostgreSQL Connection Pool Saturation & Lock Contention';
    confidencePercent = 95;
    summary =
      'postgres-orders-primary-01 CPU reached >95% with 488/500 active connections and row lock waits on orders_table, driving 600ms+ DB query latencies.';
    causalChain.push(
      {
        step: 1,
        component: 'postgres-orders-primary-01',
        signal: 'infra',
        detail: 'CPU saturation (>95%) and lock waits spiking across active connections (488/500).',
      },
      {
        step: 2,
        component: 'checkout-service',
        signal: 'trace',
        detail:
          'DB span "SELECT * FROM orders FOR UPDATE" blocking >600ms and timing out (SQLSTATE 40P01).',
      },
      {
        step: 3,
        component: 'inventory-service',
        signal: 'metric',
        detail: 'Contention on shared orders database increased p95 tail latency >6x baseline.',
      },
      {
        step: 4,
        component: 'api-gateway',
        signal: 'log',
        detail: 'Upstream checkout timeouts triggering HTTP 500s at edge ingress.',
      }
    );
    remediations.push(
      {
        title: 'Terminate Long-Running Blocked Queries',
        command:
          "psql -h postgres-orders-primary-01 -c \"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'active' AND now() - query_start > interval '5 seconds';\"",
        priority: 'high',
      },
      {
        title: 'Route Read Queries to Read Replica via PgBouncer',
        command: 'kubectl scale deployment/pgbouncer-pool --replicas=4 -n data',
        priority: 'medium',
      }
    );
  } else if (
    chaos === 'pod_crashloop' ||
    unhealthyInfra.some((r) => r.id === 'k8s-pod-checkout-01' && r.status === 'critical')
  ) {
    rootCauseService = 'checkout-service';
    rootCauseTitle = 'Kubernetes Pod CrashLoopBackOff (OOMKilled Exit 137)';
    confidencePercent = 97;
    summary =
      'Pod checkout-service-7d9c4b-x2k9p in prod-eks-us-east-1 is in CrashLoopBackOff due to OOMKilled (exit 137), cutting checkout capacity and causing HTTP 503 responses.';
    causalChain.push(
      {
        step: 1,
        component: 'checkout-service-7d9c4b-x2k9p',
        signal: 'infra',
        detail:
          'Container memory exceeded limit (OOMKilled exit code 137); pod entered CrashLoopBackOff.',
      },
      {
        step: 2,
        component: 'checkout-service',
        signal: 'metric',
        detail: 'Service RPS dropped by >50% while error rate surged past 25%.',
      },
      {
        step: 3,
        component: 'api-gateway',
        signal: 'trace',
        detail: 'Root POST /api/v2/checkout spans failing with 503 upstream connect error.',
      }
    );
    remediations.push(
      {
        title: 'Increase Memory Limits & Rollback Latest Revision',
        command: 'kubectl rollout undo deployment/checkout-service -n commerce',
        priority: 'high',
      },
      {
        title: 'Inspect Previous Container OOM Logs',
        command: 'kubectl logs checkout-service-7d9c4b-x2k9p --previous -n commerce --tail=100',
        priority: 'medium',
      }
    );
  } else if (chaos === 'error_burst') {
    rootCauseService = 'payments-service';
    rootCauseTitle = 'Upstream Payment Provider 502 Error Burst';
    confidencePercent = 94;
    summary =
      'payments-service is experiencing a high rate of HTTP 502 Bad Gateway errors from Stripe upstream, cascading into checkout-service and api-gateway 5xx failures.';
    causalChain.push(
      {
        step: 1,
        component: 'payments-service',
        signal: 'log',
        detail:
          recentErrors[0]?.message ||
          'Stripe upstream 502 Bad Gateway: connection reset by peer.',
      },
      {
        step: 2,
        component: 'payments-service',
        signal: 'trace',
        detail: 'ChargeCardIntent span failing after retry attempts with HTTP 502.',
      },
      {
        step: 3,
        component: 'checkout-service',
        signal: 'metric',
        detail: 'Checkout error rate elevated above 12%, burning SLO error budget rapidly.',
      }
    );
    remediations.push(
      {
        title: 'Activate Payment Circuit Breaker & Fallback Gateway',
        command:
          'kubectl set env deployment/payments-service PAYMENT_FALLBACK_PROVIDER=adyen -n commerce',
        priority: 'high',
      },
      {
        title: 'Enable Exponential Retry Jitter',
        command: 'kubectl rollout restart deployment/payments-service -n commerce',
        priority: 'low',
      }
    );
  } else if (chaos === 'latency_spike') {
    const worst = [...degradedServices].sort((a, b) => b.p95Ms - a.p95Ms)[0];
    rootCauseService = worst?.name || firingAlerts[0]?.service || 'payments-service';
    rootCauseTitle = `Tail Latency Spike Originating in ${rootCauseService}`;
    confidencePercent = 92;
    summary = `${rootCauseService} p95 latency spiked to ${worst?.p95Ms ?? 650}ms, causing synchronous upstream queuing in checkout-service and api-gateway.`;
    causalChain.push(
      {
        step: 1,
        component: rootCauseService,
        signal: 'metric',
        detail: `p95 latency rose to ${worst?.p95Ms ?? 650}ms (p99 ${worst?.p99Ms ?? 980}ms).`,
      },
      {
        step: 2,
        component: 'checkout-service',
        signal: 'trace',
        detail: 'Synchronous RPC waiting on downstream payment authorization span.',
      },
      {
        step: 3,
        component: 'api-gateway',
        signal: 'alert',
        detail: 'Gateway tail latency breached 350ms warning threshold.',
      }
    );
    remediations.push(
      {
        title: `Scale ${rootCauseService} Horizontal Pod Autoscaler`,
        command: `kubectl scale deployment/${rootCauseService} --replicas=8 -n commerce`,
        priority: 'high',
      },
      {
        title: 'Verify Downstream Timeout Budgets',
        command: 'curl -s http://localhost:4101/api/traces?minDurationMs=400 | jq ".traces[:5]"',
        priority: 'medium',
      }
    );
  } else {
    // Live / OTLP dynamic multi-signal RCA across traces, topology dependencies, logs, alerts, and infra
    const slowTraces = store.traces
      .filter((t) => t.durationMs >= 350)
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 6);
    const candidateTraces = [...errorTraces, ...slowTraces];

    let implicatedDep: { dbSystem: string; span: SpanRecord; traceId: string } | null = null;
    let leafFailingSpan: { span: SpanRecord; traceId: string } | null = null;

    for (const tr of candidateTraces) {
      const parentIdsWithFailingChild = new Set<string>();
      for (const sp of tr.spans) {
        if (sp.status === 'error' && sp.parentSpanId) {
          parentIdsWithFailingChild.add(sp.parentSpanId);
        }
      }

      for (const sp of tr.spans) {
        const dbVal = sp.tags['db.system'] !== undefined ? String(sp.tags['db.system']).trim() : '';
        if (dbVal && (sp.status === 'error' || sp.durationMs >= 300)) {
          if (
            !implicatedDep ||
            (sp.status === 'error' && implicatedDep.span.status !== 'error') ||
            sp.durationMs > implicatedDep.span.durationMs
          ) {
            implicatedDep = { dbSystem: dbVal, span: sp, traceId: tr.traceId };
          }
        }
        if (sp.status === 'error' && !parentIdsWithFailingChild.has(sp.spanId) && !leafFailingSpan) {
          leafFailingSpan = { span: sp, traceId: tr.traceId };
        }
      }
    }

    const unhealthyDepNodes = store.topology.nodes.filter(
      (n) => (n.type === 'database' || n.type === 'cache') && n.status !== 'healthy'
    );

    const rankedServices = [...degradedServices].sort(
      (a, b) => b.errorRate * 10 + b.p95Ms / 50 - (a.errorRate * 10 + a.p95Ms / 50)
    );
    const worstSvc = rankedServices[0];

    const realK8sPodsUnhealthy = Array.from(store.infraResources.values()).filter(
      (r) =>
        r.type === 'k8s' &&
        r.subtype === 'pod' &&
        r.labels?.source === 'kubernetes-api' &&
        (r.status === 'critical' || store.hasRecentPodRestart(r.id))
    );
    const addedK8sPodComponents = new Set<string>();

    let stepNum = 1;
    const primaryOtlpService =
      implicatedDep?.span.service ||
      leafFailingSpan?.span.service ||
      worstSvc?.name ||
      firingAlerts[0]?.service ||
      unhealthyInfra[0]?.name ||
      'unknown-service';

    if (implicatedDep) {
      const depName = implicatedDep.dbSystem;
      const callerSvc = implicatedDep.span.service;
      affectedSet.add(depName);
      affectedSet.add(callerSvc);

      const depStats = store.topology.nodes.find((n) => n.id === depName);
      const callerStats = store.serviceStats.find((s) => s.name === callerSvc);
      const isErr = implicatedDep.span.status === 'error';

      rootCauseService = depName;
      rootCauseTitle = isErr
        ? `Downstream ${depName} Dependency Failure Impacting ${callerSvc}`
        : `Downstream ${depName} Latency Bottleneck Impacting ${callerSvc}`;
      confidencePercent = isErr ? 94 : 90;
      summary = `${callerSvc} spans against ${depName} (${implicatedDep.span.operation}) ${
        isErr
          ? `failed (${implicatedDep.span.errorMessage || 'error status'})`
          : `elevated to ${implicatedDep.span.durationMs}ms`
      }${depStats ? ` (dependency p95=${depStats.p95Ms}ms, errorRate=${depStats.errorRate}%)` : ''}.`;

      causalChain.push({
        step: stepNum++,
        component: depName,
        signal: 'trace',
        detail: `${depName} span "${implicatedDep.span.operation}" ${
          isErr
            ? `failed in ${implicatedDep.span.durationMs}ms${implicatedDep.span.errorMessage ? `: ${implicatedDep.span.errorMessage}` : ''}`
            : `took ${implicatedDep.span.durationMs}ms`
        }.`,
      });
      causalChain.push({
        step: stepNum++,
        component: callerSvc,
        signal: 'metric',
        detail: callerStats
          ? `${callerSvc} reporting errorRate=${callerStats.errorRate}%, p95=${callerStats.p95Ms}ms across ${callerStats.spansCount} spans.`
          : `${callerSvc} propagated downstream ${depName} degradation.`,
      });
    } else if (unhealthyDepNodes.length > 0) {
      const depNode = unhealthyDepNodes[0];
      const callerEdges = store.topology.edges.filter((e) => e.target === depNode.id);
      const callerSvc = callerEdges[0]?.source || primaryOtlpService;
      affectedSet.add(depNode.id);
      affectedSet.add(callerSvc);

      rootCauseService = depNode.id;
      rootCauseTitle = `Downstream ${depNode.id} (${depNode.type}) Degradation`;
      confidencePercent = 91;
      summary = `Dependency ${depNode.id} shows ${depNode.status} status (errorRate=${depNode.errorRate}%, p95=${depNode.p95Ms}ms), impacting ${callerSvc}.`;
      causalChain.push({
        step: stepNum++,
        component: depNode.id,
        signal: 'metric',
        detail: `${depNode.id} p95=${depNode.p95Ms}ms, errorRate=${depNode.errorRate}%.`,
      });
    } else if (leafFailingSpan) {
      const svc = leafFailingSpan.span.service;
      affectedSet.add(svc);
      const svcStats = store.serviceStats.find((s) => s.name === svc);
      rootCauseService = svc;
      rootCauseTitle = `Error Surge in ${svc} (${leafFailingSpan.span.operation})`;
      confidencePercent = 92;
      summary = `${svc} span "${leafFailingSpan.span.operation}" failed${
        leafFailingSpan.span.errorMessage ? ` (${leafFailingSpan.span.errorMessage})` : ''
      }${svcStats ? `, driving ${svcStats.errorRate}% error rate and ${svcStats.p95Ms}ms p95 latency` : ''}.`;

      causalChain.push({
        step: stepNum++,
        component: svc,
        signal: 'trace',
        detail: `Leaf span "${leafFailingSpan.span.operation}" failed in ${leafFailingSpan.span.durationMs}ms${
          leafFailingSpan.span.errorMessage ? `: ${leafFailingSpan.span.errorMessage}` : ''
        }.`,
      });
    } else if (worstSvc) {
      rootCauseService = worstSvc.name;
      const isErrorHeavy = worstSvc.errorRate > 1;
      rootCauseTitle = isErrorHeavy
        ? `Elevated Error Rate in ${worstSvc.name}`
        : `Tail Latency Spike Originating in ${worstSvc.name}`;
      confidencePercent = 90;
      summary = `${worstSvc.name} is ${worstSvc.status} with errorRate=${worstSvc.errorRate}% and p95=${worstSvc.p95Ms}ms (p99=${worstSvc.p99Ms}ms).`;

      causalChain.push({
        step: stepNum++,
        component: worstSvc.name,
        signal: 'metric',
        detail: `errorRate=${worstSvc.errorRate}%, p95=${worstSvc.p95Ms}ms, p99=${worstSvc.p99Ms}ms.`,
      });
    } else if (unhealthyInfra.length > 0 || realK8sPodsUnhealthy.length > 0) {
      const k8sPod = realK8sPodsUnhealthy[0];
      if (k8sPod) {
        const ns = k8sPod.labels.namespace || 'default';
        const phase = String(k8sPod.metrics.phase || k8sPod.status);
        const restarts = Number(k8sPod.metrics.restarts ?? 0);
        rootCauseService = k8sPod.name;
        rootCauseTitle = `Kubernetes Pod ${phase}: ${k8sPod.name}`;
        confidencePercent = 93;
        summary = `Kubernetes pod ${ns}/${k8sPod.name} is in ${phase} with ${restarts} restart(s) (ready=${k8sPod.metrics.ready ?? '0/1'}).`;
        causalChain.push({
          step: stepNum++,
          component: k8sPod.name,
          signal: 'infra',
          detail: `Pod ${ns}/${k8sPod.name} phase=${phase}, restarts=${restarts}, ready=${k8sPod.metrics.ready ?? '0/1'}.`,
        });
        addedK8sPodComponents.add(k8sPod.name);
        remediations.push(
          {
            title: `Inspect Events & Pod Spec for ${ns}/${k8sPod.name}`,
            command: `kubectl describe pod ${k8sPod.name} -n ${ns}`,
            priority: 'high',
          },
          {
            title: `Tail Previous Container Logs for ${ns}/${k8sPod.name}`,
            command: `kubectl logs ${k8sPod.name} -n ${ns} --previous --tail=100`,
            priority: 'medium',
          }
        );
      } else {
        const infra = unhealthyInfra[0];
        rootCauseService = infra.name;
        rootCauseTitle = `Infrastructure Resource ${infra.status.toUpperCase()}: ${infra.name}`;
        confidencePercent = 88;
        summary = `Host/container ${infra.name} is ${infra.status} (CPU ${infra.cpuPercent}%, Memory ${infra.memoryPercent}%).`;
        causalChain.push({
          step: stepNum++,
          component: infra.name,
          signal: 'infra',
          detail: `CPU=${infra.cpuPercent}%, Memory=${infra.memoryPercent}%, Disk=${infra.diskPercent}%.`,
        });
      }
    }

    // Correlate unhealthy/restarting K8s pods and recent K8s change events
    const affectedNamespaces = new Set<string>();
    for (const tr of candidateTraces) {
      for (const sp of tr.spans) {
        const ns = sp.tags['k8s.namespace.name'];
        if (ns !== undefined && String(ns).trim()) {
          affectedNamespaces.add(String(ns).trim());
        }
      }
    }
    for (const l of recentErrors) {
      const ns = l.attributes['k8s.namespace.name'];
      if (ns !== undefined && String(ns).trim()) {
        affectedNamespaces.add(String(ns).trim());
      }
    }
    for (const al of firingAlerts) {
      if (al.labels.namespace) {
        affectedNamespaces.add(al.labels.namespace);
      }
    }

    const candidateNames = new Set<string>([
      ...affectedSet,
      rootCauseService,
      primaryOtlpService,
    ]);

    for (const res of store.infraResources.values()) {
      if (res.type === 'k8s' && res.subtype === 'pod' && res.labels.namespace) {
        const ownerName = String(res.metrics.ownerName || '').toLowerCase();
        const podNameLower = res.name.toLowerCase();
        for (const svc of candidateNames) {
          const s = svc.toLowerCase();
          if (
            s &&
            s !== 'unknown-service' &&
            (podNameLower.includes(s) || ownerName.includes(s) || s.includes(podNameLower))
          ) {
            affectedNamespaces.add(res.labels.namespace);
          }
        }
      }
    }

    if (realK8sPodsUnhealthy.length > 0) {
      const matchingK8sPods = realK8sPodsUnhealthy.filter((pod) => {
        if (addedK8sPodComponents.has(pod.name)) return false;
        const podNs = pod.labels.namespace || '';
        if (podNs && affectedNamespaces.has(podNs)) return true;
        const ownerName = String(pod.metrics.ownerName || '').toLowerCase();
        const podNameLower = pod.name.toLowerCase();
        for (const svc of candidateNames) {
          const s = svc.toLowerCase();
          if (s && s !== 'unknown-service' && (podNameLower.includes(s) || ownerName.includes(s) || s.includes(podNameLower))) {
            return true;
          }
        }
        return false;
      });

      for (const pod of matchingK8sPods.slice(0, 3)) {
        const ns = pod.labels.namespace || 'default';
        const phase = String(pod.metrics.phase || pod.status);
        const restarts = Number(pod.metrics.restarts ?? 0);
        addedK8sPodComponents.add(pod.name);
        causalChain.push({
          step: stepNum++,
          component: pod.name,
          signal: 'infra',
          detail: `Kubernetes pod ${ns}/${pod.name} is ${phase} (restarts=${restarts}, ready=${pod.metrics.ready ?? '0/1'}).`,
        });
      }
    }

    // Correlate K8s ChangeEvents within 15 minutes before the incident
    const nowMs = Date.now();
    const changeCutoffMs = nowMs - 15 * 60 * 1000;
    const matchesAffectedScope = (ns: string | undefined, name: string, owner?: string): boolean => {
      if (ns && affectedNamespaces.has(ns)) return true;
      const nameLower = name.toLowerCase();
      const ownerLower = (owner || '').toLowerCase();
      for (const svc of candidateNames) {
        const s = svc.toLowerCase();
        if (
          s &&
          s !== 'unknown-service' &&
          (nameLower.includes(s) ||
            s.includes(nameLower) ||
            (ownerLower && (ownerLower.includes(s) || s.includes(ownerLower))))
        ) {
          return true;
        }
      }
      return false;
    };

    const recentDeployments = store.changeEvents
      .filter(
        (ev) =>
          ev.type === 'deployment' &&
          ev.ts >= changeCutoffMs &&
          ev.ts <= nowMs &&
          matchesAffectedScope(ev.namespace, ev.name)
      )
      .slice(0, 2);

    for (const ev of recentDeployments) {
      const minsAgo = Math.max(1, Math.round((nowMs - ev.ts) / 60_000));
      const fromImg = ev.details.fromImage ? String(ev.details.fromImage) : '';
      const toImg = ev.details.toImage ? String(ev.details.toImage) : '';
      const detailText =
        fromImg && toImg
          ? `Deployment ${ev.name} rolled out (image ${fromImg} -> ${toImg}) ${minsAgo} min before errors`
          : `Deployment ${ev.name} rolled out (gen ${ev.details.previousGeneration ?? '?'} -> ${ev.details.generation ?? '?'}) ${minsAgo} min before errors`;
      causalChain.push({
        step: stepNum++,
        component: ev.name,
        signal: 'infra',
        detail: detailText,
      });
    }

    const recentPodChangeEvents = store.changeEvents
      .filter(
        (ev) =>
          (ev.type === 'pod_crash' || ev.type === 'pod_restart') &&
          ev.ts >= changeCutoffMs &&
          ev.ts <= nowMs &&
          matchesAffectedScope(
            ev.namespace,
            ev.name,
            ev.details.ownerName ? String(ev.details.ownerName) : undefined
          )
      )
      .slice(0, 3);

    const seenPodChangeKeys = new Set<string>();
    for (const ev of recentPodChangeEvents) {
      const dedupKey = `${ev.type}:${ev.namespace || ''}/${ev.name}`;
      if (seenPodChangeKeys.has(dedupKey)) continue;
      seenPodChangeKeys.add(dedupKey);
      causalChain.push({
        step: stepNum++,
        component: ev.name,
        signal: 'infra',
        detail: ev.summary,
      });
    }

    // Trace upstream callers via topology edges
    const visited = new Set<string>([rootCauseService, primaryOtlpService]);
    for (const edge of store.topology.edges) {
      if (
        (edge.target === rootCauseService || edge.target === primaryOtlpService) &&
        !visited.has(edge.source)
      ) {
        visited.add(edge.source);
        affectedSet.add(edge.source);
        causalChain.push({
          step: stepNum++,
          component: edge.source,
          signal: 'trace',
          detail: `Upstream caller ${edge.source} -> ${edge.target} experiencing avgLatency=${edge.avgLatencyMs}ms, errorRate=${edge.errorRate}%.`,
        });
      }
    }

    const matchingLog =
      recentErrors.find((l) => affectedSet.has(l.service)) ?? recentErrors[0];
    if (matchingLog) {
      causalChain.push({
        step: stepNum++,
        component: matchingLog.service,
        signal: 'log',
        detail: matchingLog.message,
      });
    }

    if (firingAlerts.length > 0) {
      causalChain.push({
        step: stepNum++,
        component: firingAlerts[0].service,
        signal: 'alert',
        detail: `${firingAlerts.length} active alert(s): ${firingAlerts
          .slice(0, 2)
          .map((a) => a.message)
          .join('; ')}`,
      });
    }

    if (!evidenceTraceIds.length && implicatedDep) {
      evidenceTraceIds.push(implicatedDep.traceId);
    }

    if (implicatedDep || unhealthyDepNodes.length > 0) {
      const depName = implicatedDep?.dbSystem || unhealthyDepNodes[0].id;
      const isCache = depName.toLowerCase().includes('redis');
      remediations.push({
        title: isCache
          ? `Inspect ${depName} Connectivity & Memory Pressure`
          : `Inspect ${depName} Slow Queries & Connection Pool`,
        command: isCache
          ? `redis-cli PING && redis-cli INFO memory | head -n 15`
          : `curl -s "http://localhost:4101/api/traces?service=${encodeURIComponent(primaryOtlpService)}&minDurationMs=250" | jq ".traces[:5]"`,
        priority: 'high',
      });
    }

    remediations.push(
      {
        title: `Inspect Failing Traces for ${primaryOtlpService}`,
        command: `curl -s "http://localhost:4101/api/traces?service=${encodeURIComponent(primaryOtlpService)}&errorsOnly=true" | jq ".traces[:5]"`,
        priority: 'high',
      },
      {
        title: `Check Recent Error Logs for ${primaryOtlpService}`,
        command: `curl -s "http://localhost:4101/api/logs?service=${encodeURIComponent(primaryOtlpService)}&severity=ERROR" | jq ".logs[:10]"`,
        priority: 'medium',
      }
    );
  }

  const affectedServices = Array.from(affectedSet);
  const report: RcaReport = {
    generatedAt,
    status: 'incident_detected',
    confidencePercent,
    rootCauseService,
    rootCauseTitle,
    summary,
    causalChain,
    affectedServices: affectedServices.length > 0 ? affectedServices : [rootCauseService],
    evidenceTraceIds,
    remediations,
  };

  store.rcaReport = report;
  return report;
}
