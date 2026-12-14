import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Guard for the URLs Quill's server calls on a user's behalf: MCP servers and OAuth token
 * endpoints. Without it, any signed-in user could make the server call localhost, a private
 * network or a cloud metadata address (SSRF).
 *
 * Two layers:
 * - `checkOutboundUrl` runs when a URL is saved: syntax, https in production, no credentials,
 *   no internal host names, no private IP literal.
 * - `guardedFetch` runs on each call: the same check, then every address the host resolves to
 *   must be public, redirects are refused and the call times out.
 *
 * The timeout covers the whole call, body included, and the body is capped at
 * OUTBOUND_MAX_RESPONSE_BYTES: a slow or endless answer cannot hold the function.
 *
 * Known limit: the address is resolved before `fetch` resolves it again, so a host that changes
 * its DNS answer in between (DNS rebinding) is not covered. Pinning the address needs a custom
 * dispatcher; it is left for when MCP calls run on every chat message.
 */

export type OutboundUrlError =
  | "url_invalid"
  | "url_protocol_invalid"
  | "url_https_required"
  | "url_credentials_forbidden"
  | "url_host_forbidden"
  | "url_resolution_failed"
  | "url_redirect_forbidden"
  | "url_response_too_large";

export class OutboundUrlRefused extends Error {
  constructor(public readonly code: OutboundUrlError) {
    super(code);
    this.name = "OutboundUrlRefused";
  }
}

type GuardOptions = {
  /** Plain http and private hosts are allowed outside production, for local MCP servers. */
  production?: boolean;
};

function isProduction(options?: GuardOptions): boolean {
  return options?.production ?? process.env.NODE_ENV === "production";
}

const FORBIDDEN_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];

function isForbiddenHostName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === "localhost" || FORBIDDEN_HOST_SUFFIXES.some((suffix) => h.endsWith(suffix)) || !h.includes(".");
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const PRIVATE_V4: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function isPrivateV4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return PRIVATE_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

function expandV6(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  // An IPv4 tail (::ffff:10.0.0.1) becomes two groups.
  const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[1]);
    text = text.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail !== undefined && tail ? tail.split(":") : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  if (text.includes("::") ? missing < 0 : headGroups.length !== 8) return null;
  const groups = [...headGroups, ...Array(text.includes("::") ? missing : 0).fill("0"), ...tailGroups];
  return groups.map((g) => parseInt(g || "0", 16));
}

function isPrivateV6(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d): judge the IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    return isPrivateV4(`${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`);
  }
  if (g[0] === 0x2002) {
    // 6to4 (2002::/16) carries an IPv4 address in its next 32 bits: judge that address.
    return isPrivateV4(`${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`);
  }
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo 2001::/32 tunnels to an unknown IPv4
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64, well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  return false;
}

/** Whether an IP address is loopback, private, link-local, reserved or otherwise not public. */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateV4(ip);
  if (version === 6) return isPrivateV6(ip);
  return true;
}

function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "");
}

/** Checks a URL before it is saved. Returns the normalised URL, or throws OutboundUrlRefused. */
export function checkOutboundUrl(raw: string, options?: GuardOptions): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new OutboundUrlRefused("url_invalid");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new OutboundUrlRefused("url_protocol_invalid");
  if (url.username || url.password) throw new OutboundUrlRefused("url_credentials_forbidden");
  if (!isProduction(options)) return url;

  if (url.protocol !== "https:") throw new OutboundUrlRefused("url_https_required");
  const host = hostOf(url);
  if (isIP(host) ? isPrivateAddress(host) : isForbiddenHostName(host)) {
    throw new OutboundUrlRefused("url_host_forbidden");
  }
  return url;
}

export type Resolver = (host: string) => Promise<string[]>;

const systemResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Checks the URL, then that every address its host resolves to is public. */
export async function assertPublicUrl(raw: string, options?: GuardOptions & { resolve?: Resolver }): Promise<URL> {
  const url = checkOutboundUrl(raw, options);
  if (!isProduction(options)) return url;
  const host = hostOf(url);
  if (isIP(host)) return url;
  let addresses: string[];
  try {
    addresses = await (options?.resolve ?? systemResolver)(host);
  } catch {
    throw new OutboundUrlRefused("url_resolution_failed");
  }
  if (addresses.length === 0) throw new OutboundUrlRefused("url_resolution_failed");
  if (addresses.some(isPrivateAddress)) throw new OutboundUrlRefused("url_host_forbidden");
  return url;
}

export const OUTBOUND_TIMEOUT_MS = 10_000;
export const OUTBOUND_MAX_RESPONSE_BYTES = 1024 * 1024;

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!res.body) return new Uint8Array();
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body.cancel().catch(() => {});
    throw new OutboundUrlRefused("url_response_too_large");
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new OutboundUrlRefused("url_response_too_large");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * `fetch` for a URL a user supplied. Refuses internal hosts, never follows a redirect (a public
 * host could redirect to an internal one), and reads the whole body within OUTBOUND_TIMEOUT_MS
 * and OUTBOUND_MAX_RESPONSE_BYTES. The returned Response holds the body already read.
 */
export async function guardedFetch(
  raw: string,
  init: RequestInit = {},
  options?: GuardOptions & { resolve?: Resolver; timeoutMs?: number; maxBytes?: number },
): Promise<Response> {
  const url = await assertPublicUrl(raw, options);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? OUTBOUND_TIMEOUT_MS);
  // The caller's signal still cancels the call; the timeout applies either way.
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  try {
    const res = await fetch(url, { ...init, redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new OutboundUrlRefused("url_redirect_forbidden");
    }
    const body = await readCapped(res, options?.maxBytes ?? OUTBOUND_MAX_RESPONSE_BYTES);
    // fetch has already decoded the body: its encoding and length headers no longer apply.
    const headers = new Headers(res.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    return new Response(res.status === 204 || res.status === 205 || res.status === 304 ? null : body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  } finally {
    clearTimeout(timeout);
  }
}
