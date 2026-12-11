import crypto from 'node:crypto';
import type { JwtPayload } from './types.js';

export const MASKED_SECRET = '••••••••';

const SCRYPT_KEYLEN = 64;
const SCRYPT_PREFIX = 'scrypt$';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  return `${SCRYPT_PREFIX}${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string | undefined): boolean {
  if (!storedHash || !storedHash.startsWith(SCRYPT_PREFIX)) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== SCRYPT_KEYLEN) {
    return false;
  }
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecodeToString(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf-8');
}

export function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds = 7 * 24 * 60 * 60
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput, 'utf-8').digest('base64url');
  return `${signingInput}.${sig}`;
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecodeToString(headerB64)) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256') return null;
  } catch {
    return null;
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput, 'utf-8').digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }

  if (providedSig.length !== expectedSig.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecodeToString(payloadB64)) as Partial<JwtPayload>;
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.orgId !== 'string' ||
      typeof payload.roleId !== 'string' ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number'
    ) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (now >= payload.exp) {
      return null;
    }
    return payload as JwtPayload;
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf-8').digest('hex');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateApiKey(): { rawKey: string; prefix: string; keyHash: string } {
  const rawKey = `pgk_${crypto.randomBytes(24).toString('hex')}`;
  const prefix = rawKey.slice(0, 10);
  const keyHash = sha256Hex(rawKey);
  return { rawKey, prefix, keyHash };
}

export function generateRandomSecret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'utf-8')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function resolveEnvPlaceholders(value: string): string {
  return value.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, varName: string) => {
    return process.env[varName] ?? '';
  });
}

export function isEnvPlaceholder(value: string): boolean {
  return /^\$\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(value.trim());
}

export function isMaskedPlaceholder(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed === MASKED_SECRET || /^\*{3,}$/.test(trimmed) || /^•{4,}$/.test(trimmed);
}

export function maskSecretValue(value: string | undefined): string {
  if (!value || value.trim() === '') return '';
  if (isEnvPlaceholder(value)) return value.trim();
  return MASKED_SECRET;
}
