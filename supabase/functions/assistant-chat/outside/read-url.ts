// read_url: one page — HTML, a PDF or plain text — as text the model reads.
import { extractText, getDocumentProxy } from 'unpdf';
import { declaredCharset, decodeBytes, htmlToText, tidyText } from './html.ts';
import { FetchFailedError, safeFetch, siteOf } from './safe-fetch.ts';
import { USER_AGENT } from './search.ts';

const MAX_PAGE_BYTES = 6 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;

export interface ReadPage {
  /** Where the text came from, after redirects. */
  url: string;
  title: string;
  site: string;
  text: string;
  kind: 'html' | 'pdf' | 'text';
  /** The page was longer than what is kept. */
  truncated: boolean;
}

const isPdf = (contentType: string, bytes: Uint8Array): boolean =>
  contentType.includes('application/pdf') ||
  (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46); // %PDF

async function pdfText(bytes: Uint8Array): Promise<string> {
  const document = await getDocumentProxy(bytes);
  const { text } = await extractText(document, { mergePages: true });
  return tidyText(Array.isArray(text) ? text.join('\n') : text);
}

const WIKIPEDIA = /^([a-z]{2,3})\.(?:m\.)?wikipedia\.org$/;

/** A Wikipedia article through its own plain-text API: the prose without the maintenance boxes. */
async function readWikipedia(url: URL, lang: string, options: { timeoutMs: number; maxChars: number; signal?: AbortSignal }): Promise<ReadPage | null> {
  const title = decodeURIComponent(url.pathname.replace(/^\/wiki\//, ''));
  if (!title || title.includes(':')) return null;
  const api =
    `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json` +
    `&titles=${encodeURIComponent(title)}`;
  const response = await safeFetch(api, {
    headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT, Accept: 'application/json' },
    timeoutMs: options.timeoutMs,
    maxBytes: 4 * 1024 * 1024,
    httpsOnly: true,
    signal: options.signal,
  });
  if (response.status !== 200) return null;
  const body = JSON.parse(new TextDecoder().decode(response.bytes)) as { query?: { pages?: Record<string, { title?: string; extract?: string }> } };
  const page = Object.values(body.query?.pages ?? {})[0];
  const text = tidyText((page?.extract ?? '').replace(/^=+\s*(.*?)\s*=+$/gm, '\n$1\n'));
  if (text.length < 40) return null;
  const canonical = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent((page?.title ?? title).replace(/ /g, '_'))}`;
  return {
    url: canonical,
    title: `${page?.title ?? title} — ${lang === 'tr' ? 'Vikipedi' : 'Wikipedia'}`,
    site: `${lang}.wikipedia.org`,
    text: text.slice(0, options.maxChars),
    kind: 'html',
    truncated: text.length > options.maxChars,
  };
}

export async function readUrl(raw: string, options: { timeoutMs: number; maxChars: number; signal?: AbortSignal }): Promise<ReadPage> {
  const parsed = (() => {
    try {
      return new URL(raw.trim());
    } catch {
      return null;
    }
  })();
  const lang = parsed ? WIKIPEDIA.exec(parsed.hostname)?.[1] : undefined;
  if (parsed && lang && parsed.pathname.startsWith('/wiki/')) {
    const article = await readWikipedia(parsed, lang, options).catch(() => null);
    if (article) return article;
  }
  const response = await safeFetch(raw, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5',
      'Accept-Language': 'tr,en;q=0.8',
    },
    timeoutMs: options.timeoutMs,
    maxBytes: MAX_PDF_BYTES,
    signal: options.signal,
  });
  if (response.status >= 400) throw new FetchFailedError(`Sayfa açılamadı (HTTP ${response.status}).`, response.status);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const site = siteOf(response.url);

  if (isPdf(contentType, response.bytes)) {
    if (response.truncated) throw new FetchFailedError('PDF 15 MB\'tan büyük; okunamadı.');
    let text: string;
    try {
      text = await pdfText(response.bytes);
    } catch {
      throw new FetchFailedError('PDF okunamadı.');
    }
    if (text.length < 40) throw new FetchFailedError('PDF\'te okunabilir metin yok (taranmış olabilir).');
    const name = decodeURIComponent(new URL(response.url).pathname.split('/').pop() ?? '') || site;
    return { url: response.url, title: name.slice(0, 300), site, text: text.slice(0, options.maxChars), kind: 'pdf', truncated: text.length > options.maxChars };
  }

  const isHtml = contentType.includes('html') || contentType === '';
  if (!isHtml && !contentType.startsWith('text/') && !contentType.includes('json') && !contentType.includes('xml')) {
    throw new FetchFailedError(`Bu tür bir dosya okunamıyor (${contentType.split(';')[0]}).`);
  }
  const bytes = response.bytes.subarray(0, MAX_PAGE_BYTES);
  const decoded = decodeBytes(bytes, declaredCharset(contentType, bytes));
  if (isHtml && /<html|<body|<p[\s>]|<div[\s>]/i.test(decoded.slice(0, 20_000))) {
    const page = htmlToText(decoded, options.maxChars + 1);
    if (page.text.length < 40) throw new FetchFailedError('Sayfada okunabilir metin yok (yalnızca betikle açılıyor olabilir).');
    return {
      url: response.url,
      title: page.title ?? site,
      site,
      text: page.text.slice(0, options.maxChars),
      kind: 'html',
      truncated: response.truncated || page.text.length > options.maxChars,
    };
  }
  const text = tidyText(decoded);
  return { url: response.url, title: site, site, text: text.slice(0, options.maxChars), kind: 'text', truncated: response.truncated || text.length > options.maxChars };
}
