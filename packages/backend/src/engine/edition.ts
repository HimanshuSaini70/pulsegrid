export type PulseGridEdition = 'community' | 'cloud' | 'enterprise';

export interface EditionEntitlements {
  edition: PulseGridEdition;
  label: string;
  limits: {
    maxUsers: number | null; // null = unlimited
    maxPrebuiltDashboards: number | null;
    maxRetentionDays: number;
    maxAuditRetentionDays: number;
  };
  features: {
    coreObservability: boolean; // metrics, logs, traces, K8s explorer
    spikeCorrelation: boolean;
    customDashboards: boolean;
    basicAlertChannels: boolean; // email, webhook, slack
    allAlertChannels: boolean; // teams, pagerduty, opsgenie, discord, gchat, telegram
    aiReadOnly: boolean;
    aiPlanMode: boolean;
    aiActionMode: boolean;
    oauthOidcSso: boolean;
    samlSso: boolean;
    ssoEnforcement: boolean;
    customRbac: boolean;
    piiRedaction: boolean;
    legalHold: boolean;
    complianceEvidenceExport: boolean;
    byocSupport: boolean;
  };
}

const ENTITLEMENTS: Record<PulseGridEdition, EditionEntitlements> = {
  community: {
    edition: 'community',
    label: 'Community',
    limits: {
      maxUsers: 5,
      maxPrebuiltDashboards: 3,
      maxRetentionDays: 15,
      maxAuditRetentionDays: 30,
    },
    features: {
      coreObservability: true,
      spikeCorrelation: true,
      customDashboards: true,
      basicAlertChannels: true,
      allAlertChannels: false,
      aiReadOnly: true,
      aiPlanMode: false,
      aiActionMode: false,
      oauthOidcSso: false,
      samlSso: false,
      ssoEnforcement: false,
      customRbac: false,
      piiRedaction: false,
      legalHold: false,
      complianceEvidenceExport: false,
      byocSupport: false,
    },
  },
  cloud: {
    edition: 'cloud',
    label: 'SaaS Cloud',
    limits: {
      maxUsers: null,
      maxPrebuiltDashboards: null,
      maxRetentionDays: 30,
      maxAuditRetentionDays: 90,
    },
    features: {
      coreObservability: true,
      spikeCorrelation: true,
      customDashboards: true,
      basicAlertChannels: true,
      allAlertChannels: true,
      aiReadOnly: true,
      aiPlanMode: true,
      aiActionMode: false,
      oauthOidcSso: true,
      samlSso: false,
      ssoEnforcement: false,
      customRbac: false,
      piiRedaction: true,
      legalHold: false,
      complianceEvidenceExport: false,
      byocSupport: false,
    },
  },
  enterprise: {
    edition: 'enterprise',
    label: 'Enterprise',
    limits: {
      maxUsers: null,
      maxPrebuiltDashboards: null,
      maxRetentionDays: 3650,
      maxAuditRetentionDays: 3650,
    },
    features: {
      coreObservability: true,
      spikeCorrelation: true,
      customDashboards: true,
      basicAlertChannels: true,
      allAlertChannels: true,
      aiReadOnly: true,
      aiPlanMode: true,
      aiActionMode: true,
      oauthOidcSso: true,
      samlSso: true,
      ssoEnforcement: true,
      customRbac: true,
      piiRedaction: true,
      legalHold: true,
      complianceEvidenceExport: true,
      byocSupport: true,
    },
  },
};

export function getCurrentEdition(): PulseGridEdition {
  const raw = (process.env.PULSEGRID_EDITION || 'enterprise').trim().toLowerCase();
  if (raw === 'community' || raw === 'cloud' || raw === 'enterprise') {
    return raw;
  }
  return 'enterprise';
}

export function getEditionEntitlements(edition: PulseGridEdition = getCurrentEdition()): EditionEntitlements {
  return ENTITLEMENTS[edition];
}
