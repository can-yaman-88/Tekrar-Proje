import {
  type AssistantCapabilities,
  AssistantCapabilitiesSchema,
  type AssistantCard,
  AssistantCardSchema,
  type AssistantCitation,
  AssistantCitationSchema,
  type AssistantIntent,
  AssistantIntentSchema,
  type AssistantInvalidation,
  type AssistantMemoryKind,
  AssistantMemoryKindSchema,
  type AssistantMessageStatus,
  AssistantMessageStatusSchema,
  type AssistantUsage,
  AssistantUsageSchema,
  type CanvasArtifact,
  CanvasArtifactSchema,
  type ContextRef,
  ContextRefSchema,
  DEFAULT_ASSISTANT_CAPABILITIES,
  type DocumentArtifact,
  isAnswerInProgress,
  type McpTool,
  McpToolCatalogSchema,
  parseEach,
  type QuizArtifact,
  type ToolTraceEntry,
  ToolTraceEntrySchema,
} from '@contracts/assistant.contract';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import type { Json } from '@shared/api/supabase';

export interface AssistantThread {
  id: string;
  title: string;
  activeLeafId: string | null;
  capabilities: AssistantCapabilities;
  llmModel: string | null;
  /** Its own thinking level; null follows Settings (or a database without the setting yet). */
  llmEffort: ReasoningEffort | null;
  /** The group the student keeps it in; null = none (or a database without groups yet). */
  folder: string | null;
  /** The task it was opened from ("Asistanla çalış"); null = none (or a database without the link yet). */
  taskId: string | null;
  /**
   * The outside AI (Claude, ChatGPT… over MCP) that writes this conversation —
   * its tool calls arrive here live; null = Tekrar's own assistant (or a
   * database without the column yet).
   */
  outsideClient: string | null;
  archivedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
}

/** The title a thread has until its first answer names it. */
export const DEFAULT_THREAD_TITLE = 'Yeni sohbet';

/**
 * A question or a regeneration this tab has sent and is waiting on. One per
 * thread: the server answers one question of a thread at a time.
 */
export interface TurnInFlight {
  threadId: string;
  kind: 'send' | 'regenerate';
  /** The question's text; empty for a regeneration. */
  text: string;
  parentId: string | null;
  /** The thread is being opened by this question: the server has no row for it yet, or only just. */
  newThread: boolean;
  /** A new thread opened from a task's page. */
  taskId: string | null;
  startedAt: string;
}

const TITLE_FROM_QUESTION_CHARS = 60;

/** "Carnot verimini nasıl…": a new thread's question stands in for its title until the answer names it. */
export function provisionalTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length === 0) return DEFAULT_THREAD_TITLE;
  return line.length > TITLE_FROM_QUESTION_CHARS ? `${line.slice(0, TITLE_FROM_QUESTION_CHARS - 1).trimEnd()}…` : line;
}

/**
 * The thread list as the student expects it right after sending: a thread
 * this tab is opening shows at once (the server's row may not be read yet,
 * or still says "Yeni sohbet"), and a thread with a question on its way
 * moves to the top.
 */
export function withTurnsInFlight(threads: readonly AssistantThread[], turns: ReadonlyMap<string, TurnInFlight>): AssistantThread[] {
  if (turns.size === 0) return [...threads];
  const known = new Set(threads.map((thread) => thread.id));
  const opening: AssistantThread[] = [...turns.values()]
    .filter((turn) => turn.newThread && !known.has(turn.threadId))
    .map((turn) => ({
      id: turn.threadId,
      title: provisionalTitle(turn.text),
      activeLeafId: null,
      capabilities: DEFAULT_ASSISTANT_CAPABILITIES,
      llmModel: null,
      llmEffort: null,
      folder: null,
      taskId: turn.taskId,
      outsideClient: null,
      archivedAt: null,
      lastMessageAt: turn.startedAt,
      createdAt: turn.startedAt,
    }));
  const shown = threads.map((thread) => {
    const turn = turns.get(thread.id);
    if (!turn) return thread;
    return {
      ...thread,
      title: turn.newThread && thread.title === DEFAULT_THREAD_TITLE ? provisionalTitle(turn.text) : thread.title,
      lastMessageAt: Date.parse(turn.startedAt) > Date.parse(thread.lastMessageAt) ? turn.startedAt : thread.lastMessageAt,
    };
  });
  // Newest first, as the server sorts them; equal times keep the server's order.
  return [...opening, ...shown].sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
}

/** A group's name as it is stored: trimmed, inner spaces folded, at most 60 characters; null when empty. */
export function cleanFolderName(name: string): string | null {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return clean.length > 0 ? clean : null;
}

/** A question or an answer, its stored jsonb read through the shared contract. */
/** A document the assistant wrote — a study material or a research report — and the conversation it is in. */
export interface AssistantDocument {
  messageId: string;
  threadId: string;
  threadTitle: string | null;
  createdAt: string;
  artifact: DocumentArtifact;
}

