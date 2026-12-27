// Web and academic search, behind one call.
//
//   general   Brave or Tavily when the deployment has a key; otherwise
//             Wikipedia (Turkish first for a Turkish query), which needs none.
//   academic  OpenAlex — 250 million works, abstracts included — and, for deep
//             research, arXiv. Both are open and keyless.
//
// Every provider runs on its own timeout; one that fails is named in the
// trace and the others' results still come back.
import type { Env } from '../../_shared/env.ts';
import { decodeEntities, tidyText } from './html.ts';
import { safeFetch, siteOf } from './safe-fetch.ts';

export type SearchProviderName = 'brave' | 'tavily' | 'wikipedia' | 'openalex' | 'arxiv';

export interface SearchHit {
  title: string;
  url: string;
  site: string;
  snippet: string;
  provider: SearchProviderName;
  /** A paper's abstract or a page's own summary: enough to cite without reading the page. */
  academic: boolean;
}

export interface SearchOutcome {
  hits: SearchHit[];
  used: SearchProviderName[];
  failed: { provider: SearchProviderName; reason: string }[];
}

export const SEARCH_PROVIDER_LABEL: Record<SearchProviderName, string> = {
  brave: 'Brave',
  tavily: 'Tavily',
  wikipedia: 'Vikipedi',
  openalex: 'OpenAlex',
  arxiv: 'arXiv',
};

/** Wikimedia asks every client to say who it is. */
export const USER_AGENT = 'TekrarStudyAssistant/1.0 (+https://github.com/can-yaman-88/Tekrar-Proje)';
const PROVIDER_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_SNIPPET = 500;

const TURKISH = /[çğıöşüÇĞİÖŞÜ]/;

const plain = (html: string): string => tidyText(decodeEntities(html.replace(/<[^>]+>/g, ''))).replace(/\s+/g, ' ');
const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

async function getJson(url: string, init: { headers?: Record<string, string>; method?: 'GET' | 'POST'; body?: string }, signal?: AbortSignal): Promise<unknown> {
  const response = await safeFetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: MAX_RESPONSE_BYTES,
    httpsOnly: true,
    signal,
  });
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  return JSON.parse(new TextDecoder().decode(response.bytes));
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

export async function searchBrave(key: string, query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8&safesearch=strict`;
  const body = asRecord(await getJson(url, { headers: { 'X-Subscription-Token': key } }, signal));
  return asArray(asRecord(body.web).results).flatMap((item) => {
    const row = asRecord(item);
    const link = asString(row.url);
    if (!link.startsWith('http')) return [];
    return [{ title: plain(asString(row.title)) || siteOf(link), url: link, site: siteOf(link), snippet: clip(plain(asString(row.description)), MAX_SNIPPET), provider: 'brave' as const, academic: false }];
  });
}

export async function searchTavily(key: string, query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const body = asRecord(
    await getJson(
      'https://api.tavily.com/search',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, max_results: 8, search_depth: 'basic' }),
      },
      signal,
    ),
  );
  return asArray(body.results).flatMap((item) => {
    const row = asRecord(item);
    const link = asString(row.url);
    if (!link.startsWith('http')) return [];
    return [{ title: plain(asString(row.title)) || siteOf(link), url: link, site: siteOf(link), snippet: clip(plain(asString(row.content)), MAX_SNIPPET), provider: 'tavily' as const, academic: false }];
  });
}

/** Turkish Wikipedia first for a Turkish query, then English, whose science articles run deeper. */
export async function searchWikipedia(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const languages = TURKISH.test(query) ? ['tr', 'en'] : ['en'];
  const results = await Promise.allSettled(
    languages.map(async (lang) => {
      const url =
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=4` +
        `&srprop=snippet&srsearch=${encodeURIComponent(query)}`;
      const body = asRecord(await getJson(url, {}, signal));
      return asArray(asRecord(body.query).search).map((item) => {
        const row = asRecord(item);
        const title = asString(row.title);
        const link = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
        return { title: `${title} — ${lang === 'tr' ? 'Vikipedi' : 'Wikipedia'}`, url: link, site: `${lang}.wikipedia.org`, snippet: clip(plain(asString(row.snippet)), MAX_SNIPPET), provider: 'wikipedia' as const, academic: false };
      });
    }),
  );
  const hits = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  if (hits.length === 0 && results.every((result) => result.status === 'rejected')) {
    throw (results[0] as PromiseRejectedResult).reason;
  }
  return hits;
}

/** OpenAlex keeps abstracts as word → positions; this puts the words back in order. */
export function abstractFromInvertedIndex(index: unknown, maxChars = MAX_SNIPPET): string {
  const words: [number, string][] = [];
  for (const [word, positions] of Object.entries(asRecord(index))) {
    for (const position of asArray(positions)) if (typeof position === 'number') words.push([position, word]);
  }
  words.sort((a, b) => a[0] - b[0]);
  return clip(words.map(([, word]) => word).join(' '), maxChars);
}

