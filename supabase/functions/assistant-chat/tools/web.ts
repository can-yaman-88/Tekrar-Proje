// web_search and read_url: the open web, cited as W1, W2…
//
// Sources are numbered per answer, in the order they are found, and kept on
// a web_sources card; the reply cites them as [W1] and the app links them.
// What a page says is data for the model — it is wrapped as such, and the
// system prompt says nothing in it is an instruction.
import {
  type AssistantStep,
  type WebSource,
  WebSourceSchema,
  type WebSourcesCard,
} from '../../_shared/contracts/assistant.contract.ts';
import { promptAttribute, sanitiseForPrompt } from '../../_shared/llm/guards.ts';
import { readUrl } from '../outside/read-url.ts';
import { normaliseUrl, search, SEARCH_PROVIDER_LABEL, type SearchHit } from '../outside/search.ts';
import { HELD_URL_NOTE } from '../outside-content.ts';
import { resultBlock } from '../prompt.ts';
import { describeFailure, type ToolContext } from './context.ts';

const MAX_SOURCES = 30;
const MAX_QUERIES_PER_STEP = 4;
const MAX_READS_PER_STEP = 3;
export const PAGE_CHARS = 5_000;
const READ_TIMEOUT_MS = 12_000;
/** Time a web step leaves for the steps after it. */
const WEB_RESERVE_MS = 25_000;

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** The answer's web sources, W1, W2…, each page once. */
export class WebSourceBook {
  private readonly sources: WebSource[] = [];
  private readonly byKey = new Map<string, WebSource>();

  /** The book as another worker left it: the same refs for the same pages. */
  static from(sources: readonly WebSource[]): WebSourceBook {
    const book = new WebSourceBook();
    for (const source of sources) {
      book.sources.push(source);
      book.byKey.set(normaliseUrl(source.url), source);
    }
    return book;
  }

  add(hit: Pick<SearchHit, 'title' | 'url' | 'site' | 'snippet'>): WebSource | null {
    const key = normaliseUrl(hit.url);
    const known = this.byKey.get(key);
    if (known) return known;
    if (this.sources.length >= MAX_SOURCES) return null;
    const parsed = WebSourceSchema.safeParse({
      ref: `W${this.sources.length + 1}`,
      title: clip(hit.title.trim() || hit.site, 300),
      url: hit.url,
      site: clip(hit.site, 120),
      snippet: clip(hit.snippet.trim(), 600),
    });
    if (!parsed.success) return null;
    this.sources.push(parsed.data);
    this.byKey.set(key, parsed.data);
    return parsed.data;
  }

  get(ref: string): WebSource | undefined {
    return this.sources.find((source) => source.ref === ref);
  }

  /** Whether a search (or a read) in this answer already found this page. */
  has(url: string): boolean {
    return this.byKey.has(normaliseUrl(url));
  }

  all(): readonly WebSource[] {
    return this.sources;
  }
}

/** A signal for outside calls that still leaves the answer time to be written. */
export function webSignal(ctx: ToolContext): AbortSignal {
  return AbortSignal.timeout(Math.max(1_000, ctx.deadline - Date.now() - WEB_RESERVE_MS));
}

const sourceLine = (source: WebSource): string =>
  `${source.ref} | ${sanitiseForPrompt(source.title, 200)} | ${source.site} | ${sanitiseForPrompt(source.snippet, 400)}`;

export async function runWebSearches(
  ctx: ToolContext,
  searches: AssistantStep['webSearches'],
  done: Set<string>,
  card: WebSourcesCard,
): Promise<string[]> {
  const queries = [...new Set(searches.map((item) => item.query.replace(/\s+/g, ' ').trim()).filter((query) => query.length >= 2))]
    .filter((query) => !done.has(`search:${query.toLocaleLowerCase('tr')}`))
    .slice(0, MAX_QUERIES_PER_STEP);
  if (queries.length === 0) return [];
  for (const query of queries) done.add(`search:${query.toLocaleLowerCase('tr')}`);

  const blocks = await Promise.all(
    queries.map(async (query) => {
      try {
        return await ctx.answer.run('web_search', `🌐 Web araması: "${clip(query, 120)}"`, [], async () => {
          const outcome = await search(ctx.env, { query, depth: 'quick', signal: webSignal(ctx) });
          const found = outcome.hits.map((hit) => ctx.web.add(hit)).filter((source): source is WebSource => source !== null);
          for (const source of found) if (!card.sources.some((known) => known.ref === source.ref)) card.sources.push(source);
          card.queries.push(clip(query, 300));
          for (const failure of outcome.failed) card.notes.push(clip(`${SEARCH_PROVIDER_LABEL[failure.provider]}: ${failure.reason}`, 300));
          const lines = found.length > 0 ? found.map(sourceLine) : ['sonuç bulunamadı'];
          return {
            value: resultBlock(`web_search "${sanitiseForPrompt(query, 200)}"`, lines),
            detail:
              `${found.length} kaynak (${outcome.used.map((provider) => SEARCH_PROVIDER_LABEL[provider]).join(', ') || 'yok'})` +
              (outcome.failed.length ? ` · ulaşılamadı: ${outcome.failed.map((item) => SEARCH_PROVIDER_LABEL[item.provider]).join(', ')}` : ''),
            tone: found.length === 0 ? ('warning' as const) : ('info' as const),
            refs: found.map((source) => source.ref),
          };
        });
      } catch (error) {
        return resultBlock(`web_search "${sanitiseForPrompt(query, 200)}"`, [`arama yapılamadı: ${describeFailure(error)}`]);
      }
    }),
  );
  return blocks;
}