/** A quiz the assistant wrote for the canvas, and the conversation it is in: for its own page and the center peek. */
export interface AssistantQuiz {
  messageId: string;
  threadId: string;
  threadTitle: string | null;
  createdAt: string;
  artifact: QuizArtifact;
}

export interface AssistantMessage {
  id: string;
  threadId: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  status: AssistantMessageStatus;
  content: string;
  intent: AssistantIntent;
  contextRefs: ContextRef[];
  capabilities: AssistantCapabilities | null;
  trace: ToolTraceEntry[];
  citations: AssistantCitation[];
  cards: AssistantCard[];
  canvas: CanvasArtifact | null;
  usage: AssistantUsage | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantMemory {
  id: string;
  kind: AssistantMemoryKind;
  body: string;
  source: 'assistant' | 'student';
  createdAt: string;
}

export interface StandingRule {
  id: string;
  label: string;
  createdAt: string;
  /** The answer that added it, while that answer exists. */
  sourceMessageId: string | null;
}

export interface McpServer {
  id: string;
  name: string;
  label: string;
  url: string;
  transport: 'streamable_http' | 'sse';
  enabled: boolean;
  allowedTools: string[] | null;
  tools: McpTool[];
  tokenHint: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

/** A file in the composer: uploaded, registered, not yet sent. */
export interface ComposerFile {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export const readCapabilities = (value: unknown): AssistantCapabilities =>
  AssistantCapabilitiesSchema.safeParse(value).data ?? DEFAULT_ASSISTANT_CAPABILITIES;

export interface MessageRow {
  id: string;
  thread_id: string;
  parent_id: string | null;
  role: string;
  status: string;
  content: string;
  intent: string;
  context_refs: Json;
  capabilities: Json | null;
  tool_calls: Json;
  citations: Json;
  cards: Json;
  canvas_artifact: Json | null;
  usage: Json | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** Stored rows from any version of the server: what still parses is kept, the rest skipped. */
export function toMessage(row: MessageRow): AssistantMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    parentId: row.parent_id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    status: AssistantMessageStatusSchema.safeParse(row.status).data ?? 'complete',
    content: row.content,
    intent: AssistantIntentSchema.safeParse(row.intent).data ?? 'chat',
    contextRefs: parseEach(ContextRefSchema, row.context_refs),
    capabilities: row.capabilities === null ? null : readCapabilities(row.capabilities),
    trace: parseEach(ToolTraceEntrySchema, row.tool_calls),
    citations: parseEach(AssistantCitationSchema, row.citations),
    cards: parseEach(AssistantCardSchema, row.cards),
    canvas: row.canvas_artifact === null ? null : (CanvasArtifactSchema.safeParse(row.canvas_artifact).data ?? null),
    usage: row.usage === null ? null : (AssistantUsageSchema.safeParse(row.usage).data ?? null),
    error: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const readMemoryKind = (value: string): AssistantMemoryKind => AssistantMemoryKindSchema.safeParse(value).data ?? 'context';
export const readToolCatalog = (value: unknown): McpTool[] => McpToolCatalogSchema.safeParse(value).data ?? [];

const byCreated = (a: AssistantMessage, b: AssistantMessage): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** The messages that follow `parentId`, oldest first: the siblings a branch switcher steps through. */
export function childrenOf(messages: readonly AssistantMessage[], parentId: string | null): AssistantMessage[] {
  return messages.filter((message) => message.parentId === parentId).sort(byCreated);
}

/** From a message down to the newest leaf below it, always taking the newest child. */
export function newestLeafFrom(messages: readonly AssistantMessage[], fromId: string): string {
  let current = fromId;
  for (let guard = 0; guard < 4_000; guard++) {
    const children = childrenOf(messages, current);
    const newest = children.at(-1);
    if (!newest) return current;
    current = newest.id;
  }
  return current;
}

/**
 * The conversation on screen: root to the active leaf. A leaf that no longer
 * exists (its branch was deleted) falls back to the newest one.
 */
export function branchOf(messages: readonly AssistantMessage[], leafId: string | null): AssistantMessage[] {
  if (messages.length === 0) return [];
  const byId = new Map(messages.map((message) => [message.id, message]));
  let leaf = leafId ? byId.get(leafId) : undefined;
  if (!leaf) {
    const root = childrenOf(messages, null).at(-1);
    if (!root) return [];
    leaf = byId.get(newestLeafFrom(messages, root.id));
  }
  const path: AssistantMessage[] = [];
  for (let current = leaf; current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    path.unshift(current);
    if (path.length > 4_000) break;
  }
  return path;
}

/** The leaf to read when a link points at one message: the branch on screen when it holds it, else that message's own. */
export function leafShowing(messages: readonly AssistantMessage[], leafId: string | null, messageId: string | null): string | null {
  if (!messageId || !messages.some((message) => message.id === messageId)) return leafId;
  return branchOf(messages, leafId).some((message) => message.id === messageId) ? leafId : newestLeafFrom(messages, messageId);
}

/** A line of an answer as it happened: a step it took, or a card a step found. */
export type AnswerTimelineItem = { kind: 'step'; entry: ToolTraceEntry } | { kind: 'card'; card: AssistantCard };

/**
 * The answer in the order it happened: every step, each followed by the cards
 * it found. Cards no step claims — answers written before steps named their
 * cards, a step the trace had no room for — come after the last step. Quick
 * replies are left out: they close the answer, under its text.
 */
export function answerTimeline(trace: readonly ToolTraceEntry[], cards: readonly AssistantCard[]): AnswerTimelineItem[] {
  const shown = cards.filter((card) => card.type !== 'quick_replies');
  const byId = new Map<string, AssistantCard>();
  for (const card of shown) if (!byId.has(card.id)) byId.set(card.id, card);
  const placed = new Set<AssistantCard>();
  const items: AnswerTimelineItem[] = [];
  for (const entry of trace) {
    items.push({ kind: 'step', entry });
    for (const id of entry.cards) {
      const card = byId.get(id);
      if (!card || placed.has(card)) continue;
      placed.add(card);
      items.push({ kind: 'card', card });
    }
  }
  for (const card of shown) if (!placed.has(card)) items.push({ kind: 'card', card });
  return items;
}

/** Whether an answer of this thread is still being written. */
/**
 * A running answer whose row has not changed for this long, by this app's own
 * clock, was abandoned. The server touches a live one every 5 s (HEARTBEAT_MS)
 * however long its model thinks, and itself gives up on one after 60 s
 * (STALE_ANSWER_MS) — before this, so "Tekrar dene" is never refused as
 * "still being written".
 */
export const STALLED_AFTER_MS = 75_000;
export const STALLED_ANSWER_ERROR = 'Cevap yarıda kaldı: sunucudan bir dakikadır haber yok. Tekrar dene.';

/** When this app last saw each running answer's row change, by its own clock. */
export type AnswerWatch = Map<string, { updatedAt: string; seenAt: number }>;

/**
 * Running answers that stopped moving, shown as failed so the thread stops
 * waiting on them. Timed between this app's own reads, never against the
 * server's timestamps: a device whose clock is off would see every answer die.
 */
export function markStalled(messages: readonly AssistantMessage[], watch: AnswerWatch, now: number): AssistantMessage[] {
  return messages.map((message) => {
    if (message.role !== 'assistant' || !isAnswerInProgress(message.status)) {
      watch.delete(message.id);
      return message;
    }
    const seen = watch.get(message.id);
    if (!seen || seen.updatedAt !== message.updatedAt) {
      watch.set(message.id, { updatedAt: message.updatedAt, seenAt: now });
      return message;
    }
    if (now - seen.seenAt < STALLED_AFTER_MS) return message;
    return {
      ...message,
      status: 'failed',
      error: STALLED_ANSWER_ERROR,
      trace: message.trace.map((entry) => (entry.status === 'running' ? { ...entry, status: 'failed' } : entry)),
    };
  });
}

/**
 * What answers this tab watched being written changed, now that they are
 * done: read before markStalled forgets them. Answers from before the server
 * said it (usage.invalidate) refresh nothing here; their request did.
 */
export function finishedSince(messages: readonly AssistantMessage[], watch: AnswerWatch): AssistantInvalidation[] {
  return [
    ...new Set(
      messages.flatMap((message) =>
        message.role === 'assistant' && message.status === 'complete' && watch.has(message.id) ? (message.usage?.invalidate ?? []) : [],
      ),
    ),
  ];
}

export const threadBusy = (messages: readonly AssistantMessage[]): boolean =>
  messages.some((message) => message.role === 'assistant' && isAnswerInProgress(message.status));

/**
 * What each family the server says it changed means on this screen: the
 * query-key roots of the entities that show it. Kept as plain keys — the
 * entities own them, and an entity does not import another.
 */
export const INVALIDATION_ROOTS: Record<AssistantInvalidation, readonly string[]> = {
  tasks: ['tasks', 'task-sessions', 'study-time', 'exams'],
  courses: ['courses'],
  topics: ['topics', 'topic-reviews', 'exams'],
  exams: ['exams'],
  mistakes: ['topic-mistakes'],
  capacity: ['profile', 'tasks', 'class-sessions'],
  'weekly-plan': ['weekly-plan-runs'],
  attachments: ['attachments'],
  checkins: ['daily-logs', 'checkin-history'],
  memories: ['assistant'],
  directives: ['assistant', 'weekly-plan-runs'],
  threads: ['assistant'],
  cards: ['cards'],
  'past-exams': ['past-exams'],
  // A MAS change moves the study budget too (MAS deep work comes off a day).
  mas: ['mas', 'profile'],
};

/** "12 sn", "1 dk 5 sn": how long a tool ran. */
export function durationLabel(ms: number | null): string {
  if (ms === null) return '';
  if (ms < 1_000) return `${ms} ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds.toLocaleString('tr-TR')} sn`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)} dk ${whole % 60} sn`;
}

/** Bytes as people read them. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
}
