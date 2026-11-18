// The answer row, written while the answer is worked on.
//
// Every tool the answer runs is a line of its trace, written the moment it
// starts and again when it ends, together with the cards found so far — so
// the app can show "D2 izlencesi okunuyor…" while it happens, and a dropped
// connection loses nothing: the row has it all. Writes are queued one after
// another; a failed write is logged and the answer goes on.
//
// While the answer runs, a heartbeat touches the row every few seconds, with
// how long the running step has taken so far. A model that thinks for two
// minutes writes nothing of its own; the heartbeat is how the app tells
// "still thinking" from "the server is gone".
import {
  type AssistantCard,
  AssistantCardSchema,
  type AssistantCitation,
  type CanvasArtifact,
  CanvasArtifactSchema,
  type AssistantTraceStep,
  type AssistantUsage,
  parseEach,
  type ToolTraceEntry,
  ToolTraceEntrySchema,
} from '../_shared/contracts/assistant.contract.ts';
import type { Json } from '../_shared/database.types.ts';
import type { TypedClient } from '../_shared/supabase.ts';

/** The columns' own limits (assistant_messages_*_shape), with room to spare. */
const MAX_TRACE_ENTRIES = 40;
const MAX_TRACE_BYTES = 60_000;
const MAX_CARDS_BYTES = 240_000;
const MAX_CITATIONS = 80;
const MAX_CONTENT_CHARS = 40_000;
const MAX_ERROR_CHARS = 1_000;

const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/**
 * How often a running answer touches its row. The app calls an answer whose
 * row has not moved for a minute abandoned (STALLED_AFTER_MS on the web,
 * STALE_ANSWER_MS here), so this stays a small fraction of that.
 */
export const HEARTBEAT_MS = 5_000;

/** Answers this worker is writing right now: told when the worker is shut down under them. */
const live = new Set<AnswerWriter>();

/**
 * The worker is going away (wall clock, memory): every answer it was writing
 * says so on its row, instead of spinning until the app gives up on it.
 */
export function abandonLiveAnswers(message: string): Promise<void> {
  return Promise.all([...live].map((writer) => writer.fail(message, null))).then(() => undefined);
}

/**
 * Cards that fit the column. The largest card loses half of its longest list
 * until they fit — a plan of two hundred rows shows a hundred, not nothing.
 */
export function fitCards(cards: readonly AssistantCard[], limit = MAX_CARDS_BYTES): AssistantCard[] {
  const out = cards.map((card) => structuredClone(card));
  for (let round = 0; round < 40 && bytesOf(out) > limit; round++) {
    const largest = out.reduce((best, card, index) => (bytesOf(card) > bytesOf(out[best]) ? index : best), 0);
    const card = out[largest] as unknown as Record<string, unknown>;
    const lists = Object.entries(card).filter(
      (entry): entry is [string, unknown[]] => Array.isArray(entry[1]) && entry[1].length > 1,
    );
    if (lists.length === 0) {
      out.splice(largest, 1);
      continue;
    }
    const [key, list] = lists.reduce((a, b) => (bytesOf(b[1]) > bytesOf(a[1]) ? b : a));
    card[key] = list.slice(0, Math.ceil(list.length / 2));
  }
  return out;
}

/** Where an answer's ids stand: what a hand-off carries to the next worker, so "s2-1" is never handed out twice. */
export interface WriterCounters {
  step: number;
  calls: number;
  lastCardId: number;
}

export class AnswerWriter {
  readonly trace: ToolTraceEntry[] = [];
  readonly cards: AssistantCard[] = [];
  /** The one document this answer opens on the canvas, once it has one. */
  canvas: CanvasArtifact | null = null;
  /** 0 until the first model step: reading the context and the student's own picks come before it. */
  private step = 0;
  private calls = 0;
  private queue: Promise<void> = Promise.resolve();
  private lastCardId = 0;
  private heartbeat: ReturnType<typeof setInterval> | undefined;

  /**
   * `persist` false: a writer that keeps its trace, cards and canvas in memory
   * only — what an outside AI's first call runs on, when a writer only gathers
   * its brief for it (mcp-server) and nothing is to be shown yet.
   */
  constructor(
    private readonly service: TypedClient,
    private readonly userId: string,
    readonly answerId: string,
    private readonly persist = true,
  ) {}

