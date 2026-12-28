// Mistake-book entries as cards.
//
// Each entry is screened in code first (closed, already a card, or plainly
// vague: "İntegralde zorlandım" without a correction), then the rest go to
// one writer call as H1, H2… The writer judges each again and writes a
// trap_correction card (or a cloze_boundary one); what it judges too vague is
// marked so (card_eligible = false) and never asked again until the student
// rewrites the entry. The student's sentence stays on the card as their note,
// never as its question.
import {
  type CardWriterMistakesResponse,
  MAX_MISTAKE_CARDS_PER_CALL,
} from '../_shared/contracts/cards.contract.ts';
import type { EngineeringCardsDraft } from '../_shared/contracts/cards.contract.ts';
import type { TablesInsert } from '../_shared/database.types.ts';
import { mistakeCardGate } from '../_shared/domain/mistake-quality.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { HttpError } from '../_shared/errors.ts';
import { requireModule } from '../_shared/preferences.ts';
import type { LlmProvider } from '../_shared/llm/provider.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import {
  type CleanEngineeringCard,
  cleanEngineeringCard,
  draftsFor,
  mistakesPrompt,
  writeEngineeringCards,
} from '../_shared/cards/engineering.ts';

/** Postgres' "undefined column": a database from before the card writer. */
const UNDEFINED_COLUMN = '42703';

export interface MistakeRow {
  id: string;
  topicId: string;
  body: string;
  concept: string | null;
  correction: string | null;
  resolved: boolean;
  /** The writer judged it too vague before (card_eligible = false). */
  judgedVague: boolean;
  topicTitle: string | null;
  courseLabel: string | null;
}

export type MistakeVerdict =
  | { kind: 'skip' }
  | { kind: 'has_card' }
  | { kind: 'vague' }
  | { kind: 'write'; ref: string };

/**
 * What each entry needs before any model is asked: H1, H2… only for the ones
 * worth writing. `trustVerdicts`: an entry the writer already judged too vague
 * is not asked again (a bulk "Karta çevir"); a single entry always is.
 */
export function screenMistakes(rows: readonly MistakeRow[], withCard: ReadonlySet<string>, trustVerdicts = false): Map<string, MistakeVerdict> {
  const verdicts = new Map<string, MistakeVerdict>();
  let next = 0;
  for (const row of rows) {
    if (row.resolved) verdicts.set(row.id, { kind: 'skip' });
    else if (withCard.has(row.id)) verdicts.set(row.id, { kind: 'has_card' });
    else if (mistakeCardGate(row) === 'vague' || (trustVerdicts && row.judgedVague)) verdicts.set(row.id, { kind: 'vague' });
    else verdicts.set(row.id, { kind: 'write', ref: `H${++next}` });
  }
  return verdicts;
}

/** The writer's card for an entry, checked; null when it judged the entry vague or wrote nothing usable. */
export function cardForMistake(drafts: EngineeringCardsDraft['cards'], ref: string, row: MistakeRow): CleanEngineeringCard | null | undefined {
  const mine = draftsFor(drafts, ref);
  if (mine.length === 0) return undefined;
  for (const draft of mine) {
    const card = cleanEngineeringCard(draft, {
      allowed: ['trap_correction', 'cloze_boundary'],
      studentSentence: row.body,
      notAnswers: [row.topicTitle, row.concept],
    });
    if (card) return card;
  }
  return null;
}

export interface MistakeDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  llm: () => LlmProvider;
}

async function autoCardsOn(service: TypedClient, userId: string): Promise<boolean> {
  const { data, error } = await service.from('profiles').select('cards_from_mistakes, hidden_modules').eq('id', userId).maybeSingle();
  if (error) return false;
  // With Kartlar turned off nothing is written for it, whatever the switch says.
  return (data?.cards_from_mistakes ?? false) && isModuleOpen(data?.hidden_modules ?? [], 'cards');
}

async function pendingCount(user: TypedClient): Promise<number> {
  const { count } = await user.from('topic_mistakes').select('id', { count: 'exact', head: true }).not('card_pending_since', 'is', null);
  return count ?? 0;
}

/**
 * The entries named (the student's "Karta çevir"), or the ones "Otomatik
 * kart" left waiting — at most a dozen a call; the page asks again for more.
 */