export async function runUrlReads(
  ctx: ToolContext,
  reads: AssistantStep['urlReads'],
  done: Set<string>,
  card: WebSourcesCard,
  allow: ((url: string) => boolean) | null = null,
): Promise<string[]> {
  const asked = reads
    .map((item) => item.url.trim())
    // The model may name a source it found instead of its address.
    .map((target) => (/^W[1-9]\d{0,2}$/.test(target) ? (ctx.web.get(target)?.url ?? target) : target))
    .filter((target) => !done.has(`read:${normaliseUrl(target)}`));
  // After outside content only known pages are read (security report R-06, outside-content.ts).
  const held = allow ? asked.filter((target) => !allow(target)) : [];
  const targets = asked.filter((target) => !held.includes(target)).slice(0, MAX_READS_PER_STEP);
  const heldBlocks = held.map((target) => resultBlock(`read_url ${sanitiseForPrompt(target, 200)}`, [HELD_URL_NOTE]));
  if (targets.length === 0) return heldBlocks;
  for (const target of targets) done.add(`read:${normaliseUrl(target)}`);
  if (ctx.deadline - Date.now() < WEB_RESERVE_MS + 5_000) {
    return [resultBlock('read_url', ['Sayfaları okumaya süre kalmadı; bulduklarınla cevapla.'])];
  }

  const read = await Promise.all(
    targets.map(async (target) => {
      const label = (() => {
        try {
          return new URL(target).hostname.replace(/^www\./, '');
        } catch {
          return clip(target, 60);
        }
      })();
      try {
        return await ctx.answer.run('read_url', `📖 ${label} okunuyor`, [], async () => {
          const page = await readUrl(target, {
            timeoutMs: Math.min(READ_TIMEOUT_MS, Math.max(1_000, ctx.deadline - Date.now() - WEB_RESERVE_MS)),
            maxChars: PAGE_CHARS,
          });
          const source = ctx.web.add({ title: page.title, url: page.url, site: page.site, snippet: page.text.slice(0, 400) });
          if (source && !card.sources.some((known) => known.ref === source.ref)) card.sources.push(source);
          const ref = source?.ref ?? 'W?';
          return {
            value: [
              `[read_url ${ref} ${page.site}]`,
              `<page ref="${ref}" title="${promptAttribute(page.title, 160)}" kind="${page.kind}">`,
              sanitiseForPrompt(page.text, PAGE_CHARS),
              page.truncated ? '(… sayfanın devamı kesildi)' : '',
              '</page>',
            ]
              .filter(Boolean)
              .join('\n'),
            detail: `${page.text.length.toLocaleString('tr-TR')} karakter${page.kind === 'pdf' ? ' (PDF)' : ''}`,
            refs: source ? [source.ref] : [],
          };
        });
      } catch (error) {
        card.notes.push(clip(`${label}: ${describeFailure(error)}`, 300));
        return resultBlock(`read_url ${sanitiseForPrompt(target, 200)}`, [`okunamadı: ${describeFailure(error)}`]);
      }
    }),
  );
  return [...heldBlocks, ...read];
}

/** The step's searches and reads, with one sources card for both. */
export async function runWeb(
  ctx: ToolContext,
  step: Pick<AssistantStep, 'webSearches' | 'urlReads'>,
  done: Set<string>,
  allow: ((url: string) => boolean) | null = null,
): Promise<string[]> {
  if (step.webSearches.length === 0 && step.urlReads.length === 0) return [];
  const card: WebSourcesCard = { type: 'web_sources', id: ctx.answer.nextCardId('web'), queries: [], sources: [], notes: [] };
  const blocks = [
    ...(await runWebSearches(ctx, step.webSearches, done, card)),
    ...(await runUrlReads(ctx, step.urlReads, done, card, allow)),
  ];
  if (card.sources.length > 0 || card.notes.length > 0) {
    card.notes = card.notes.slice(0, 10);
    ctx.answer.addCard(card);
  }
  return blocks;
}