  /**
   * An answer another worker started: its trace, cards and canvas as the row
   * has them, its counters as they were handed on. Null when the row is gone
   * or no longer being written (cancelled meanwhile).
   */
  static async resume(service: TypedClient, userId: string, answerId: string, counters: WriterCounters): Promise<AnswerWriter | null> {
    const { data, error } = await service
      .from('assistant_messages')
      .select('status, tool_calls, cards, canvas_artifact')
      .eq('id', answerId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error || !data || (data.status !== 'pending' && data.status !== 'running')) return null;
    const writer = new AnswerWriter(service, userId, answerId);
    writer.trace.push(...parseEach(ToolTraceEntrySchema, data.tool_calls));
    writer.cards.push(...parseEach(AssistantCardSchema, data.cards));
    writer.canvas = CanvasArtifactSchema.safeParse(data.canvas_artifact).data ?? null;
    writer.step = counters.step;
    writer.calls = counters.calls;
    writer.lastCardId = counters.lastCardId;
    return writer;
  }

  counters(): WriterCounters {
    return { step: this.step, calls: this.calls, lastCardId: this.lastCardId };
  }

  /** Every queued write done: before the answer is handed on, nothing of this worker's is still on its way. */
  async settled(): Promise<void> {
    await this.queue;
  }

  /** Trace ids read "s2-1": step 2, call 1; "s0-1" is the work before the first step. */
  setStep(step: number): void {
    // The same step again keeps counting: restarting would hand out "s0-1" twice.
    if (step === this.step) return;
    this.step = step;
    this.calls = 0;
  }

  /** A card id unique within the answer. */
  nextCardId(prefix: string): string {
    this.lastCardId++;
    return `${prefix}-${this.lastCardId}`;
  }

  /** A tool starts: its line appears at once, marked running. */
  start(tool: AssistantTraceStep, label: string, refs: readonly string[] = []): string {
    this.calls++;
    const id = `s${this.step}-${this.calls}`;
    if (this.trace.length < MAX_TRACE_ENTRIES) {
      this.trace.push({
        id,
        tool,
        status: 'running',
        label: label.slice(0, 300),
        detail: null,
        tone: 'info',
        refs: [...new Set(refs)].slice(0, 40),
        startedAt: new Date().toISOString(),
        ms: null,
        cards: [],
      });
      this.flush();
    }
    return id;
  }

  /** A tool ends: done, failed or skipped, with what it found or why. */
  finish(
    id: string,
    outcome: {
      status: 'done' | 'failed' | 'skipped';
      detail?: string | null;
      tone?: ToolTraceEntry['tone'];
      refs?: readonly string[];
      label?: string;
    },
  ): void {
    const entry = this.trace.find((item) => item.id === id);
    if (!entry) return;
    entry.status = outcome.status;
    entry.detail = outcome.detail?.slice(0, 600) ?? entry.detail;
    entry.tone = outcome.tone ?? (outcome.status === 'failed' ? 'error' : entry.tone);
    if (outcome.label) entry.label = outcome.label.slice(0, 300);
    if (outcome.refs) entry.refs = [...new Set([...entry.refs, ...outcome.refs])].slice(0, 40);
    entry.ms = Math.max(0, Date.now() - Date.parse(entry.startedAt));
    this.flush();
  }

  /**
   * Something the student asked for could not be done, for a reason they can
   * fix: a line they see on the answer, not only words the model may or may
   * not pass on. Warning lines stay in view when the steps fold.
   */
  warn(tool: AssistantTraceStep, label: string, detail: string, refs: readonly string[] = []): void {
    const id = this.start(tool, label, refs);
    this.finish(id, { status: 'done', detail, tone: 'warning' });
  }

