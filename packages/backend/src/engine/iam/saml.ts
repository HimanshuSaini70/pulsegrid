import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { validateMonitorUrl } from '../../collector/ssrfGuard.js';
import {
  jitProvisionSsoUser,
  recordAuditEvent,
  resolveRoleFromGroups,
  type SessionAuthResult,
} from './store.js';
import { IamError, type SsoProviderConfig } from './types.js';

const MAX_SAML_XML_BYTES = 512 * 1024;
const DEFAULT_NAME_ID_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function normalizePublicUrl(publicUrl: string): string {
  return publicUrl.replace(/\/+$/, '');
}

export function buildSpMetadataXml(provider: SsoProviderConfig, publicUrl: string): string {
  if (provider.protocol !== 'saml') {
    throw new IamError(400, `SSO provider '${provider.id}' is not a SAML 2.0 provider`);
  }
  const base = normalizePublicUrl(publicUrl);
  const entityId = `${base}/api/auth/saml/${encodeURIComponent(provider.id)}/metadata.xml`;
  const acsUrl = `${base}/api/auth/saml/${encodeURIComponent(provider.id)}/acs`;
  const nameIdFormat = provider.saml?.nameIdFormat || DEFAULT_NAME_ID_FORMAT;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeXml(entityId)}">`,
    '  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
    `    <md:NameIDFormat>${escapeXml(nameIdFormat)}</md:NameIDFormat>`,
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(acsUrl)}" index="0" isDefault="true"/>`,
    '  </md:SPSSODescriptor>',
    '</md:EntityDescriptor>',
  ].join('\n');
}

export async function buildSamlAuthnRequestUrl(
  provider: SsoProviderConfig,
  publicUrl: string,
  relayState = '/console'
): Promise<{ redirectUrl: string; idpSsoUrl: string; requestId: string }> {
  if (provider.protocol !== 'saml' || !provider.saml) {
    throw new IamError(400, `SSO provider '${provider.id}' is not a SAML 2.0 provider`);
  }
  if (!provider.enabled) {
    throw new IamError(403, `SSO provider '${provider.name}' is currently disabled`);
  }
  if (!provider.saml.ssoUrl) {
    throw new IamError(400, `SAML provider '${provider.name}' is missing ssoUrl`);
  }

  await validateMonitorUrl(provider.saml.ssoUrl);

  const base = normalizePublicUrl(publicUrl);
  const spEntityId = `${base}/api/auth/saml/${encodeURIComponent(provider.id)}/metadata.xml`;
  const acsUrl = `${base}/api/auth/saml/${encodeURIComponent(provider.id)}/acs`;
  const nameIdFormat = provider.saml.nameIdFormat || DEFAULT_NAME_ID_FORMAT;
  const requestId = `_${crypto.randomBytes(16).toString('hex')}`;
  const issueInstant = new Date().toISOString();

  const authnRequestXml = [
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`,
    ` ID="${escapeXml(requestId)}"`,
    ` Version="2.0"`,
    ` IssueInstant="${escapeXml(issueInstant)}"`,
    ` Destination="${escapeXml(provider.saml.ssoUrl)}"`,
    ` ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"`,
    ` AssertionConsumerServiceURL="${escapeXml(acsUrl)}">`,
    `<saml:Issuer>${escapeXml(spEntityId)}</saml:Issuer>`,
    `<samlp:NameIDPolicy Format="${escapeXml(nameIdFormat)}" AllowCreate="true"/>`,
    `</samlp:AuthnRequest>`,
  ].join('');

  const deflated = zlib.deflateRawSync(Buffer.from(authnRequestXml, 'utf-8'));
  const samlRequestParam = deflated.toString('base64');

  const url = new URL(provider.saml.ssoUrl);
  url.searchParams.set('SAMLRequest', samlRequestParam);
  if (relayState) {
    url.searchParams.set('RelayState', relayState);
  }

  return {
    redirectUrl: url.toString(),
    idpSsoUrl: provider.saml.ssoUrl,
    requestId,
  };
}