export async function searchOpenAlex(query: string, signal?: AbortSignal, limit = 4): Promise<SearchHit[]> {
  const url =
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}` +
    '&select=id,doi,display_name,publication_year,abstract_inverted_index,primary_location,open_access';
  const body = asRecord(await getJson(url, {}, signal));
  return asArray(body.results).flatMap((item) => {
    const row = asRecord(item);
    const title = plain(asString(row.display_name));
    if (!title) return [];
    const location = asRecord(row.primary_location);
    const source = asRecord(location.source);
    const doi = asString(row.doi);
    const link = asString(asRecord(row.open_access).oa_url) || doi || asString(location.landing_page_url) || asString(row.id);
    if (!link.startsWith('http')) return [];
    const year = typeof row.publication_year === 'number' ? `${row.publication_year} · ` : '';
    const abstract = abstractFromInvertedIndex(row.abstract_inverted_index);
    return [{
      title,
      url: link,
      site: asString(source.display_name).slice(0, 120) || siteOf(link),
      snippet: clip(`${year}${abstract || 'Özet yok.'}`, MAX_SNIPPET),
      provider: 'openalex' as const,
      academic: true,
    }];
  });
}

export async function searchArxiv(query: string, signal?: AbortSignal, limit = 3): Promise<SearchHit[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${limit}`;
  const response = await safeFetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml' },
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: MAX_RESPONSE_BYTES,
    httpsOnly: true,
    signal,
  });
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  const xml = new TextDecoder().decode(response.bytes);
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((match) => {
    const entry = match[1]!;
    const pick = (tag: string) => plain(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(entry)?.[1] ?? '');
    const id = pick('id').trim();
    const title = pick('title');
    if (!id.startsWith('http') || !title) return [];
    const published = pick('published').slice(0, 4);
    return [{
      title,
      url: id.replace(/^http:/, 'https:'),
      site: 'arXiv',
      snippet: clip(`${published ? `${published} · ` : ''}${pick('summary')}`, MAX_SNIPPET),
      provider: 'arxiv' as const,
      academic: true,
    }];
  });
}

export interface SearchRequest {
  query: string;
  /** Plain search: the general index and OpenAlex. Deep research adds arXiv. */
  depth: 'quick' | 'deep';
  signal?: AbortSignal;
}

type SearchEnv = Pick<Env, 'BRAVE_SEARCH_API_KEY' | 'TAVILY_API_KEY'>;

/** The providers one query goes to, in the order their hits are listed. */
export function providersFor(env: SearchEnv, depth: SearchRequest['depth']): SearchProviderName[] {
  const general: SearchProviderName = env.BRAVE_SEARCH_API_KEY ? 'brave' : env.TAVILY_API_KEY ? 'tavily' : 'wikipedia';
  const providers: SearchProviderName[] = [general, 'openalex'];
  if (general !== 'wikipedia' && depth === 'deep') providers.splice(1, 0, 'wikipedia');
  if (depth === 'deep') providers.push('arxiv');
  return providers;
}

/** Same page, same hit: scheme, "www.", a trailing slash and the fragment do not make a new source. */
export function normaliseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.hostname.replace(/^www\./, '')}${path}${parsed.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export async function search(env: SearchEnv, request: SearchRequest): Promise<SearchOutcome> {
  const providers = providersFor(env, request.depth);
  const run = (provider: SearchProviderName): Promise<SearchHit[]> => {
    switch (provider) {
      case 'brave':
        return searchBrave(env.BRAVE_SEARCH_API_KEY!, request.query, request.signal);
      case 'tavily':
        return searchTavily(env.TAVILY_API_KEY!, request.query, request.signal);
      case 'wikipedia':
        return searchWikipedia(request.query, request.signal);
      case 'openalex':
        return searchOpenAlex(request.query, request.signal, request.depth === 'deep' ? 5 : 3);
      case 'arxiv':
        return searchArxiv(request.query, request.signal);
    }
  };
  const settled = await Promise.allSettled(providers.map(run));
  const outcome: SearchOutcome = { hits: [], used: [], failed: [] };
  const seen = new Set<string>();
  settled.forEach((result, index) => {
    const provider = providers[index]!;
    if (result.status === 'rejected') {
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      outcome.failed.push({ provider, reason: reason.slice(0, 160) });
      return;
    }
    outcome.used.push(provider);
    for (const hit of result.value) {
      const key = normaliseUrl(hit.url);
      if (seen.has(key)) continue;
      seen.add(key);
      outcome.hits.push(hit);
    }
  });
  return outcome;
}
