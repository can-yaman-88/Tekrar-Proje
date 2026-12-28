// Autonomous Claude tools (Faz 2b · Bölüm 6: 6.1–6.5):
//   6.1 changes_since        — study-side change history since ISO timestamp or "last_claude_session"
//   6.2 list_pending_cards   — unpressed proposals, previews, draft cards & pending school updates
//   6.3 ask_student, list_student_answers — async questions (Y<8hex>) + optional Expo push if push_tokens exist
//   6.4 list_handoffs, update_handoff     — persistent handoff queue (paired with updated open_handoff in tools.ts)
//   6.5 set_board, get_board              — single pinned Claude board with section merge & version history
import { z } from 'zod';
import {
  CHANGE_EVENT_ACTORS,
  CHANGE_EVENT_KINDS,
  type ChangeEventActor,
  type ChangeEventKind,
} from '../_shared/change-events.ts';
import { AssistantCardSchema, parseEach } from '../_shared/contracts/assistant.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import { APP, APP_NAME } from '../_shared/domain/app-name.ts';
import { proposalAgeHours } from '../_shared/domain/card-rebase.ts';
import { normaliseHandoffCode } from '../_shared/domain/outside-ai.ts';
import { runInBackground } from '../_shared/http.ts';
import { isModuleOpen } from '../_shared/domain/modules.ts';
import { McpToolError } from './errors.ts';
import { PENDING_KIND_MODULE } from './modules.ts';
import {
  codeOf,
  createDbCodeResolver,
  isMasCode,
  isSchoolCode,
  parsePermanentCode,
  PermanentHandles,
  type PermanentCodePrefix,
  PERMANENT_CODE_PREFIXES,
} from './permanent-handles.ts';
import type { HandoffRow } from './store.ts';
import { basePlan, requestIdField, tool, type ToolDef } from './tool-def.ts';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const VALID_PREFIX_SET = new Set<string>(PERMANENT_CODE_PREFIXES);

// ---------------------------------------------------------------------------
// 6.1 changes_since — pure formatting helpers + tool
// ---------------------------------------------------------------------------
export interface RawChangeEventRow {
  at: string;
  actor: string;
  kind: string;
  summary: string;
  row_refs: unknown;
  card_ref: string | null;
}

export interface FormattedChangeEvent {
  at: string;
  actor: ChangeEventActor;
  kind: ChangeEventKind;
  summary: string;
  rows: string[];
  card?: string;
}

function formatRowRefEntry(entry: unknown): string | null {
  if (typeof entry === 'string') {
    const clean = entry.trim();
    return clean || null;
  }
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const obj = entry as { prefix?: unknown; id?: unknown };
  if (typeof obj.prefix !== 'string' || typeof obj.id !== 'string') return null;
  const prefix = obj.prefix.toUpperCase();
  if (VALID_PREFIX_SET.has(prefix)) {
    return codeOf(prefix as PermanentCodePrefix, obj.id);
  }
  if (prefix === 'U') {
    return `U${obj.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`;
  }
  return `${prefix}${obj.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`;
}

export function formatChangeEventRows(rows: readonly RawChangeEventRow[]): FormattedChangeEvent[] {
  return rows.map((row) => {
    const refs = Array.isArray(row.row_refs)
      ? row.row_refs.map(formatRowRefEntry).filter((code): code is string => code !== null)
      : [];
    const uniqueRows = [...new Set(refs)];
    return {
      at: row.at,
      actor: (CHANGE_EVENT_ACTORS.find((a) => a === row.actor) ?? 'system') as ChangeEventActor,
      kind: (CHANGE_EVENT_KINDS.find((k) => k === row.kind) ?? 'task_added') as ChangeEventKind,
      summary: row.summary,
      rows: uniqueRows,
      ...(row.card_ref ? { card: row.card_ref } : {}),
    };
  });
}

