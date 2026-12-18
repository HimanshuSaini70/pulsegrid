import type { Express, Request, Response } from 'express';
import {
  ComplianceError,
  enforceRetentionNow,
  evaluateComplianceStatus,
  getRetentionPolicy,
  getRetentionStats,
  getStorageSnapshot,
  redactText,
  type RetentionPolicyPatch,
  updateRetentionPolicy,
} from '../engine/compliance/index.js';
import { listAuditEvents, recordAuditEvent } from '../engine/iam/index.js';
import type { AuthedRequest } from '../middleware/auth.js';

function getActor(req: Request): { email: string; id?: string; ip?: string } {
  const authed = req as AuthedRequest;
  if (authed.iamUser?.user) {
    return {
      email: authed.iamUser.user.email,
      id: authed.iamUser.user.id,
      ip: req.ip,
    };
  }
  return {
    email: 'system@local',
    ip: req.ip,
  };
}

function tryRecordAudit(input: {
  actorEmail: string;
  actorId?: string;
  action: string;
  target?: string;
  detail: string;
  ip?: string;
  status: 'success' | 'denied';
}): void {
  try {
    recordAuditEvent(input);
  } catch {
    // Non-fatal: compliance actions succeed even if IAM audit store is unavailable
  }
}

export function registerComplianceRoutes(app: Express): void {
  app.get('/api/compliance/policy', (_req: Request, res: Response) => {
    const policy = getRetentionPolicy();
    const stats = getRetentionStats();
    const storage = getStorageSnapshot();
    res.json({ policy, stats, storage });
  });

  app.put('/api/compliance/policy', (req: Request, res: Response) => {
    const actor = getActor(req);
    try {
      const patch = (req.body ?? {}) as RetentionPolicyPatch;
      const updated = updateRetentionPolicy(patch, actor.email);
      tryRecordAudit({
        actorEmail: actor.email,
        actorId: actor.id,
        action: 'compliance.policy_updated',
        target: 'retention-policy',
        detail: `Updated retention policy (logs=${updated.logsRetentionDays}d, traces=${updated.tracesRetentionDays}d, metrics=${updated.metricsRetentionDays}d, audit=${updated.auditRetentionDays}d, legalHold=${updated.legalHold}, piiRedaction=${updated.piiRedaction.enabled})`,
        ip: actor.ip,
        status: 'success',
      });
      res.json({
        policy: updated,
        stats: getRetentionStats(),
        storage: getStorageSnapshot(),
      });
    } catch (err) {
      if (err instanceof ComplianceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  app.get('/api/compliance/status', (_req: Request, res: Response) => {
    res.json(evaluateComplianceStatus());
  });

  app.post('/api/compliance/purge-now', (req: Request, res: Response) => {
    const actor = getActor(req);
    const result = enforceRetentionNow();
    tryRecordAudit({
      actorEmail: actor.email,
      actorId: actor.id,
      action: result.skipped ? 'compliance.purge_skipped' : 'compliance.purge_executed',
      target: 'retention-policy',
      detail: result.skipped
        ? `Retention purge skipped (${result.reason ?? 'unknown'})`
        : `Purged logs=${result.purgedLogs}, traces=${result.purgedTraces}, metrics=${result.purgedMetrics}, audit=${result.purgedAudit}`,
      ip: actor.ip,
      status: 'success',
    });
    res.status(200).json({
      ...result,
      stats: getRetentionStats(),
      storage: getStorageSnapshot(),
    });
  });

  app.get('/api/compliance/export', (_req: Request, res: Response) => {
    const evaluation = evaluateComplianceStatus();
    const storage = getStorageSnapshot();
    let auditEventCount = 0;
    try {
      auditEventCount = listAuditEvents(1000).length;
    } catch {
      auditEventCount = 0;
    }

    const bundle = {
      schemaVersion: '1.0',
      exportedAt: new Date().toISOString(),
      product: 'PulseGrid Observability',
      deploymentMode: 'single-node',
      policy: evaluation.policy,
      stats: evaluation.stats,
      storage,
      auditEventCount,
      summary: evaluation.summary,
      frameworks: evaluation.frameworks,
      checks: evaluation.checks,
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="pulsegrid-compliance-evidence.json"'
    );
    res.send(`${JSON.stringify(bundle, null, 2)}\n`);
  });

  app.post('/api/compliance/redact-preview', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { text?: unknown };
    if (typeof body.text !== 'string') {
      res.status(400).json({ error: 'text must be a string' });
      return;
    }
    const policy = getRetentionPolicy();
    const redacted = redactText(body.text, policy.piiRedaction);
    res.json({ redacted });
  });
}
