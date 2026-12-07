// Pure domain rules for Faz 3a:
//   - 3.3 study attempt scoring (`computeAttemptTotals`: out_of_scope deducts from
//     inScopeMax; blank earns 0 and never enters error tags or mistake suggestions)
//   - 3.3 weak_spots error-tag telemetry formatting (`formatWeakSpotTagLines`)
//   - 3.4 mistake-book similarity detection (`findSimilarMistakes`, Turkish-folded)
import {
  MISTAKE_TAG_LABELS,
  MISTAKE_TAGS,
  type MistakeTag,
} from '../contracts/assistant.contract.ts';
import { foldTr } from './note-links.ts';

export type AttemptItemStatus = 'correct' | 'partial' | 'wrong' | 'blank' | 'out_of_scope';

export interface AttemptCalcItem {
  questionId: string;
  topicId?: string | null;
  patternCode?: string | null;
  points: number;
  maxPoints: number;
  status: AttemptItemStatus;
  followThrough?: boolean;
  tags?: readonly MistakeTag[];
  note?: string | null;
}

export interface AttemptGroupSummary {
  got: number;
  max: number;
  inScopeMax: number;
  count: number;
  blankCount: number;
  outOfScopeCount: number;
}

export interface AttemptMistakeCandidate {
  questionId: string;
  topicId: string | null;
  tags: MistakeTag[];
  note: string | null;
}

export interface AttemptTotals {
  got: number;
  max: number;
  inScopeMax: number;
  percent: number | null;
  blankCount: number;
  outOfScopeCount: number;
  byTag: Record<MistakeTag, number>;
  byTopic: (AttemptGroupSummary & { topicId: string })[];
  byPattern: (AttemptGroupSummary & { patternCode: string })[];
  mistakeCandidates: AttemptMistakeCandidate[];
}

export const roundPoints = (value: number): number => Math.round(value * 100) / 100;

/**
 * Computes exact attempt totals (SARTNAME §3.3):
 * - `out_of_scope` items are excluded from `inScopeMax` and score 0.
 * - `blank` items stay in `inScopeMax`, score 0, and are NEVER counted as error
 *   tags or mistake-book candidates.
 * - Error tags (`C/M/S/T/A`) are tallied across non-blank, in-scope items.
 */
export function computeAttemptTotals(items: readonly AttemptCalcItem[]): AttemptTotals {
  let got = 0;
  let max = 0;
  let inScopeMax = 0;
  let blankCount = 0;
  let outOfScopeCount = 0;

  const byTag: Record<MistakeTag, number> = { C: 0, M: 0, S: 0, T: 0, A: 0 };
  const topicMap = new Map<string, AttemptGroupSummary>();
  const patternMap = new Map<string, AttemptGroupSummary>();
  const mistakeCandidates: AttemptMistakeCandidate[] = [];

  const touchGroup = (
    map: Map<string, AttemptGroupSummary>,
    key: string,
    earned: number,
    itemMax: number,
    inScope: number,
    isBlank: boolean,
    isOutOfScope: boolean,
  ) => {
    const cur = map.get(key) ?? { got: 0, max: 0, inScopeMax: 0, count: 0, blankCount: 0, outOfScopeCount: 0 };
    cur.got = roundPoints(cur.got + earned);
    cur.max = roundPoints(cur.max + itemMax);
    cur.inScopeMax = roundPoints(cur.inScopeMax + inScope);
    cur.count += 1;
    if (isBlank) cur.blankCount += 1;
    if (isOutOfScope) cur.outOfScopeCount += 1;
    map.set(key, cur);
  };

  for (const item of items) {
    const isOutOfScope = item.status === 'out_of_scope';
    const isBlank = item.status === 'blank';
    const itemMax = roundPoints(Math.max(0, item.maxPoints));
    const earned = isOutOfScope || isBlank ? 0 : roundPoints(Math.max(0, item.points));
    const itemInScope = isOutOfScope ? 0 : itemMax;

    got = roundPoints(got + earned);
    max = roundPoints(max + itemMax);
    inScopeMax = roundPoints(inScopeMax + itemInScope);
    if (isBlank) blankCount += 1;
    if (isOutOfScope) outOfScopeCount += 1;

    const cleanTags = isBlank || isOutOfScope ? [] : [...new Set(item.tags ?? [])];
    for (const tag of cleanTags) {
      byTag[tag] += 1;
    }

    if (item.topicId) {
      touchGroup(topicMap, item.topicId, earned, itemMax, itemInScope, isBlank, isOutOfScope);
    }
    if (item.patternCode) {
      touchGroup(patternMap, item.patternCode, earned, itemMax, itemInScope, isBlank, isOutOfScope);
    }

    if (item.status === 'wrong' || item.status === 'partial') {
      mistakeCandidates.push({
        questionId: item.questionId,
        topicId: item.topicId ?? null,
        tags: cleanTags,
        note: item.note ?? null,
      });
    }
  }

  const percent = inScopeMax > 0 ? Math.round((got / inScopeMax) * 1000) / 10 : null;
  return {
    got,
    max,
    inScopeMax,
    percent,
    blankCount,
    outOfScopeCount,
    byTag,
    byTopic: [...topicMap.entries()].map(([topicId, stats]) => ({ topicId, ...stats })),
    byPattern: [...patternMap.entries()].map(([patternCode, stats]) => ({ patternCode, ...stats })),
    mistakeCandidates,
  };
}