function extractFirstTagText(xml: string, localTagName: string): string | null {
  const regex = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localTagName}>`,
    'i'
  );
  const match = regex.exec(xml);
  if (!match) return null;
  return unescapeXml(match[1].trim());
}

function extractSamlAttributes(xml: string): Record<string, string[]> {
  const attrs: Record<string, string[]> = {};
  const attrRegex =
    /<(?:[A-Za-z0-9_-]+:)?Attribute\b[^>]*\bName\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?Attribute>/gi;
  const valRegex =
    /<(?:[A-Za-z0-9_-]+:)?AttributeValue\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?AttributeValue>/gi;

  let attrMatch: RegExpExecArray | null;
  while ((attrMatch = attrRegex.exec(xml)) !== null) {
    const attrName = unescapeXml(attrMatch[1].trim());
    const body = attrMatch[2];
    const values: string[] = [];
    valRegex.lastIndex = 0;
    let valMatch: RegExpExecArray | null;
    while ((valMatch = valRegex.exec(body)) !== null) {
      const cleaned = unescapeXml(valMatch[1].trim());
      if (cleaned.length > 0) {
        values.push(cleaned);
      }
    }
    if (values.length > 0) {
      attrs[attrName] = attrs[attrName] ? [...attrs[attrName], ...values] : values;
    }
  }
  return attrs;
}

function findAttributeValues(attrs: Record<string, string[]>, keys: string[]): string[] {
  const lowerMap = new Map<string, string[]>();
  for (const [k, v] of Object.entries(attrs)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    if (!key) continue;
    const exact = attrs[key];
    if (exact && exact.length > 0) return exact;
    const ci = lowerMap.get(key.toLowerCase());
    if (ci && ci.length > 0) return ci;
  }
  return [];
}

export function parseSamlResponse(
  base64SamlResponse: string,
  provider: SsoProviderConfig,
  ip?: string
): SessionAuthResult {
  if (provider.protocol !== 'saml' || !provider.saml) {
    throw new IamError(400, `SSO provider '${provider.id}' is not a SAML 2.0 provider`);
  }
  if (!provider.enabled) {
    throw new IamError(403, `SSO provider '${provider.name}' is currently disabled`);
  }
  if (!base64SamlResponse || typeof base64SamlResponse !== 'string') {
    throw new IamError(400, 'Missing SAMLResponse payload');
  }

  let xml: string;
  try {
    const decoded = Buffer.from(base64SamlResponse.trim(), 'base64');
    if (decoded.length === 0 || decoded.length > MAX_SAML_XML_BYTES) {
      throw new IamError(400, 'Invalid or oversized SAMLResponse payload');
    }
    xml = decoded.toString('utf-8');
  } catch (err) {
    if (err instanceof IamError) throw err;
    throw new IamError(400, 'Invalid Base64 SAMLResponse');
  }

  // Strict XXE / DTD rejection
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
    recordAuditEvent({
      actorEmail: 'unknown',
      action: 'auth.saml.acs',
      target: provider.id,
      detail: 'Rejected SAML response containing forbidden DOCTYPE/ENTITY declaration (XXE defense)',
      ip,
      status: 'denied',
    });
    throw new IamError(400, 'SAML response rejected: DTD and ENTITY declarations are not permitted');
  }

  if (!/<(?:[A-Za-z0-9_-]+:)?(?:Response|Assertion)\b/i.test(xml)) {
    throw new IamError(400, 'Invalid SAML XML: missing Response or Assertion element');
  }

  // Validate Issuer if configured
  const expectedIssuer = provider.saml.entityId?.trim();
  if (expectedIssuer) {
    const issuer = extractFirstTagText(xml, 'Issuer');
    if (!issuer || issuer !== expectedIssuer) {
      recordAuditEvent({
        actorEmail: 'unknown',
        action: 'auth.saml.acs',
        target: provider.id,
        detail: `SAML Issuer mismatch: expected '${expectedIssuer}', got '${issuer ?? 'none'}'`,
        ip,
        status: 'denied',
      });
      throw new IamError(401, `SAML Issuer mismatch: expected '${expectedIssuer}'`);
    }
  }

  const nameId = extractFirstTagText(xml, 'NameID') || '';
  const attrs = extractSamlAttributes(xml);
  const mapping = provider.saml.attributeMapping || {};

  const emailValues = findAttributeValues(attrs, [
    mapping.email || '',
    'email',
    'mail',
    'EmailAddress',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  ]);
  const email = emailValues[0] || nameId;

  if (!email || !email.includes('@')) {
    throw new IamError(400, 'SAML assertion did not contain a valid email in NameID or attributes');
  }

  const nameValues = findAttributeValues(attrs, [
    mapping.name || '',
    'displayName',
    'name',
    'cn',
    'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name',
  ]);
  const name = nameValues[0] || email.split('@')[0];

  const groups = findAttributeValues(attrs, [
    mapping.groups || '',
    'groups',
    'memberOf',
    'roles',
    'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups',
  ]);

  const roleId = resolveRoleFromGroups(groups, provider.groupRoleMapping, provider.defaultRoleId);

  return jitProvisionSsoUser({
    email,
    name,
    roleId,
    authProvider: 'saml',
    providerId: provider.id,
    providerSubject: nameId || email,
    ip,
  });
}
