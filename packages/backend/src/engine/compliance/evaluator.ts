import { isAuthRequired } from '../../middleware/auth.js';
import { getOrganization } from '../iam/index.js';
import { getRetentionPolicy, getRetentionStats } from './store.js';
import {
  ALL_FRAMEWORKS,
  type ComplianceCheck,
  type ComplianceEvaluation,
  type FrameworkId,
  type FrameworkSummary,
} from './types.js';

const FRAMEWORK_METADATA: Record<FrameworkId, { name: string; shortDescription: string }> = {
  soc2: {
    name: 'SOC 2 Type II',
    shortDescription: 'Security, availability, confidentiality, and audit trail controls.',
  },
  iso27001: {
    name: 'ISO 27001',
    shortDescription: 'Information security management system (ISMS) operational controls.',
  },
  gdpr: {
    name: 'GDPR',
    shortDescription: 'EU personal data minimization, redaction, and retention controls.',
  },
  hipaa: {
    name: 'HIPAA',
    shortDescription: 'Safeguards for ePHI access control, audit logging, and encryption.',
  },
  'pci-dss': {
    name: 'PCI-DSS 4.0',
    shortDescription: 'Payment cardholder data protection, masking, and audit retention.',
  },
};

export function evaluateComplianceStatus(): ComplianceEvaluation {
  const policy = getRetentionPolicy();
  const stats = getRetentionStats();
  const evaluatedAt = new Date().toISOString();

  const authRequired = isAuthRequired();
  const ingestAuthEnabled = process.env.PULSEGRID_INGEST_AUTH === 'true';
  const jwtSecret = process.env.PULSEGRID_JWT_SECRET;
  const strongJwtSecret = Boolean(jwtSecret && jwtSecret.length >= 32);

  let ssoEnforced = false;
  try {
    ssoEnforced = Boolean(getOrganization().ssoEnforced);
  } catch {
    ssoEnforced = false;
  }

  const auditRetentionStatus: ComplianceCheck['status'] =
    policy.auditRetentionDays >= 365
      ? 'pass'
      : policy.auditRetentionDays >= 90
        ? 'warning'
        : 'action_required';

  const telemetryWithinMinimizationWindow =
    policy.logsRetentionDays <= 90 && policy.tracesRetentionDays <= 90;

  const checks: ComplianceCheck[] = [
    {
      id: 'auth-required',
      title: 'API Authentication Enforcement',
      category: 'Access Control',
      status: authRequired ? 'pass' : 'action_required',
      detail: authRequired
        ? 'Authentication is required for control-plane API requests (PULSEGRID_AUTH_REQUIRED or API token configured).'
        : 'Control-plane API authentication is currently disabled. Set PULSEGRID_AUTH_REQUIRED=true or configure PULSEGRID_API_TOKEN.',
      remediationPath: '/settings/iam',
      frameworks: ['soc2', 'iso27001', 'gdpr', 'hipaa', 'pci-dss'],
    },
    {
      id: 'ingest-auth',
      title: 'OTLP Telemetry Ingest Authentication',
      category: 'Access Control',
      status: ingestAuthEnabled ? 'pass' : 'warning',
      detail: ingestAuthEnabled
        ? 'OTLP ingest endpoints require authenticated credentials (PULSEGRID_INGEST_AUTH=true).'
        : 'OTLP ingest endpoints accept unauthenticated traffic. Set PULSEGRID_INGEST_AUTH=true in production.',
      remediationPath: '/settings/iam',
      frameworks: ['soc2', 'iso27001', 'hipaa', 'pci-dss'],
    },
    {
      id: 'jwt-secret-strength',
      title: 'Session JWT Signing Secret Strength',
      category: 'Cryptography',
      status: strongJwtSecret ? 'pass' : 'warning',
      detail: strongJwtSecret
        ? 'PULSEGRID_JWT_SECRET is configured with at least 32 characters.'
        : 'Using ephemeral or short JWT signing secret. Configure PULSEGRID_JWT_SECRET with >= 32 random characters for persistent multi-instance sessions.',
      remediationPath: '/settings/iam',
      frameworks: ['soc2', 'iso27001', 'hipaa', 'pci-dss'],
    },
    {
      id: 'sso-enforcement',
      title: 'Organization SSO Enforcement',
      category: 'Access Control',
      status: ssoEnforced ? 'pass' : 'warning',
      detail: ssoEnforced
        ? 'SSO is enforced for organization sign-ins.'
        : 'SSO enforcement is optional; native password login remains enabled.',
      remediationPath: '/settings/iam',
      frameworks: ['soc2', 'iso27001', 'hipaa'],
    },
    {
      id: 'saml-xml-sig',
      title: 'SAML 2.0 XML-DSig Verification',
      category: 'Cryptography',
      status: 'action_required',
      detail:
        'SAML 2.0 XML-DSig signature verification (xml-crypto) is required before enabling production SAML SSO.',
      remediationPath: '/settings/iam',
      frameworks: ['soc2', 'iso27001', 'hipaa'],
    },
    {
      id: 'pii-redaction',
      title: 'PII & Secret Redaction Policy',
      category: 'Data Protection',
      status: policy.piiRedaction.enabled ? 'pass' : 'warning',
      detail: policy.piiRedaction.enabled
        ? `Redaction enabled (emails: ${policy.piiRedaction.redactEmails ? 'on' : 'off'}, tokens: ${policy.piiRedaction.redactTokens ? 'on' : 'off'}, cards: ${policy.piiRedaction.redactCreditCards ? 'on' : 'off'}, IPs: ${policy.piiRedaction.redactIpAddresses ? 'on' : 'off'}).`
        : 'PII and secret redaction is currently disabled in the retention policy.',
      remediationPath: '/settings/compliance',
      frameworks: ['gdpr', 'hipaa', 'pci-dss', 'soc2'],
    },
    {
      id: 'audit-retention',
      title: 'Audit Log Retention Window',
      category: 'Audit & Retention',
      status: auditRetentionStatus,
      detail:
        policy.auditRetentionDays >= 365
          ? `Audit retention target is ${policy.auditRetentionDays} days (meets >= 365-day standard).`
          : `Audit retention target is ${policy.auditRetentionDays} days. Recommend >= 365 days for SOC 2, ISO 27001, and PCI-DSS.`,
      remediationPath: '/settings/compliance',
      frameworks: ['soc2', 'iso27001', 'hipaa', 'pci-dss'],
    },
    {
      id: 'telemetry-retention',
      title: 'Telemetry Retention & Data Minimization',
      category: 'Audit & Retention',
      status: 'pass',
      detail: telemetryWithinMinimizationWindow
        ? `Configured for ${policy.logsRetentionDays}d logs / ${policy.tracesRetentionDays}d traces / ${policy.metricsRetentionDays}d metrics (aligned with GDPR data minimization).`
        : `Configured for ${policy.logsRetentionDays}d logs / ${policy.tracesRetentionDays}d traces / ${policy.metricsRetentionDays}d metrics. Verify extended windows are justified for your data processing agreements.`,
      remediationPath: '/settings/compliance',
      frameworks: ['gdpr', 'soc2', 'iso27001'],
    },
    {
      id: 'durable-encrypted-storage',
      title: 'Durable Encrypted Storage Backend',
      category: 'Infrastructure',
      status: 'warning',
      detail:
        'Single-node MVP uses in-memory telemetry buffers and 0600 local JSON files. Production SaaS requires ClickHouse + PostgreSQL 16 + KMS encryption at rest.',
      remediationPath: '/settings/compliance',
      frameworks: ['soc2', 'iso27001', 'gdpr', 'hipaa', 'pci-dss'],
    },
    {
      id: 'legal-hold',
      title: 'Legal Hold Safeguard Control',
      category: 'Audit & Retention',
      status: 'pass',
      detail: policy.legalHold
        ? 'Legal hold is ACTIVE: automatic and manual telemetry purges are suspended.'
        : 'Legal hold is inactive: scheduled retention pruning runs normally every 15 minutes.',
      remediationPath: '/settings/compliance',
      frameworks: ['soc2', 'iso27001', 'gdpr'],
    },
  ];

  const frameworks: FrameworkSummary[] = ALL_FRAMEWORKS.map((id) => {
    const related = checks.filter((check) => check.frameworks.includes(id));
    const passingCount = related.filter((c) => c.status === 'pass').length;
    const warningCount = related.filter((c) => c.status === 'warning').length;
    const actionRequiredCount = related.filter((c) => c.status === 'action_required').length;
    const totalChecks = related.length;
    const readinessPct = totalChecks > 0 ? Math.round((passingCount / totalChecks) * 100) : 0;

    return {
      id,
      name: FRAMEWORK_METADATA[id].name,
      shortDescription: FRAMEWORK_METADATA[id].shortDescription,
      passingCount,
      warningCount,
      actionRequiredCount,
      totalChecks,
      readinessPct,
    };
  });

  const passingCount = checks.filter((c) => c.status === 'pass').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const actionRequiredCount = checks.filter((c) => c.status === 'action_required').length;
  const totalChecks = checks.length;
  const overallReadinessPct = totalChecks > 0 ? Math.round((passingCount / totalChecks) * 100) : 0;

  return {
    evaluatedAt,
    summary: {
      passingCount,
      warningCount,
      actionRequiredCount,
      totalChecks,
      overallReadinessPct,
    },
    frameworks,
    checks,
    policy,
    stats,
  };
}
