export type FrameworkId = 'soc2' | 'iso27001' | 'gdpr' | 'hipaa' | 'pci-dss';

export const ALL_FRAMEWORKS: readonly FrameworkId[] = [
  'soc2',
  'iso27001',
  'gdpr',
  'hipaa',
  'pci-dss',
] as const;

export const VALID_FRAMEWORK_SET = new Set<FrameworkId>(ALL_FRAMEWORKS);

export type ComplianceCheckStatus = 'pass' | 'warning' | 'action_required';

export interface PiiRedactionConfig {
  enabled: boolean;
  redactEmails: boolean;
  redactTokens: boolean;
  redactCreditCards: boolean;
  redactIpAddresses: boolean;
}

export interface RetentionPolicy {
  logsRetentionDays: number;
  tracesRetentionDays: number;
  metricsRetentionDays: number;
  auditRetentionDays: number;
  legalHold: boolean;
  piiRedaction: PiiRedactionConfig;
  activeFrameworkTargets: FrameworkId[];
  updatedAt: string;
  updatedBy: string;
}

export type RetentionPolicyPatch = {
  logsRetentionDays?: number;
  tracesRetentionDays?: number;
  metricsRetentionDays?: number;
  auditRetentionDays?: number;
  legalHold?: boolean;
  piiRedaction?: Partial<PiiRedactionConfig>;
  activeFrameworkTargets?: FrameworkId[];
};

export interface RetentionPurgeStats {
  lastPurgeAt: string | null;
  totalPurgedLogs: number;
  totalPurgedTraces: number;
  totalPurgedMetrics: number;
  totalPurgedAudit: number;
}

export interface RetentionPurgeResult {
  skipped: boolean;
  reason?: string;
  purgedLogs: number;
  purgedTraces: number;
  purgedMetrics: number;
  purgedAudit: number;
  executedAt: string;
}

export interface StorageSnapshot {
  logsCount: number;
  tracesCount: number;
  metricPointsCount: number;
  estimatedBytes: number;
  mode: 'single-node';
}

export interface ComplianceCheck {
  id: string;
  title: string;
  category: string;
  status: ComplianceCheckStatus;
  detail: string;
  remediationPath?: string;
  frameworks: FrameworkId[];
}

export interface FrameworkSummary {
  id: FrameworkId;
  name: string;
  shortDescription: string;
  passingCount: number;
  warningCount: number;
  actionRequiredCount: number;
  totalChecks: number;
  readinessPct: number;
}

export interface ComplianceEvaluation {
  evaluatedAt: string;
  summary: {
    passingCount: number;
    warningCount: number;
    actionRequiredCount: number;
    totalChecks: number;
    overallReadinessPct: number;
  };
  frameworks: FrameworkSummary[];
  checks: ComplianceCheck[];
  policy: RetentionPolicy;
  stats: RetentionPurgeStats;
}

export class ComplianceError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'ComplianceError';
    this.statusCode = statusCode;
  }
}
