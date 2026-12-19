import { BlockList, isIP } from 'net';

/**
 * DA-23: which socket peers may tell us the real client address
 * (X-Forwarded-For / X-Forwarded-Host).
 *
 * TRUST_PROXY values:
 *   unset / "false"         -> trust nobody (direct connections, local dev)
 *   "172.28.0.10"           -> trust only that proxy address (recommended;
 *   "10.0.0.5,10.0.1.0/24"     comma-separated IPs or CIDRs are allowed)
 *   "true"                  -> legacy: trust private-network peers
 *                              (loopback, link-local, unique-local)
 *
 * A bare hop count is deliberately NOT supported: "trust 1 hop" trusts
 * whoever connects, so a client that reaches the API directly could forge
 * its address and dodge the login limits.
 *
 * REQUIRE_PROXY=true additionally refuses requests whose socket peer is not a
 * trusted proxy (loopback is always allowed, for container health checks).
 */

export type TrustSetting = false | string[];

export function parseTrustProxy(raw = process.env.TRUST_PROXY): TrustSetting {
  const value = (raw ?? '').trim();
  if (!value || value.toLowerCase() === 'false') return false;
  if (value.toLowerCase() === 'true') return ['loopback', 'linklocal', 'uniquelocal'];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

const PRIVATE_RANGES = [
  ['127.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['::1', 128, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
] as const;

/** "::ffff:1.2.3.4" -> "1.2.3.4" */
function normalize(addr: string): string {
  const v = addr.trim();
  return v.toLowerCase().startsWith('::ffff:') && isIP(v.slice(7)) === 4 ? v.slice(7) : v;
}

function buildList(setting: TrustSetting): BlockList | null {
  if (setting === false) return null;
  const list = new BlockList();
  for (const entry of setting) {
    if (['loopback', 'linklocal', 'uniquelocal'].includes(entry)) {
      for (const [net, prefix, type] of PRIVATE_RANGES) list.addSubnet(net, prefix, type);
      continue;
    }
    const [ip, prefixRaw] = entry.split('/');
    const family = isIP(normalize(ip));
    if (!family) throw new Error(`"${entry}" is not an IP address or CIDR range`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefixRaw === undefined) {
      list.addAddress(normalize(ip), type);
    } else {
      const prefix = Number(prefixRaw);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 4 ? 32 : 128)) {
        throw new Error(`"${entry}" has an invalid prefix length`);
      }
      list.addSubnet(normalize(ip), prefix, type);
    }
  }
  return list;
}

/** Returns a problem description for an unusable TRUST_PROXY value, or null. */
export function trustProxyProblem(raw = process.env.TRUST_PROXY): string | null {
  const value = (raw ?? '').trim();
  if (/^\d+$/.test(value)) {
    return 'TRUST_PROXY must be the proxy address (for example 172.28.0.10), not a hop count.';
  }
  try {
    buildList(parseTrustProxy(raw));
    return null;
  } catch (err) {
    return `TRUST_PROXY is not a valid list of addresses: ${(err as Error).message}`;
  }
}

let cached: { raw: string | undefined; list: BlockList | null } | null = null;

function trustList(): BlockList | null {
  const raw = process.env.TRUST_PROXY;
  if (!cached || cached.raw !== raw) {
    let list: BlockList | null = null;
    try {
      list = buildList(parseTrustProxy(raw));
    } catch {
      list = null;
    }
    cached = { raw, list };
  }
  return cached.list;
}

/** Express "trust proxy" function: trust only configured proxy addresses. */
export function expressTrustFn(addr: string): boolean {
  return isTrustedProxy(addr);
}

export function proxyTrustEnabled(): boolean {
  return parseTrustProxy() !== false;
}

/** True when this socket peer is a configured, trusted proxy. */
export function isTrustedProxy(peer: string | undefined | null): boolean {
  if (!peer) return false;
  const list = trustList();
  if (!list) return false;
  const addr = normalize(peer);
  const family = isIP(addr);
  if (!family) return false;
  return list.check(addr, family === 4 ? 'ipv4' : 'ipv6');
}

export function isLoopback(peer: string | undefined | null): boolean {
  if (!peer) return false;
  return (
    peer === '::1' ||
    peer.startsWith('127.') ||
    peer.startsWith('::ffff:127.')
  );
}

/** REQUIRE_PROXY: only the trusted proxy (or loopback health checks) may connect. */
export function isAllowedPeer(peer: string | undefined | null): boolean {
  if (process.env.REQUIRE_PROXY !== 'true' || !proxyTrustEnabled()) return true;
  return isLoopback(peer) || isTrustedProxy(peer);
}