const changesSince = tool({
  name: 'changes_since',
  description:
    'Read meaningful study-side changes recorded since an ISO-8601 timestamp or since "last_claude_session" ' +
    '(the start of the previous Claude session recorded with begin_session, chat or scheduled). Filters optionally by ' +
    'actor (student, claude_chat, claude_scheduled, tekrar_assistant, system) and event kinds (task_completed, task_moved, ' +
    'task_added, task_removed, card_applied, card_dismissed, card_undone, note_edited, exam_changed, quiz_finished, ' +
    'mistake_changed, study_time_logged, checkin_submitted). Use this at the start of a session to see what the student ' +
    'applied, edited or completed while you were away. Do NOT use this to read current task lists (use get_state).',
  input: z.object({
    since: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe('ISO-8601 timestamp (e.g. "2026-12-04T08:00:00Z") or "last_claude_session".'),
    actor: z
      .array(z.enum(CHANGE_EVENT_ACTORS))
      .max(5)
      .optional()
      .describe('Filter by one or more actors (e.g. ["student"]).'),
    kinds: z
      .array(z.enum(CHANGE_EVENT_KINDS))
      .max(13)
      .optional()
      .describe('Filter by one or more event kinds (e.g. ["card_applied", "task_completed"]).'),
    limit: z.number().int().min(1).max(200).optional().default(50).describe('Maximum events to return (default 50, max 200).'),
  }),
  annotations: { title: 'Değişiklik geçmişi', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Değişiklik geçmişini okudu'), light: true }),
  async run(scope, args) {
    const { service, userId, store, session } = scope.deps;
    let resolvedSince: string | null = null;
    let sinceNote = '';

    if (args.since === 'last_claude_session') {
      const prev = await store.lastClaudeSession(session.id);
      if (prev) {
        resolvedSince = prev.at;
        sinceNote = `önceki oturumdan (${prev.kind}${prev.label ? ` "${prev.label}"` : ''}, ${prev.at}) itibaren`;
      } else {
        sinceNote = 'önceki Claude oturumu kaydı bulunmadığından mevcut geçmişten';
      }
    } else {
      const parsed = Date.parse(args.since);
      if (!Number.isFinite(parsed)) {
        throw new McpToolError(
          'INVALID_PARAMS',
          `since geçerli bir ISO tarih/saat ya da "last_claude_session" olmalı ("${args.since}").`,
          { details: { field: 'since', value: args.since } },
        );
      }
      resolvedSince = new Date(parsed).toISOString();
      sinceNote = `${resolvedSince} tarihinden itibaren`;
    }

    let query = service
      .from('change_events')
      .select('at, actor, kind, summary, row_refs, card_ref')
      .eq('user_id', userId);

    if (resolvedSince) query = query.gte('at', resolvedSince);
    if (args.actor && args.actor.length > 0) query = query.in('actor', args.actor);
    if (args.kinds && args.kinds.length > 0) query = query.in('kind', args.kinds);

    const { data, error } = await query
      .order('at', { ascending: false })
      .order('id', { ascending: false })
      .limit(args.limit);

    if (error) {
      throw new McpToolError('INTERNAL_ERROR', 'Değişiklik geçmişi okunamadı.', { retryable: true, cause: error });
    }

    const events = formatChangeEventRows(data ?? []);
    if (events.length === 0) {
      return {
        text: `${sinceNote} eşleşen bir değişiklik kaydı yok.`,
        structured: { since: resolvedSince, events: [] },
      };
    }

    const lines = events.map((ev) => {
      const refsText = ev.rows.length > 0 ? ` [${ev.rows.join(', ')}]` : '';
      const cardText = ev.card ? ` (kart: ${ev.card})` : '';
      return `- ${ev.at} · ${ev.actor} · ${ev.kind} — ${ev.summary}${refsText}${cardText}`;
    });
    return {
      text: [`${sinceNote} ${events.length} değişiklik:`, ...lines].join('\n'),
      structured: { since: resolvedSince, events },
    };
  },
});

// ---------------------------------------------------------------------------
// 6.2 list_pending_cards — pure filter + tool
// ---------------------------------------------------------------------------
export const PENDING_CARD_KINDS = ['plan', 'changes', 'cards', 'mistakes', 'school'] as const;
export type PendingCardKind = (typeof PENDING_CARD_KINDS)[number];

export interface PendingCardCandidate {
  card: string;
  kind: PendingCardKind;
  label: string;
  createdAt: string;
  actor: ChangeEventActor;
}

export interface PendingCardItem extends PendingCardCandidate {
  ageHours: number;
  expiresAt: null;
}

/** Who left a card: what its answer says, else what its thread tells (rows from before outside_actor). */
export function cardActorOf(outsideActor: string | null, threadActor: ChangeEventActor | undefined): ChangeEventActor {
  if (outsideActor === 'claude_chat' || outsideActor === 'claude_scheduled') return outsideActor;
  return threadActor ?? 'tekrar_assistant';
}

export function filterPendingCards(
  candidates: readonly PendingCardCandidate[],
  options: { kind?: PendingCardKind; olderThanHours?: number; nowMs?: number } = {},
): PendingCardItem[] {
  const nowMs = options.nowMs ?? Date.now();
  return candidates
    .map((item): PendingCardItem => ({
      ...item,
      ageHours: proposalAgeHours(item.createdAt, nowMs),
      expiresAt: null,
    }))
    .filter((item) => {
      if (options.kind && item.kind !== options.kind) return false;
      if (options.olderThanHours !== undefined && item.ageHours < options.olderThanHours) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const listPendingCards = tool({
  name: 'list_pending_cards',
  description:
    'List every pending proposal, plan preview, draft flashcard batch and pending school update that the student has not ' +
    'applied or dismissed yet. Cards never expire; each item includes its age in hours (`ageHours`) and `expiresAt: null`. ' +
    'Optionally filter by kind ("plan" | "changes" | "cards" | "mistakes" | "school") or minimum age (`olderThanHours`). ' +
    'Use this to follow up on unanswered proposals or pass a card reference to press_card_button when the student asks.',
  input: z.object({
    kind: z
      .enum(PENDING_CARD_KINDS)
      .optional()
      .describe('Filter by card category: plan, changes, cards, mistakes or school.'),
    olderThanHours: z
      .number()
      .min(0)
      .max(24 * 365)
      .optional()
      .describe('Only return pending items at least this many hours old.'),
  }),
  annotations: { title: 'Bekleyen kartlar', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Bekleyen kartları listeledi'), light: true }),
  async run(scope, args) {
    const { service, userId } = scope.deps;
    // A closed part's proposals are not brought up (asked for by kind: MODULE_CLOSED, modules.ts).
    const listed = PENDING_CARD_KINDS.filter((kind) => {
      const part = PENDING_KIND_MODULE[kind];
      return (!args.kind || args.kind === kind) && (part === undefined || isModuleOpen(scope.deps.preferences.hiddenModules, part));
    });
    const needMessages = listed.some((kind) => kind !== 'school');
    const needSchool = listed.includes('school');
    const needDraftCards = listed.includes('cards');

    const [msgRes, schoolRes, draftRes] = await Promise.all([
      needMessages
        ? service
            .from('assistant_messages')
            .select('id, thread_id, cards, created_at, usage, outside_actor')
            .eq('user_id', userId)
            .eq('role', 'assistant')
            .order('created_at', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [], error: null }),
      needSchool
        ? service
            .from('lms_events')
            .select('id, title, created_at')
            .eq('user_id', userId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
      needDraftCards
        ? service
            .from('cards')
            .select('id, front, source, created_at')
            .eq('user_id', userId)
            .eq('status', 'draft')
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (msgRes.error) {
      throw new McpToolError('INTERNAL_ERROR', 'Bekleyen asistan kartları okunamadı.', { retryable: true, cause: msgRes.error });
    }
    if (schoolRes.error) {
      throw new McpToolError('INTERNAL_ERROR', 'Bekleyen okul güncellemeleri okunamadı.', { retryable: true, cause: schoolRes.error });
    }
    if (draftRes.error) {
      throw new McpToolError('INTERNAL_ERROR', 'Taslak kartlar okunamadı.', { retryable: true, cause: draftRes.error });
    }

    const messageRows = (msgRes.data ?? []).filter((row) => Array.isArray(row.cards) && row.cards.length > 0);
    const threadIds = [...new Set(messageRows.map((row) => row.thread_id))];
    const threadActorMap = new Map<string, ChangeEventActor>();

    if (threadIds.length > 0) {
      const [threadsRes, sessionsRes] = await Promise.all([
        service.from('assistant_threads').select('id, outside_client').eq('user_id', userId).in('id', threadIds),
        service
          .from('mcp_sessions')
          .select('thread_id, actor_kind')
          .eq('user_id', userId)
          .in('thread_id', threadIds)
          .order('last_seen_at', { ascending: false }),
      ]);
      const sessionActorByThread = new Map<string, ChangeEventActor>();
      for (const s of sessionsRes.data ?? []) {
        if (s.thread_id && !sessionActorByThread.has(s.thread_id)) {
          sessionActorByThread.set(s.thread_id, s.actor_kind === 'claude_scheduled' ? 'claude_scheduled' : 'claude_chat');
        }
      }
      for (const t of threadsRes.data ?? []) {
        if (sessionActorByThread.has(t.id)) {
          threadActorMap.set(t.id, sessionActorByThread.get(t.id)!);
        } else if (t.outside_client) {
          threadActorMap.set(t.id, 'claude_chat');
        } else {
          threadActorMap.set(t.id, 'tekrar_assistant');
        }
      }
    }

    const candidates: PendingCardCandidate[] = [];
    const coveredDraftCardIds = new Set<string>();

    for (const row of messageRows) {
      // An AI's chats and scheduled jobs share one thread: the answer says which wrote it; older rows ask the thread.
      const actor = cardActorOf(row.outside_actor, threadActorMap.get(row.thread_id));
      const cards = parseEach(AssistantCardSchema, row.cards);
      for (const card of cards) {
        if (card.type === 'plan_diff' && card.status === 'preview') {
          candidates.push({
            card: `${row.id}:${card.id}`,
            kind: 'plan',
            label: card.title,
            createdAt: row.created_at,
            actor,
          });
        } else if (card.type === 'change_set' && card.status === 'proposed') {
          candidates.push({
            card: `${row.id}:${card.id}`,
            kind: 'changes',
            label: card.label,
            createdAt: row.created_at,
            actor,
          });
        } else if (card.type === 'card_drafts' && card.status === 'draft') {
          for (const cid of card.cardIds) coveredDraftCardIds.add(cid);
          candidates.push({
            card: `${row.id}:${card.id}`,
            kind: 'cards',
            label: `${card.title} (${card.cardIds.length} taslak)`,
            createdAt: row.created_at,
            actor,
          });
        } else if (card.type === 'mistake_proposals' && card.status === 'proposed') {
          candidates.push({
            card: `${row.id}:${card.id}`,
            kind: 'mistakes',
            label: `${card.title} (${card.items.length} öneri)`,
            createdAt: row.created_at,
            actor,
          });
        }
      }
    }

    for (const ev of schoolRes.data ?? []) {
      candidates.push({
        card: `U${ev.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`,
        kind: 'school',
        label: ev.title,
        createdAt: ev.created_at,
        actor: 'system',
      });
    }

    for (const draft of draftRes.data ?? []) {
      if (coveredDraftCardIds.has(draft.id)) continue;
      candidates.push({
        card: codeOf('C', draft.id),
        kind: 'cards',
        label: draft.front.replace(/\s+/g, ' ').trim().slice(0, 100) || 'Taslak kart',
        createdAt: draft.created_at,
        actor: draft.source === 'assistant' ? 'tekrar_assistant' : 'system',
      });
    }

    const open: ReadonlySet<PendingCardKind> = new Set(listed);
    const items = filterPendingCards(candidates.filter((item) => open.has(item.kind)), {
      kind: args.kind,
      olderThanHours: args.olderThanHours,
    });

    if (items.length === 0) {
      return {
        text: 'Bekleyen öneri veya onay kartı yok.',
        structured: { cards: [] },
      };
    }

    const lines = items.map(
      (item) => `- [${item.kind}] ${item.label} · ${item.ageHours} sa önce · ${item.actor} · kart: ${item.card}`,
    );
    return {
      text: [`${items.length} bekleyen kart:`, ...lines].join('\n'),
      structured: { cards: items },
    };
  },
});

// ---------------------------------------------------------------------------
// 6.3 ask_student & list_student_answers — Expo push helper + tools
// ---------------------------------------------------------------------------
export interface UrgentPushDeps {
  loadTokens: () => Promise<string[]>;
  loadExpoAccessToken: () => Promise<string | null>;
  fetchFn?: typeof fetch;
}

export interface UrgentPushResult {
  attempted: boolean;
  sent: number;
  skippedReason?: 'not_urgent' | 'no_tokens';
  error?: string;
}

/**
 * Sends an Expo Push notification for urgent student questions when `push_tokens`
 * exist (Kilitli Karar #7, matching `send_review_reminders` payload format).
 * When no tokens exist, makes zero HTTP requests and leaves notification to the web badge.
 */
export async function sendUrgentQuestionPush(
  deps: UrgentPushDeps,
  input: { questions: readonly { text: string; urgent?: boolean }[] },
): Promise<UrgentPushResult> {
  const urgent = input.questions.filter((q) => q.urgent === true);
  if (urgent.length === 0) {
    return { attempted: false, sent: 0, skippedReason: 'not_urgent' };
  }
  const tokens = [...new Set((await deps.loadTokens()).map((t) => t.trim()).filter(Boolean))];
  if (tokens.length === 0) {
    return { attempted: false, sent: 0, skippedReason: 'no_tokens' };
  }

  const firstText = urgent[0]!.text.replace(/\s+/g, ' ').trim();
  const bodyText =
    urgent.length === 1
      ? firstText.slice(0, 140)
      : `${firstText.slice(0, 110)} (+${urgent.length - 1} soru daha)`;

  const messages = tokens.map((token) => ({
    to: token,
    title: 'Claude soruyor',
    body: bodyText,
    sound: 'default',
    channelId: 'reminders',
    data: { route: '/' },
  }));

  try {
    const expoToken = await deps.loadExpoAccessToken().catch(() => null);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (expoToken && expoToken.trim().length > 0) {
      headers.Authorization = `Bearer ${expoToken.trim()}`;
    }
    const fetchImpl = deps.fetchFn ?? fetch;
    const response = await fetchImpl(EXPO_PUSH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(messages),
    });
    if (!response.ok) {
      return { attempted: true, sent: 0, error: `Expo push HTTP ${response.status}` };
    }
    return { attempted: true, sent: tokens.length };
  } catch (error) {
    return {
      attempted: true,
      sent: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function formatStudentAnswer(row: { answered_option: string | null; answer_text: string | null }): string | null {
  const opt = row.answered_option?.trim() || null;
  const txt = row.answer_text?.trim() || null;
  if (opt && txt) return `${opt} — ${txt}`;
  return opt ?? txt ?? null;
}

function normalizeQuestionRowCodes(rawRows: readonly string[] | undefined): string[] {
  if (!rawRows || rawRows.length === 0) return [];
  const out: string[] = [];
  for (const raw of rawRows) {
    const clean = raw.trim().replace(/^\[|\]$/g, '');
    if (!clean) continue;
    const parsed = parsePermanentCode(clean);
    const code = parsed ? parsed.normalized : isMasCode(clean) || isSchoolCode(clean) ? clean : clean;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

const askStudent = tool({
  name: 'ask_student',
  description:
    `Leave one or more async questions for the student in ${APP_NAME}'s "Claude soruyor" box on the Today screen (permanent ` +
    'handle Y<8hex>). Supports optional quick-reply choices (`options`), related row handles (`rows`), and `urgent: true` ' +
    '(sends an Expo push notification if the student has registered a phone push token, otherwise shows a badge only). ' +
    'Use this during scheduled jobs or when waiting on a student decision; read replies later with list_student_answers.',
  input: z.object({
    questions: z
      .array(
        z.object({
          text: z.string().trim().min(1).max(2000).describe('Question text in Turkish.'),
          options: z
            .array(z.string().trim().min(1).max(300))
            .max(12)
            .optional()
            .describe('Optional quick-reply options the student can tap (they can always type free text too).'),
          rows: z
            .array(z.string().trim().min(2).max(20))
            .max(20)
            .optional()
            .describe('Optional permanent row handles (T…, K…, S…, H…, N…) this question refers to.'),
          urgent: z
            .boolean()
            .optional()
            .default(false)
            .describe('true: highlight as urgent and send a phone push notification if push_tokens exist.'),
        }),
      )
      .min(1)
      .max(10),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Öğrenciye soru bırak', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, `Öğrenciye ${args.questions.length} soru bıraktı`, args.questions[0]?.text ?? ''),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { service, user, userId, session } = scope.deps;

    // Validate any permanent handles supplied in `rows` even though plan.light skips snapshot loading.
    const allRows = args.questions.flatMap((q) => q.rows ?? []);
    if (allRows.length > 0) {
      await new PermanentHandles().resolveArguments({ rows: allRows }, createDbCodeResolver(service, user, userId));
    }

    const toInsert = args.questions.map((q) => ({
      user_id: userId,
      text: q.text,
      options: (q.options ?? []) as unknown as Json,
      row_refs: normalizeQuestionRowCodes(q.rows) as unknown as Json,
      urgent: q.urgent ?? false,
      actor: session.actorKind,
    }));

    const { data: inserted, error } = await service
      .from('student_questions')
      .insert(toInsert)
      .select('id, text, options, row_refs, urgent, created_at');
    if (error || !inserted) {
      throw new McpToolError('INTERNAL_ERROR', 'Sorular kaydedilemedi.', { retryable: true, cause: error });
    }

    const ids = inserted.map((row) => codeOf('Y', row.id));
    let pushNotified = false;
    const hasUrgent = args.questions.some((q) => q.urgent);

    if (hasUrgent) {
      const { data: tokenRows } = await service.from('push_tokens').select('token').eq('user_id', userId);
      const tokens = (tokenRows ?? []).map((t) => t.token).filter(Boolean);
      if (tokens.length > 0) {
        pushNotified = true;
        runInBackground(
          sendUrgentQuestionPush(
            {
              loadTokens: () => Promise.resolve(tokens),
              loadExpoAccessToken: async () => {
                const { data: secret } = await service.rpc('read_expo_access_token');
                return typeof secret === 'string' ? secret : null;
              },
            },
            { questions: args.questions },
          ).then((res) => {
            if (res.error) console.warn(JSON.stringify({ event: 'urgent_question_push_failed', error: res.error }));
          }),
        );
      }
    }

    const lines = inserted.map(
      (row, idx) => `- [${ids[idx]}]${row.urgent ? ' (acil)' : ''} ${row.text}`,
    );
    return {
      text: [
        `${ids.length} soru ${APP.within} "Claude soruyor" kutusuna bırakıldı.${pushNotified ? ' Acil telefon bildirimi gönderildi.' : ''}`,
        ...lines,
      ].join('\n'),
      structured: {
        ids,
        pushNotified,
        questions: inserted.map((row, idx) => ({
          id: ids[idx]!,
          text: row.text,
          options: Array.isArray(row.options) ? row.options : [],
          rows: Array.isArray(row.row_refs) ? row.row_refs : [],
          urgent: row.urgent,
          createdAt: row.created_at,
        })),
      },
    };
  },
});

const listStudentAnswers = tool({
  name: 'list_student_answers',
  description:
    `Read questions left via ask_student and the student's answers from ${APP_NAME}. Filter by status ("answered" | "open" | ` +
    '"all", default "all") and optional `since` ISO timestamp or "last_claude_session". Returns permanent Y<8hex> ids, ' +
    'question text, options, answer and answeredAt.',
  input: z.object({
    since: z
      .string()
      .trim()
      .max(64)
      .optional()
      .describe('Optional ISO-8601 timestamp or "last_claude_session" to list recent questions/answers.'),
    status: z
      .enum(['answered', 'open', 'all'])
      .optional()
      .default('all')
      .describe('answered: only replied questions · open: waiting for student · all: both (default).'),
  }),
  annotations: { title: 'Öğrenci cevapları', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Öğrenci cevaplarını okudu'), light: true }),
  async run(scope, args) {
    const { service, userId, store, session } = scope.deps;
    let resolvedSince: string | null = null;
    if (args.since) {
      if (args.since === 'last_claude_session') {
        const prev = await store.lastClaudeSession(session.id);
        resolvedSince = prev?.at ?? null;
      } else {
        const parsed = Date.parse(args.since);
        if (!Number.isFinite(parsed)) {
          throw new McpToolError('INVALID_PARAMS', `since geçerli bir ISO tarih/saat değil ("${args.since}").`, {
            details: { field: 'since', value: args.since },
          });
        }
        resolvedSince = new Date(parsed).toISOString();
      }
    }

    let query = service
      .from('student_questions')
      .select('id, text, options, row_refs, urgent, answer_text, answered_option, answered_at, created_at, updated_at')
      .eq('user_id', userId);

    if (args.status === 'answered') {
      query = query.not('answered_at', 'is', null);
      if (resolvedSince) query = query.gte('answered_at', resolvedSince);
    } else if (args.status === 'open') {
      query = query.is('answered_at', null);
      if (resolvedSince) query = query.gte('created_at', resolvedSince);
    } else if (resolvedSince) {
      query = query.gte('updated_at', resolvedSince);
    }

    const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
    if (error) {
      throw new McpToolError('INTERNAL_ERROR', 'Öğrenci soruları okunamadı.', { retryable: true, cause: error });
    }

    const answers = (data ?? []).map((row) => {
      const options = Array.isArray(row.options) ? row.options.filter((x): x is string => typeof x === 'string') : [];
      const rows = Array.isArray(row.row_refs) ? row.row_refs.filter((x): x is string => typeof x === 'string') : [];
      const answer = formatStudentAnswer(row);
      return {
        id: codeOf('Y', row.id),
        text: row.text,
        ...(options.length > 0 ? { options } : {}),
        ...(rows.length > 0 ? { rows } : {}),
        urgent: row.urgent,
        answer,
        ...(row.answered_option ? { answeredOption: row.answered_option } : {}),
        ...(row.answer_text ? { answerText: row.answer_text } : {}),
        answeredAt: row.answered_at,
        createdAt: row.created_at,
      };
    });

    if (answers.length === 0) {
      return {
        text: 'Eşleşen öğrenci sorusu veya cevabı yok.',
        structured: { answers: [] },
      };
    }

    const lines = answers.map((a) =>
      a.answeredAt
        ? `- [${a.id}] "${a.text}" → Cevap (${a.answeredAt}): ${a.answer ?? ''}`
        : `- [${a.id}]${a.urgent ? ' (acil)' : ''} "${a.text}" → henüz cevaplanmadı`,
    );
    return {
      text: [`${answers.length} soru:`, ...lines].join('\n'),
      structured: { answers },
    };
  },
});

// ---------------------------------------------------------------------------
// 6.4 Handoff queue: list_handoffs & update_handoff
// ---------------------------------------------------------------------------
function formatHandoffSummary(row: HandoffRow) {
  return {
    code: row.code,
    status: row.status,
    request: row.request,
    needs: row.needs,
    threadId: row.threadId,
    claimedBy: row.claimedByLabel,
    claimedAt: row.claimedAt,
    doneSummary: row.doneSummary,
    doneAt: row.doneAt,
    createdAt: row.createdAt,
  };
}

const listHandoffs = tool({
  name: 'list_handoffs',
  description:
    `List the student's persistent ${APP_NAME} handoff queue (questions sent via "Dış yapay zekâyla çalış"). Optionally filter ` +
    'by status: "open" (unclaimed), "claimed" (opened by a session), "done" (completed with summary), or "all" (default). ' +
    'Handoffs never expire; call open_handoff(code) to read full context and update_handoff to mark done.',
  input: z.object({
    status: z.enum(['open', 'claimed', 'done', 'all']).optional().default('all'),
  }),
  annotations: { title: 'Devir kuyruğu', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Devir kuyruğunu listeledi'), light: true }),
  async run(scope, args) {
    const rows = await scope.deps.store.listHandoffs(args.status);
    const handoffs = rows.map(formatHandoffSummary);
    if (handoffs.length === 0) {
      return {
        text: args.status === 'all' ? 'Kayıtlı devir yok.' : `"${args.status}" durumunda devir yok.`,
        structured: { handoffs: [] },
      };
    }
    const lines = handoffs.map((h) => {
      const extra =
        h.status === 'done'
          ? ` · tamamlandı${h.doneSummary ? `: ${h.doneSummary.slice(0, 120)}` : ''}`
          : h.status === 'claimed'
            ? ` · açan: ${h.claimedBy ?? 'oturum'}`
            : ' · açık';
      return `- ${h.code} [${h.status}] ${h.request.replace(/\s+/g, ' ').slice(0, 120)}${extra}`;
    });
    return {
      text: [`${handoffs.length} devir:`, ...lines].join('\n'),
      structured: { handoffs },
    };
  },
});

const updateHandoff = tool({
  name: 'update_handoff',
  description:
    `Update a ${APP_NAME} handoff's queue status to "claimed" or "done" (with an optional Turkish summary shown in ${APP_NAME} as ` +
    '"Claude yanıtladı"). Call with status "done" and a concise summary once you finish answering a student\'s handoff.',
  input: z.object({
    code: z.string().trim().min(4).max(12).describe('The 6-letter handoff code (e.g. K7M2QX).'),
    status: z.enum(['claimed', 'done']).describe('claimed: mark in progress · done: mark answered with summary.'),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional()
      .describe(`Short Turkish summary of your answer, shown in ${APP_NAME} when status is "done".`),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Devri güncelle', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, `Devir ${args.code.toUpperCase()} → ${args.status === 'done' ? 'tamamlandı' : 'alındı'}`),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const code = normaliseHandoffCode(args.code);
    if (!code) {
      throw new McpToolError('INVALID_PARAMS', `"${args.code}" geçerli bir 6 harfli devir kodu değil.`, {
        details: { field: 'code', value: args.code },
      });
    }
    const label = scope.deps.session.actorLabel || scope.deps.connection.name;
    const updated = await scope.deps.store.updateHandoff(code, args.status, args.summary ?? null, label, scope.deps.session.id);
    const formatted = formatHandoffSummary(updated);
    return {
      text:
        args.status === 'done'
          ? `Devir ${updated.code} tamamlandı olarak işaretlendi.${updated.doneSummary ? ` Özet: ${updated.doneSummary}` : ''}`
          : `Devir ${updated.code} "${label}" tarafından alındı olarak işaretlendi.`,
      label: args.status === 'done' ? `Devir ${updated.code} yanıtlandı` : `Devir ${updated.code} alındı`,
      structured: { handoff: formatted },
    };
  },
});

// ---------------------------------------------------------------------------
// 6.5 Pinned Claude board: set_board & get_board
// ---------------------------------------------------------------------------
export const BoardSectionSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe('Stable section id (e.g. "today", "exams", "waiting_on_you", or a custom slug).'),
  title: z.string().trim().min(1).max(120).optional().describe('Optional Turkish section heading.'),
  markdown: z.string().max(50_000).describe('Section content in Markdown (LaTeX and [K…]/[T…] handles allowed).'),
});
export type BoardSection = z.infer<typeof BoardSectionSchema>;

export interface BoardState {
  markdown: string;
  sections: BoardSection[];
}

export function parseStoredSections(raw: unknown): BoardSection[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardSection[] = [];
  for (const item of raw) {
    const parsed = BoardSectionSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/**
 * Pure section-by-section merge for `set_board`:
 * - Updates matching section ids in place, appends unseen ids, preserves untouched sections.
 * - Uses caller's explicit `markdown` when supplied; otherwise synthesizes Markdown from merged sections.
 */
export function mergeBoardUpdate(
  current: BoardState,
  input: { markdown?: string; sections?: readonly BoardSection[] },
): BoardState {
  const mergedSections: BoardSection[] = current.sections.map((s) => ({ ...s }));
  if (input.sections && input.sections.length > 0) {
    for (const incoming of input.sections) {
      const idx = mergedSections.findIndex((s) => s.id === incoming.id);
      const clean: BoardSection = {
        id: incoming.id,
        ...(incoming.title ? { title: incoming.title } : idx >= 0 && mergedSections[idx]!.title ? { title: mergedSections[idx]!.title } : {}),
        markdown: incoming.markdown,
      };
      if (idx >= 0) mergedSections[idx] = clean;
      else mergedSections.push(clean);
    }
  }

  let markdown: string;
  if (input.markdown !== undefined) {
    markdown = input.markdown;
  } else if (mergedSections.length > 0) {
    markdown = mergedSections
      .map((s) => {
        const body = s.markdown.trim();
        if (!body) return '';
        if (s.title && !body.startsWith('#')) return `## ${s.title}\n\n${body}`;
        return body;
      })
      .filter(Boolean)
      .join('\n\n---\n\n');
  } else {
    markdown = current.markdown;
  }

  return { markdown, sections: mergedSections };
}

const setBoard = tool({
  name: 'set_board',
  description:
    `Create or update the student's single pinned "Claude panosu" (shown on ${APP_NAME}'s Dış Asistan screen and linked from ` +
    'Today). Supports full `markdown` and/or section-by-section updates via `sections` (e.g. id "today", "exams", ' +
    '"waiting_on_you"): untouched sections are preserved and every write automatically archives the previous version. ' +
    'Prefer this over posting repeated status messages with post_message.',
  input: z.object({
    markdown: z.string().max(200_000).optional().describe('Full board Markdown (optional when updating sections).'),
    sections: z
      .array(BoardSectionSchema)
      .max(40)
      .optional()
      .describe('Sections to upsert by id; existing sections not named here stay intact.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Claude panosunu güncelle', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(null, 'Claude panosunu güncelledi'),
    light: true,
    requestId: args.requestId,
  }),
  async run(scope, args) {
    if (args.markdown === undefined && (!args.sections || args.sections.length === 0)) {
      throw new McpToolError('INVALID_PARAMS', 'set_board için en azından `markdown` veya `sections` gerekli.');
    }
    const { service, userId, session } = scope.deps;
    const { data: existing, error: loadErr } = await service
      .from('claude_boards')
      .select('markdown, sections, version, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (loadErr) {
      throw new McpToolError('INTERNAL_ERROR', 'Mevcut pano okunamadı.', { retryable: true, cause: loadErr });
    }

    const current: BoardState = existing
      ? { markdown: existing.markdown, sections: parseStoredSections(existing.sections) }
      : { markdown: '', sections: [] };
    const next = mergeBoardUpdate(current, { markdown: args.markdown, sections: args.sections });

    let saved: { markdown: string; sections: Json; version: number; updated_at: string };
    if (!existing) {
      const { data, error } = await service
        .from('claude_boards')
        .insert({
          user_id: userId,
          markdown: next.markdown,
          sections: next.sections as unknown as Json,
          actor: session.actorKind,
          version: 1,
        })
        .select('markdown, sections, version, updated_at')
        .single();
      if (error || !data) {
        throw new McpToolError('INTERNAL_ERROR', 'Pano oluşturulamadı.', { retryable: true, cause: error });
      }
      saved = data;
    } else {
      const { data, error } = await service
        .from('claude_boards')
        .update({
          markdown: next.markdown,
          sections: next.sections as unknown as Json,
          actor: session.actorKind,
        })
        .eq('user_id', userId)
        .select('markdown, sections, version, updated_at')
        .single();
      if (error || !data) {
        throw new McpToolError('INTERNAL_ERROR', 'Pano güncellenemedi.', { retryable: true, cause: error });
      }
      saved = data;
    }

    const sections = parseStoredSections(saved.sections);
    return {
      text: `Claude panosu güncellendi (sürüm ${saved.version}, ${sections.length} bölüm).`,
      structured: {
        markdown: saved.markdown,
        sections,
        updatedAt: saved.updated_at,
        version: saved.version,
      },
    };
  },
});

const getBoard = tool({
  name: 'get_board',
  description:
    'Read the student\'s single pinned "Claude panosu" (current markdown, sections, updatedAt and version). Returns an ' +
    'empty board (version 0) if none has been written yet. Call this before updating individual sections with set_board.',
  input: z.object({}),
  annotations: { title: 'Claude panosunu oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => ({ ...basePlan(null, 'Claude panosunu okudu'), light: true }),
  async run(scope) {
    const { service, userId } = scope.deps;
    const { data, error } = await service
      .from('claude_boards')
      .select('markdown, sections, version, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      throw new McpToolError('INTERNAL_ERROR', 'Pano okunamadı.', { retryable: true, cause: error });
    }
    if (!data) {
      return {
        text: 'Henüz bir Claude panosu yazılmamış.',
        structured: { markdown: '', sections: [], updatedAt: null, version: 0 },
      };
    }
    const sections = parseStoredSections(data.sections);
    return {
      text: [
        `# Claude panosu (sürüm ${data.version}, ${data.updated_at})`,
        '',
        data.markdown || '(boş)',
      ].join('\n'),
      structured: {
        markdown: data.markdown,
        sections,
        updatedAt: data.updated_at,
        version: data.version,
      },
    };
  },
});

export const AUTONOMOUS_TOOLS: readonly ToolDef[] = [
  changesSince,
  listPendingCards,
  askStudent,
  listStudentAnswers,
  listHandoffs,
  updateHandoff,
  setBoard,
  getBoard,
] as ToolDef[];
