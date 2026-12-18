import type { PiiRedactionConfig } from './types.js';

export const DEFAULT_PII_REDACTION: PiiRedactionConfig = {
  enabled: true,
  redactEmails: true,
  redactTokens: true,
  redactCreditCards: true,
  redactIpAddresses: false,
};

// ReDoS-safe, bounded patterns without nested quantifiers
const BEARER_TOKEN_RE = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const PULSEGRID_KEY_RE = /\bpgk_[A-Za-z0-9_-]{8,128}\b/g;
const SK_KEY_RE = /\bsk[-_][A-Za-z0-9_-]{12,128}\b/g;
const SLACK_TOKEN_RE = /\bxox[bpa]-[A-Za-z0-9-]{10,128}\b/g;
const AWS_KEY_RE = /\bAKIA[0-9A-Z]{16}\b/g;
const JSON_PASSWORD_RE = /("password"\s*:\s*")([^"]{0,256})(")/gi;
const KV_PASSWORD_RE = /\b(password\s*=\s*)([^\s&;,"']{1,256})/gi;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g;

// Match 13-19 digit card numbers with optional single space or hyphen separators
const CREDIT_CARD_RE = /\b(?:\d[ -]?){12,18}\d\b/g;

const IPV4_RE =
  /\b(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\b/g;

function isLikelyCardNumber(match: string): boolean {
  const digits = match.replace(/\D/g, '');
  return digits.length >= 13 && digits.length <= 19;
}

export function redactText(
  input: string,
  config?: Partial<PiiRedactionConfig>
): string {
  if (typeof input !== 'string') {
    return '';
  }

  const effective: PiiRedactionConfig = {
    ...DEFAULT_PII_REDACTION,
    ...(config ?? {}),
  };

  if (!effective.enabled) {
    return input;
  }

  let output = input;

  if (effective.redactTokens) {
    output = output
      .replace(BEARER_TOKEN_RE, '$1[REDACTED_TOKEN]')
      .replace(PULSEGRID_KEY_RE, '[REDACTED_API_KEY]')
      .replace(SK_KEY_RE, '[REDACTED_SECRET_KEY]')
      .replace(SLACK_TOKEN_RE, '[REDACTED_SLACK_TOKEN]')
      .replace(AWS_KEY_RE, '[REDACTED_AWS_KEY]')
      .replace(JSON_PASSWORD_RE, '$1[REDACTED_PASSWORD]$3')
      .replace(KV_PASSWORD_RE, '$1[REDACTED_PASSWORD]');
  }

  if (effective.redactEmails) {
    output = output.replace(EMAIL_RE, '[REDACTED_EMAIL]');
  }

  if (effective.redactCreditCards) {
    output = output.replace(CREDIT_CARD_RE, (candidate) =>
      isLikelyCardNumber(candidate) ? '[REDACTED_CARD]' : candidate
    );
  }

  if (effective.redactIpAddresses) {
    output = output.replace(IPV4_RE, '[REDACTED_IP]');
  }

  return output;
}
