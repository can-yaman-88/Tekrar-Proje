// The assistant's door to the outside world: pages, search APIs, MCP servers.
//
// Every address comes from a model or a student, so it is checked before a
// byte is sent: http(s) only, default ports, no credentials in the address,
// and never a host that names this machine or a private network — by name,
// by literal IP, or by what the name resolves to where the runtime can
// resolve. Redirects are followed by hand, every hop checked again. A body is
// read up to a limit, and the whole fetch runs against one timeout.

/** Why an address was refused, in the student's words. */
export class FetchBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchBlockedError';
  }
}

/** A fetch that went out and came back badly: an HTTP error, a timeout, a body too odd to read. */
export class FetchFailedError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'FetchFailedError';
  }
}

/** [first address, prefix length] of every IPv4 range that is not the open internet. */
const PRIVATE_V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/** Host names that only mean something inside a network. */
const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp'];

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const byte = Number(part);
    if (byte > 255) return null;
    value = value * 256 + byte;
  }
  return value;
}

export function isPrivateIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  return PRIVATE_V4.some(([network, bits]) => {
    const base = ipv4ToInt(network)!;
    const size = 2 ** (32 - bits);
    return value >= base && value < base + size;
  });
}

/** Loopback, unspecified, unique-local, link-local, multicast, and IPv4 written as IPv6. */
export function isPrivateIpv6(raw: string): boolean {
  const ip = raw.replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip.includes(':')) return false;
  if (ip === '::' || ip === '::1') return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return isPrivateIpv4(mapped[1]!);
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hexMapped) {
    const high = parseInt(hexMapped[1]!, 16);
    const low = parseInt(hexMapped[2]!, 16);
    return isPrivateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  const first = parseInt(ip.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (ip.startsWith('64:ff9b:')) return true; // NAT64 can reach anything
  return false;
}

export interface UrlRules {
  /** MCP servers and tokens: https only. Pages may be plain http. */
  httpsOnly?: boolean;
}

/**
 * The address, parsed, or why it may not be fetched. Only the name and the
 * literal address are checked here; `assertPublicHost` checks what the name
 * resolves to.
 */
export function checkUrl(raw: string, rules: UrlRules = {}): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FetchBlockedError('Geçerli bir adres değil.');
  }
  const allowed = rules.httpsOnly ? ['https:'] : ['https:', 'http:'];
  if (!allowed.includes(url.protocol)) {
    throw new FetchBlockedError(rules.httpsOnly ? 'Yalnızca https adresleri açılabilir.' : 'Yalnızca http(s) adresleri açılabilir.');
  }
  if (url.username || url.password) throw new FetchBlockedError('Adreste kullanıcı adı ya da parola olamaz.');
  if (url.port !== '' && url.port !== '443' && url.port !== '80') {
    throw new FetchBlockedError('Yalnızca standart portlardaki adresler açılabilir.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '' || host === 'localhost' || PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new FetchBlockedError('Yerel ağ adresleri açılamaz.');
  }
  if (host.startsWith('[') || host.includes(':')) {
    if (isPrivateIpv6(host)) throw new FetchBlockedError('Yerel ağ adresleri açılamaz.');
  } else if (/^[\d.]+$/.test(host)) {
    if (ipv4ToInt(host) === null || isPrivateIpv4(host)) throw new FetchBlockedError('Yerel ağ adresleri açılamaz.');
  } else if (!host.includes('.')) {
    // A single label ("db", "kong") is a name inside some network, never a site.
    throw new FetchBlockedError('Yerel ağ adresleri açılamaz.');
  }
  return url;
}

export type Resolver = (host: string, type: 'A' | 'AAAA') => Promise<string[]>;

/** Deno's resolver where the runtime has one; the hosted edge runtime may not. */
const defaultResolver: Resolver | null =
  typeof (Deno as { resolveDns?: unknown }).resolveDns === 'function'
    ? (host, type) => Deno.resolveDns(host, type)
    : null;

/**
 * The name must not lead into a private network either. Where the runtime
 * cannot resolve names (or refuses to), the literal checks above stand alone.
 */
export async function assertPublicHost(url: URL, resolver: Resolver | null = defaultResolver): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (resolver === null || host.includes(':') || /^[\d.]+$/.test(host)) return;
  const answers: string[] = [];
  for (const type of ['A', 'AAAA'] as const) {
    try {
      answers.push(...(await resolver(host, type)));
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      // Not allowed or not supported here: nothing more to learn.
      return;
    }
  }
  if (answers.some((ip) => isPrivateIpv4(ip) || isPrivateIpv6(ip))) {
    throw new FetchBlockedError('Bu adres yerel bir ağa çıkıyor; açılamaz.');
  }
}

export interface SafeFetchOptions extends UrlRules {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  /** Bytes read at most; the rest is cut and `truncated` says so. */
  maxBytes: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

export interface SafeResponse {
  /** Where the body came from, after redirects. */
  url: string;
  status: number;
  headers: Headers;
  bytes: Uint8Array;
  truncated: boolean;
}

/** Reads at most `maxBytes` of a body, then lets the rest go. */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (body === null) return { bytes: new Uint8Array(), truncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - size));
        size = maxBytes;
        truncated = true;
        break;
      }
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    if (truncated) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

/** A signal that fires on the caller's abort or after `timeoutMs`, whichever comes first. */
export function deadlineSignal(timeoutMs: number, outer?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(1, timeoutMs));
  return outer ? AbortSignal.any([outer, timeout]) : timeout;
}

export async function safeFetch(raw: string, options: SafeFetchOptions): Promise<SafeResponse> {
  const signal = deadlineSignal(options.timeoutMs, options.signal);
  let url = checkUrl(raw, options);
  const maxRedirects = options.maxRedirects ?? 4;
  let method = options.method ?? 'GET';
  let body = options.body;

  for (let hop = 0; ; hop++) {
    await assertPublicHost(url);
    let response: Response;
    try {
      response = await fetch(url, { method, headers: options.headers, body, redirect: 'manual', signal });
    } catch (error) {
      if (signal.aborted) throw new FetchFailedError('Zaman aşımı: kaynak zamanında cevap vermedi.');
      throw new FetchFailedError(`Bağlanılamadı: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`);
    }
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      if (hop >= maxRedirects) throw new FetchFailedError('Çok fazla yönlendirme.');
      url = checkUrl(new URL(response.headers.get('location')!, url).href, options);
      // A 303, or a 301/302 after a POST, continues as a GET, as browsers do.
      if (response.status === 303 || (method === 'POST' && response.status !== 307 && response.status !== 308)) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    let read: { bytes: Uint8Array; truncated: boolean };
    try {
      read = await readLimited(response.body, options.maxBytes);
    } catch {
      throw new FetchFailedError(signal.aborted ? 'Zaman aşımı: kaynak zamanında cevap vermedi.' : 'Kaynağın cevabı okunamadı.');
    }
    return { url: url.href, status: response.status, headers: response.headers, ...read };
  }
}

/** "www.example.com" → "example.com": how a source is named on a badge. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').slice(0, 120);
  } catch {
    return url.slice(0, 120);
  }
}