  /** Runs `work` as one traced tool call; a throw marks the line failed and is passed on. */
  async run<T>(
    tool: AssistantTraceStep,
    label: string,
    refs: readonly string[],
    work: () => Promise<{ value: T; detail?: string | null; tone?: ToolTraceEntry['tone']; refs?: readonly string[] }>,
  ): Promise<T> {
    const id = this.start(tool, label, refs);
    try {
      const { value, detail, tone, refs: found } = await work();
      this.finish(id, { status: 'done', detail, tone, refs: found });
      return value;
    } catch (error) {
      this.finish(id, { status: 'failed', detail: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  addCard(card: AssistantCard): void {
    this.cards.push(card);
    // The line started last found it: the app shows the card under that line, in the order things happened.
    const finder = this.trace.at(-1);
    if (finder && finder.cards.length < 40) finder.cards.push(card.id);
    this.flush();
  }

  /** Changes a card already shown — a research card moving through its phases. */
  updateCard<T extends AssistantCard>(card: T, change: (card: T) => void): void {
    change(card);
    this.flush();
  }

  /** Opens a document on the canvas. An answer opens one; whoever asks first keeps it. */
  setCanvas(artifact: CanvasArtifact): boolean {
    if (this.canvas !== null) return false;
    this.canvas = artifact;
    this.flush();
    return true;
  }

  /**
   * The canvas document was kept as a PDF attachment. save_artifact wrote the
   * same on the row; the canvas here says it too, or the answer's last write
   * would take it back.
   */
  markCanvasSaved(attachmentId: string): void {
    const canvas = this.canvas;
    if (canvas?.kind === 'material' || canvas?.kind === 'quiz') this.canvas = { ...canvas, savedAttachmentId: attachmentId };
  }

  /** From now until stopHeartbeat: the row is touched every HEARTBEAT_MS, running steps with their time so far. */
  startHeartbeat(everyMs = HEARTBEAT_MS): void {
    if (this.heartbeat !== undefined) return;
    live.add(this);
    this.heartbeat = setInterval(() => {
      const now = Date.now();
      for (const entry of this.trace) {
        if (entry.status === 'running') entry.ms = Math.max(0, now - Date.parse(entry.startedAt));
      }
      // The trace alone: the cards have not changed, and can be large.
      this.queue = this.queue.then(async () => {
        await this.write({ status: 'running' }, false, false);
      });
    }, everyMs);
  }

  stopHeartbeat(): void {
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    live.delete(this);
  }

  /** Queues a write of the trace and the cards so far; never throws. */
  flush(): Promise<void> {
    this.queue = this.queue.then(async () => {
      await this.write({ status: 'running' });
    });
    return this.queue;
  }

  private traceForRow(): ToolTraceEntry[] {
    const trace = this.trace.map((entry) => ({ ...entry }));
    while (trace.length > 1 && bytesOf(trace) > MAX_TRACE_BYTES) trace.shift();
    return trace;
  }

  private async write(fields: Record<string, Json>, final = false, withCards = true): Promise<boolean> {
    if (!this.persist) return true;
    const { data, error } = await this.service
      .from('assistant_messages')
      .update({
        tool_calls: this.traceForRow() satisfies Json,
        ...(withCards ? { cards: fitCards(this.cards) satisfies Json } : {}),
        ...(withCards && this.canvas ? { canvas_artifact: this.canvas satisfies Json } : {}),
        ...fields,
      })
      .eq('id', this.answerId)
      .eq('user_id', this.userId)
      // A cancelled answer stays cancelled: nothing written after the tap.
      .in('status', ['pending', 'running'])
      .select('id');
    if (error) {
      console.error(JSON.stringify({ event: 'answer_write_failed', answerId: this.answerId, final, message: error.message }));
      return false;
    }
    return data.length > 0;
  }

  /** Whether the student stopped this answer. */
  async cancelled(): Promise<boolean> {
    await this.queue;
    if (!this.persist) return false;
    const { data, error } = await this.service
      .from('assistant_messages')
      .select('status')
      .eq('id', this.answerId)
      .eq('user_id', this.userId)
      .maybeSingle();
    if (error) return false;
    return data?.status === 'cancelled';
  }

  /** The answer, whole. False when it was cancelled meanwhile and nothing was written. */
  async complete(answer: {
    content: string;
    citations: readonly AssistantCitation[];
    usage: AssistantUsage;
  }): Promise<boolean> {
    this.stopHeartbeat();
    await this.queue;
    return await this.write(
      {
        status: 'complete',
        content: answer.content.slice(0, MAX_CONTENT_CHARS),
        citations: answer.citations.slice(0, MAX_CITATIONS) satisfies Json,
        usage: answer.usage satisfies Json,
        error_message: null,
      },
      true,
    );
  }

  /** The answer failed: whatever it found stays, with the reason in the student's words. */
  async fail(message: string, usage: AssistantUsage | null, content = ''): Promise<void> {
    this.stopHeartbeat();
    await this.queue;
    for (const entry of this.trace) {
      if (entry.status === 'running') {
        entry.status = 'failed';
        entry.ms = Math.max(0, Date.now() - Date.parse(entry.startedAt));
      }
    }
    await this.write(
      {
        status: 'failed',
        content: content.slice(0, MAX_CONTENT_CHARS),
        usage: usage satisfies Json,
        error_message: message.slice(0, MAX_ERROR_CHARS) || 'Cevap yazılamadı.',
      },
      true,
    );
  }
}