export async function writeMistakeCards(deps: MistakeDeps, mistakeIds: readonly string[] | undefined): Promise<CardWriterMistakesResponse> {
  const pending = mistakeIds === undefined;
  if (pending && !(await autoCardsOn(deps.service, deps.userId))) {
    // The switch went off while entries waited: they wait no more.
    await deps.service.from('topic_mistakes').update({ card_pending_since: null }).eq('user_id', deps.userId).not('card_pending_since', 'is', null);
    return { made: 0, vague: 0, skipped: 0, pendingLeft: 0, note: '"Otomatik kart" kapalı.' };
  }
  // "Karta çevir" by name, with Kartlar turned off: said, never written.
  if (!pending) await requireModule(deps.service, deps.userId, 'cards');

  let query = deps.user
    .from('topic_mistakes')
    .select(
      'id, topic_id, body, concept, correction, resolved_at, card_eligible, topic:topics!topic_mistakes_topic_fk(title, course:courses!topics_course_fk(name, code))',
    );
  query = pending
    ? query.not('card_pending_since', 'is', null).order('card_pending_since', { ascending: true }).limit(MAX_MISTAKE_CARDS_PER_CALL)
    : query.in('id', [...mistakeIds]);
  const { data, error } = await query;
  if (error) {
    if (error.code === UNDEFINED_COLUMN) throw new HttpError('bad_request', 'Bu özellik için veritabanı güncellemesi gerekiyor (supabase db push).');
    throw new HttpError('internal', 'Database error during load mistakes.', { cause: error });
  }
  const rows: MistakeRow[] = data.map((row) => ({
    id: row.id,
    topicId: row.topic_id,
    body: row.body,
    concept: row.concept,
    correction: row.correction,
    resolved: row.resolved_at !== null,
    judgedVague: row.card_eligible === false,
    topicTitle: row.topic?.title ?? null,
    courseLabel: row.topic?.course ? (row.topic.course.code ?? row.topic.course.name) : null,
  }));
  if (rows.length === 0) return { made: 0, vague: 0, skipped: 0, pendingLeft: pending ? 0 : await pendingCount(deps.user), note: null };

  const { data: cards, error: cardsError } = await deps.user.from('cards').select('mistake_id').in('mistake_id', rows.map((row) => row.id));
  if (cardsError) throw new HttpError('internal', 'Database error during load mistake cards.', { cause: cardsError });
  const withCard = new Set(cards.flatMap((card) => (card.mistake_id ? [card.mistake_id] : [])));
  const verdicts = screenMistakes(rows, withCard, !pending && rows.length > 1);

  const toWrite = rows.flatMap((row) => {
    const verdict = verdicts.get(row.id);
    return verdict?.kind === 'write' ? [{ row, ref: verdict.ref }] : [];
  });
  const made: { row: MistakeRow; card: CleanEngineeringCard }[] = [];
  const vague = new Set(rows.filter((row) => verdicts.get(row.id)?.kind === 'vague').map((row) => row.id));
  const unwritten = new Set<string>();

  if (toWrite.length > 0) {
    const draft = await writeEngineeringCards(
      deps.llm(),
      mistakesPrompt(
        toWrite.map(({ row, ref }) => ({
          ref,
          place: [row.courseLabel, row.topicTitle].filter(Boolean).join(' › ') || 'Ders',
          body: row.body,
          concept: row.concept,
          correction: row.correction,
        })),
      ),
    );
    for (const { row, ref } of toWrite) {
      const card = cardForMistake(draft.cards, ref, row);
      if (card === undefined) unwritten.add(row.id);
      else if (card === null) vague.add(row.id);
      else made.push({ row, card });
    }
  }

  let madeCount = 0;
  if (made.length > 0) {
    const insert = made.map(({ row, card }): TablesInsert<'cards'> => ({
      user_id: deps.userId,
      topic_id: row.topicId,
      kind: card.kind,
      card_type: card.cardType,
      front: card.front,
      back: card.back,
      extra: card.extra,
      student_note: row.body.slice(0, 600),
      cloze_index: card.kind === 'cloze' ? 1 : null,
      source: 'mistake',
      source_key: `mistake:${row.id}`,
      mistake_id: row.id,
      status: 'active',
    }));
    const { data: inserted, error: insertError } = await deps.service
      .from('cards')
      .upsert(insert, { onConflict: 'user_id,source_key', ignoreDuplicates: true })
      .select('id');
    if (insertError) throw new HttpError('internal', 'Database error during save mistake cards.', { cause: insertError });
    madeCount = inserted.length;
  }

  // Each entry says how it went: a card (or one already), too vague, or — not written this time — still waiting.
  const done = [...made.map(({ row }) => row.id), ...rows.filter((row) => withCard.has(row.id)).map((row) => row.id)];
  const marks: PromiseLike<{ error: { message: string } | null }>[] = [];
  if (done.length > 0) {
    marks.push(deps.service.from('topic_mistakes').update({ card_eligible: true, card_pending_since: null }).eq('user_id', deps.userId).in('id', done));
  }
  if (vague.size > 0) {
    marks.push(deps.service.from('topic_mistakes').update({ card_eligible: false, card_pending_since: null }).eq('user_id', deps.userId).in('id', [...vague]));
  }
  const closed = rows.filter((row) => row.resolved).map((row) => row.id);
  if (closed.length > 0) {
    marks.push(deps.service.from('topic_mistakes').update({ card_pending_since: null }).eq('user_id', deps.userId).in('id', closed));
  }
  for (const { error: markError } of await Promise.all(marks)) {
    // A mark that did not land asks again later; the card itself is not made twice (source_key).
    if (markError) console.warn(JSON.stringify({ event: 'mistake_card_mark_failed', message: markError.message }));
  }

  const skipped = rows.filter((row) => {
    const kind = verdicts.get(row.id)?.kind;
    return kind === 'skip' || kind === 'has_card';
  }).length;
  return {
    made: madeCount,
    vague: vague.size,
    skipped,
    pendingLeft: await pendingCount(deps.user),
    note:
      unwritten.size > 0
        ? `${unwritten.size} madde için kart yazılamadı; ${pending ? 'biraz sonra tekrar denenecek' : 'tekrar dene'}.`
        : vague.size > 0 && madeCount === 0
          ? 'Maddeler neyin yanlış gittiğini söylemiyor; "Doğrusu"nu yazarsan karta dönüşebilir.'
          : null,
  };
}
