import dns from 'node:dns/promises';
import net from 'node:net';

export const ALLOWED_UPTIME_METHODS = new Set(['GET', 'HEAD', 'POST']);

export class SsrfError extends Error {
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export interface ValidatedMonitorTarget {
  url: URL;
  resolvedAddress: string;
  family: 4 | 6;
}

export type DnsLookupAll = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (net.isIPv4(ip) === false) return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function expandIpv6Hextets(rawIp: string): number[] | null {
  const zoneIdx = rawIp.indexOf('%');
  const ip = zoneIdx >= 0 ? rawIp.slice(0, zoneIdx) : rawIp;
  if (net.isIPv6(ip) === false) return null;

  let working = ip;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const ipv4Part = working.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblParts = working.split('::');
  if (dblParts.length > 2) return null;

  const parseGroupList = (part: string): number[] | null => {
    if (!part) return [];
    const items = part.split(':');
    const out: number[] = [];
    for (const item of items) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(item)) return null;
      out.push(Number.parseInt(item, 16));
    }
    return out;
  };

  const left = parseGroupList(dblParts[0]);
  if (!left) return null;

  if (dblParts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseGroupList(dblParts[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function extractEmbeddedIpv4(hextets: number[]): [number, number, number, number] | null {
  const isV4Mapped =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff;
  const isV4Compatible =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    (hextets[6] !== 0 || (hextets[7] !== 0 && hextets[7] !== 1));

  if (!isV4Mapped && !isV4Compatible) return null;
  return [
    (hextets[6] >> 8) & 0xff,
    hextets[6] & 0xff,
    (hextets[7] >> 8) & 0xff,
    hextets[7] & 0xff,
  ];
}

function isMetadataIpv4(octets: [number, number, number, number]): boolean {
  return octets[0] === 169 && octets[1] === 254;
}

function isPrivateOrLoopbackIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  return false;
}

export function isMetadataIp(ip: string): boolean {
  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isMetadataIpv4(v4);
  }
  const hextets = expandIpv6Hextets(ip);
  if (!hextets) return false;

  const embeddedV4 = extractEmbeddedIpv4(hextets);
  if (embeddedV4 && isMetadataIpv4(embeddedV4)) {
    return true;
  }

  // fe80::/10 link-local
  if ((hextets[0] & 0xffc0) === 0xfe80) {
    return true;
  }

  // fd00:ec2::254 AWS EC2 IPv6 metadata endpoint
  if (
    hextets[0] === 0xfd00 &&
    hextets[1] === 0x0ec2 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 0x0254
  ) {
    return true;
  }

  return false;
}

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isPrivateOrLoopbackIpv4(v4);
  }
  const hextets = expandIpv6Hextets(ip);
  if (!hextets) return false;

  const embeddedV4 = extractEmbeddedIpv4(hextets);
  if (embeddedV4) {
    return isPrivateOrLoopbackIpv4(embeddedV4);
  }

  // ::1 loopback or :: unspecified
  const allZeroPrefix =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0;
  if (allZeroPrefix && (hextets[7] === 0 || hextets[7] === 1)) {
    return true;
  }

  // fc00::/7 unique local addresses
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  return false;
}

export function assertAllowedIp(ip: string): void {
  const allowMetadata = process.env.UPTIME_ALLOW_METADATA === 'true';
  const allowPrivate = process.env.UPTIME_ALLOW_PRIVATE !== 'false';

  if (!allowMetadata && isMetadataIp(ip)) {
    throw new SsrfError('Target resolves to a blocked link-local or cloud metadata IP address');
  }

  if (!allowPrivate && isPrivateOrLoopbackIp(ip)) {
    throw new SsrfError('Target resolves to a blocked private or loopback IP address');
  }
}

export async function validateMonitorUrl(
  rawUrl: string,
  lookupFn: DnsLookupAll = dns.lookup
): Promise<ValidatedMonitorTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfError('Invalid monitor URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError('Only http: and https: protocols are allowed');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfError('Monitor URL must not include embedded credentials');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').trim();
  if (!hostname) {
    throw new SsrfError('Monitor URL must specify a valid hostname');
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily === 4 || literalFamily === 6) {
    assertAllowedIp(hostname);
    return {
      url: parsed,
      resolvedAddress: hostname,
      family: literalFamily,
    };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(hostname, { all: true });
  } catch {
    throw new SsrfError(`DNS resolution failed for host: ${hostname}`);
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfError(`DNS resolution returned no addresses for host: ${hostname}`);
  }

  for (const rec of records) {
    assertAllowedIp(rec.address);
  }

  const first = records[0];
  return {
    url: parsed,
    resolvedAddress: first.address,
    family: first.family === 6 ? 6 : 4,
  };
}