/** Formats non-zero tag counts for `weak_spots` telemetry (e.g. "S (işaret/birim): son 14 günde 5 kez"). */
export function formatWeakSpotTagLines(
  counts: Partial<Record<MistakeTag, number>>,
  days: number,
): string[] {
  return MISTAKE_TAGS
    .map((tag) => ({ tag, count: counts[tag] ?? 0 }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((entry) => `${entry.tag} (${MISTAKE_TAG_LABELS[entry.tag]}): son ${days} günde ${entry.count} kez`);
}

function normalizeQuestionKey(raw: string): string {
  return foldTr(raw).replace(/[^a-z0-9]/g, '');
}

function numericQuestionKey(raw: string): string | null {
  const match = /^(?:q|s|soru|question)?0*(\d+)$/i.exec(raw.trim());
  return match ? match[1]! : null;
}

export interface DefaultQuestionSource {
  id: string;
  points: number;
  topicId?: string | null;
  pattern?: string | null;
}

/**
 * Resolves default question metadata (`points`, `topicId`, `pattern`) from either
 * a structured document's questions or an exam's `point_table`, matching first by
 * normalized label (e.g. "Q1" ↔ "q1" ↔ "1") and then by positional index.
 */
export function matchDefaultQuestion(
  questionId: string,
  index: number,
  docQuestions: readonly DefaultQuestionSource[],
  pointTable: readonly { label: string; points: number }[],
): { maxPoints: number | null; topicId: string | null; pattern: string | null } {
  const norm = normalizeQuestionKey(questionId);
  const num = numericQuestionKey(questionId);

  const matchIn = <T>(list: readonly T[], labelOf: (item: T) => string): T | null => {
    const exact = list.find((item) => normalizeQuestionKey(labelOf(item)) === norm);
    if (exact) return exact;
    if (num !== null) {
      const byNum = list.find((item) => numericQuestionKey(labelOf(item)) === num);
      if (byNum) return byNum;
    }
    return index >= 0 && index < list.length ? list[index]! : null;
  };

  const docMatch = docQuestions.length > 0 ? matchIn(docQuestions, (q) => q.id) : null;
  const examMatch = pointTable.length > 0 ? matchIn(pointTable, (entry) => entry.label) : null;
  return {
    maxPoints: docMatch?.points ?? examMatch?.points ?? null,
    topicId: docMatch?.topicId ?? null,
    pattern: docMatch?.pattern ?? null,
  };
}

// ---------------------------------------------------------------------------
// 3.4 Mistake-book similarity detection (Turkish-folded token & stem overlap)
// ---------------------------------------------------------------------------
const TR_STOP_WORDS = new Set([
  'bir',
  'ile',
  'icin',
  'veya',
  'gibi',
  'olan',
  'olarak',
  'ama',
  'fakat',
  'daha',
  'cok',
  'kadar',
  'sonra',
  'once',
  'tum',
  'her',
  'bu',
  'su',
  'de',
  'da',
  've',
  'ya',
  'ki',
  'ne',
  'mi',
  'mu',
  'var',
  'yok',
  'hata',
  'hatasi',
  'yanlis',
]);

/** Extracts folded, lightly stemmed content tokens for Turkish/English mistake comparison. */
export function normalizeMistakeTokens(text: string): string[] {
  const folded = foldTr(text).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!folded) return [];
  const out = new Set<string>();
  for (const raw of folded.split(/\s+/)) {
    if (raw.length < 2 || TR_STOP_WORDS.has(raw)) continue;
    // Light 5-char stem for longer words so Turkish suffixes ("işaretini" / "işaret") still meet.
    out.add(raw.length >= 6 ? raw.slice(0, 5) : raw);
  }
  return [...out];
}

export interface MistakeCompareCandidate {
  id: string;
  topicId: string;
  body: string;
  resolvedAt?: string | null;
}

export interface SimilarMistakeMatch {
  id: string;
  body: string;
  resolvedAt: string | null;
  score: number;
}

/**
 * Finds existing mistake-book entries (open or resolved) on the same topic whose
 * text significantly overlaps a candidate mistake body, warning the caller so
 * they can add `evidence` / reopen instead of creating duplicates.
 */
export function findSimilarMistakes(
  topicId: string,
  body: string,
  existing: readonly MistakeCompareCandidate[],
  options: { excludeId?: string; minJaccard?: number; minOverlap?: number; limit?: number } = {},
): SimilarMistakeMatch[] {
  const minJaccard = options.minJaccard ?? 0.35;
  const minOverlap = options.minOverlap ?? 0.55;
  const limit = options.limit ?? 5;

  const queryFolded = foldTr(body).replace(/\s+/g, ' ').trim();
  const queryTokens = normalizeMistakeTokens(body);
  if (!queryFolded || queryTokens.length === 0) return [];
  const querySet = new Set(queryTokens);

  const matches: SimilarMistakeMatch[] = [];
  for (const row of existing) {
    if (row.topicId !== topicId) continue;
    if (options.excludeId && row.id === options.excludeId) continue;

    const rowFolded = foldTr(row.body).replace(/\s+/g, ' ').trim();
    if (!rowFolded) continue;

    if (rowFolded === queryFolded) {
      matches.push({ id: row.id, body: row.body, resolvedAt: row.resolvedAt ?? null, score: 1 });
      continue;
    }

    const rowTokens = normalizeMistakeTokens(row.body);
    if (rowTokens.length === 0) continue;
    const rowSet = new Set(rowTokens);

    let shared = 0;
    for (const token of querySet) {
      if (rowSet.has(token)) shared += 1;
    }
    if (shared === 0) continue;

    const minSize = Math.min(querySet.size, rowSet.size);
    const unionSize = querySet.size + rowSet.size - shared;
    const jaccard = unionSize > 0 ? shared / unionSize : 0;
    const overlap = minSize > 0 ? shared / minSize : 0;

    // Require at least 2 shared tokens unless both texts are single-token entries.
    const enoughShared = shared >= 2 || (minSize === 1 && shared === 1 && jaccard >= 0.5);
    if (enoughShared && (jaccard >= minJaccard || overlap >= minOverlap)) {
      matches.push({
        id: row.id,
        body: row.body,
        resolvedAt: row.resolvedAt ?? null,
        score: Math.round(Math.max(jaccard, overlap) * 100) / 100,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}
