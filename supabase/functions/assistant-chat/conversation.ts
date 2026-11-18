// Threads, messages and files: the conversation's own rows.
//
// The app reads them under RLS and writes only what is the student's to
// decide (column grants); everything below is written here, with the service
// role and always filtered by the caller's id. Reads that decide anything go
// through the caller's own client, so a row of someone else's is simply not
// found.
import {
  type AssistantCapabilities,
  AssistantCapabilitiesSchema,
  type AssistantCard,
  AssistantCardSchema,
  type AssistantIntent,
  AssistantIntentSchema,
  AssistantUsageSchema,
  type CanvasArtifact,
  CanvasArtifactSchema,
  type ContextRef,
  ContextRefSchema,
  DEFAULT_ASSISTANT_CAPABILITIES,
  parseEach,
} from '../_shared/contracts/assistant.contract.ts';
import type { Database, Json } from '../_shared/database.types.ts';
import { isReasoningEffort, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { ChatFile } from './snapshot.ts';

/**
 * An answer whose row has not moved for this long was abandoned by a crashed
 * invocation: a live one is touched every HEARTBEAT_MS (answer.ts), however
 * long its model thinks. The web gives up on it a little later than this
 * (STALLED_AFTER_MS), so its "Tekrar dene" is never refused as still running.
 */
export const STALE_ANSWER_MS = 60_000;
/** Recent answers read for how fast the student's model is. */
const PACE_ANSWERS = 12;
const MAX_THREAD_MESSAGES = 2_000;
const DEFAULT_TITLE = 'Yeni sohbet';
/** Postgres' foreign_key_violation: the task named is gone, or not the student's. */
const FOREIGN_KEY_VIOLATION = '23503';
const MAX_TITLE_CHARS = 120;

export interface ThreadRow {
  id: string;
  title: string;
  capabilities: AssistantCapabilities;
  llmModel: string | null;
  /** The thread's thinking level; null follows Settings. */
  llmEffort: ReasoningEffort | null;
  aliases: unknown;
}

/** Postgres' "undefined column": a database from before the thread's thinking level. */
const UNDEFINED_COLUMN = '42703';
const THREAD_COLUMNS = 'id, title, capabilities, llm_model, llm_effort, aliases';
const THREAD_COLUMNS_BEFORE_EFFORT = 'id, title, capabilities, llm_model, aliases';

const toThread = (data: {
  id: string;
  title: string;
  capabilities: Json;
  llm_model: string | null;
  llm_effort?: string | null;
  aliases: Json;
}): ThreadRow => ({
  id: data.id,
  title: data.title,
  capabilities: readCapabilities(data.capabilities),
  llmModel: data.llm_model,
  llmEffort: isReasoningEffort(data.llm_effort) ? data.llm_effort : null,
  aliases: data.aliases,
});

export interface MessageRow {
  id: string;
  threadId: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  status: string;
  content: string;
  intent: AssistantIntent;
  contextRefs: ContextRef[];
}

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

const readCapabilities = (value: unknown): AssistantCapabilities =>
  AssistantCapabilitiesSchema.safeParse(value).data ?? DEFAULT_ASSISTANT_CAPABILITIES;

const toMessage = (row: {
  id: string;
  thread_id: string;
  parent_id: string | null;
  role: string;
  status: string;
  content: string;
  intent: string;
  context_refs: Json;
}): MessageRow => ({
  id: row.id,
  threadId: row.thread_id,
  parentId: row.parent_id,
  role: row.role === 'assistant' ? 'assistant' : 'user',
  status: row.status,
  content: row.content,
  intent: AssistantIntentSchema.safeParse(row.intent).data ?? 'chat',
  contextRefs: parseEach(ContextRefSchema, row.context_refs),
});

const MESSAGE_COLUMNS = 'id, thread_id, parent_id, role, status, content, intent, context_refs';

export class ConversationRepository {
  constructor(
    private readonly service: TypedClient,
    private readonly user: TypedClient,
    private readonly userId: string,
  ) {}

  /**
   * A new thread; `id` is the app's own pick, so it can watch the thread
   * before the answer returns. `taskId`: opened from that task's page — the
   * foreign key keeps it to the student's own tasks, and a task that is gone
   * (or not theirs) only costs the link, never the question.
   */
  async createThread(
    capabilities: AssistantCapabilities,
    model: string | null,
    id: string | null = null,
    taskId: string | null = null,
    effort: ReasoningEffort | null = null,
  ): Promise<ThreadRow> {
    const insert = (task: string | null) =>
      this.service
        .from('assistant_threads')
        .insert({
          ...(id ? { id } : {}),
          user_id: this.userId,
          title: DEFAULT_TITLE,
          capabilities: capabilities satisfies Json,
          llm_model: model,
          ...(effort ? { llm_effort: effort } : {}),
          ...(task ? { task_id: task } : {}),
        })
        .select(THREAD_COLUMNS_BEFORE_EFFORT)
        .single();
    let result = await insert(taskId);
    if (result.error?.code === FOREIGN_KEY_VIOLATION && taskId) {
      console.warn(JSON.stringify({ event: 'thread_task_missing', taskId }));
      result = await insert(null);
    }
    const { data, error } = result;
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', error.message, { cause: error });
      if (error.code === '23505') throw new HttpError('conflict', 'Bu sohbet zaten başlatıldı.', { cause: error });
      throw dbError('create thread', error);
    }
    return toThread({ ...data, llm_effort: effort });
  }

  async loadThread(threadId: string): Promise<ThreadRow> {
    const read = (columns: string) => this.user.from('assistant_threads').select(columns).eq('id', threadId).maybeSingle();
    let result = await read(THREAD_COLUMNS);
    // A database from before the thread's thinking level: the thread follows Settings.
    if (result.error?.code === UNDEFINED_COLUMN) result = await read(THREAD_COLUMNS_BEFORE_EFFORT);
    const { data, error } = result;
    if (error) throw dbError('load thread', error);
    if (!data) throw new HttpError('not_found', 'Sohbet bulunamadı.');
    return toThread(data as unknown as Parameters<typeof toThread>[0]);
  }

  /** The toggles and model the student sent with a question become the thread's; the handles it minted are kept. */
  async updateThread(
    threadId: string,
    fields: { capabilities?: AssistantCapabilities; llmModel?: string | null; llmEffort?: ReasoningEffort | null; aliases?: Json },
  ): Promise<void> {
    const update: Database['public']['Tables']['assistant_threads']['Update'] = {};
    if (fields.capabilities) update.capabilities = fields.capabilities satisfies Json;
    if (fields.llmModel !== undefined) update.llm_model = fields.llmModel;
    if (fields.llmEffort !== undefined) update.llm_effort = fields.llmEffort;
    if (fields.aliases !== undefined) update.aliases = fields.aliases;
    if (Object.keys(update).length === 0) return;
    const { error } = await this.service
      .from('assistant_threads')
      .update(update)
      .eq('id', threadId)
      .eq('user_id', this.userId);
    if (error) console.warn(JSON.stringify({ event: 'thread_update_failed', threadId, message: error.message }));
  }

  /** The thread's title, given once: by its first answer, unless the student renamed it already. */
  async titleThread(threadId: string, title: string): Promise<void> {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS);
    if (clean.length === 0) return;
    const { error } = await this.service
      .from('assistant_threads')
      .update({ title: clean })
      .eq('id', threadId)
      .eq('user_id', this.userId)
      .eq('title', DEFAULT_TITLE);
    if (error) console.warn(JSON.stringify({ event: 'thread_title_failed', threadId, message: error.message }));
  }

  /**
   * One answer at a time per thread: two would mint the same handles for
   * different rows. An answer left running by a crashed invocation is marked
   * failed instead of blocking the thread forever.
   */
  async assertIdle(threadId: string): Promise<void> {
    const { data, error } = await this.service
      .from('assistant_messages')
      .select('id, updated_at')
      .eq('thread_id', threadId)
      .eq('user_id', this.userId)
      .in('status', ['pending', 'running']);
    if (error) throw dbError('check running answers', error);
    const staleBefore = Date.now() - STALE_ANSWER_MS;
    const stale = data.filter((row) => Date.parse(row.updated_at) < staleBefore).map((row) => row.id);
    if (stale.length > 0) {
      const { error: staleError } = await this.service
        .from('assistant_messages')
        .update({ status: 'failed', error_message: 'Cevap yarıda kaldı. Yeniden iste.' })
        .in('id', stale)
        .eq('user_id', this.userId)
        .in('status', ['pending', 'running']);
      if (staleError) console.warn(JSON.stringify({ event: 'stale_answers_failed', message: staleError.message }));
    }
    if (data.length > stale.length) {
      throw new HttpError('conflict', 'Bu sohbette bir cevap hâlâ yazılıyor. Bitmesini bekle ya da durdur.');
    }
  }

  /** The slowest call of each of the student's recent answers with this model, newest first. */
  async slowestCallsWith(model: string): Promise<number[]> {
    const { data, error } = await this.user
      .from('assistant_messages')
      .select('usage')
      .eq('user_id', this.userId)
      .eq('role', 'assistant')
      .eq('status', 'complete')
      .not('usage', 'is', null)
      .order('created_at', { ascending: false })
      .limit(PACE_ANSWERS);
    // A plan without the history is still a plan: the answer learns the pace as it goes.
    if (error) return [];
    return data.flatMap((row) => {
      const usage = AssistantUsageSchema.safeParse(row.usage).data;
      // The gateway may name the model with a version suffix ("…-2025-08-07").
      if (!usage || !usage.slowestCallMs || !usage.model.startsWith(model)) return [];
      return [usage.slowestCallMs];
    });
  }

  async loadMessage(messageId: string): Promise<MessageRow> {
    const { data, error } = await this.user.from('assistant_messages').select(MESSAGE_COLUMNS).eq('id', messageId).maybeSingle();
    if (error) throw dbError('load message', error);
    if (!data) throw new HttpError('not_found', 'Mesaj bulunamadı.');
    return toMessage(data);
  }

  /** The messages from the thread's first question down to `leafId`, in order. */
  async branch(threadId: string, leafId: string | null): Promise<MessageRow[]> {
    if (leafId === null) return [];
    const { data, error } = await this.user
      .from('assistant_messages')
      .select(MESSAGE_COLUMNS)
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true })
      .limit(MAX_THREAD_MESSAGES);
    if (error) throw dbError('load branch', error);
    const byId = new Map(data.map((row) => [row.id, toMessage(row)]));
    if (!byId.has(leafId)) throw new HttpError('not_found', 'Mesaj bu sohbette bulunamadı.');
    const path: MessageRow[] = [];
    const seen = new Set<string>();
    for (let current = byId.get(leafId); current && !seen.has(current.id); current = byId.get(current.parentId ?? '')) {
      seen.add(current.id);
      path.unshift(current);
    }
    return path;
  }

  /** The cards stored on these answers; a card from an older version that no longer reads is skipped. */
  async cardsOf(messageIds: readonly string[]): Promise<Map<string, AssistantCard[]>> {
    if (messageIds.length === 0) return new Map();
    const { data, error } = await this.user.from('assistant_messages').select('id, cards').in('id', [...messageIds]);
    if (error) throw dbError('load cards', error);
    return new Map(data.map((row) => [row.id, parseEach(AssistantCardSchema, row.cards)]));
  }

  /** The canvas documents these answers opened. */
  async canvasOf(messageIds: readonly string[]): Promise<Map<string, CanvasArtifact>> {
    if (messageIds.length === 0) return new Map();
    const { data, error } = await this.user
      .from('assistant_messages')
      .select('id, canvas_artifact')
      .in('id', [...messageIds])
      .not('canvas_artifact', 'is', null);
    if (error) throw dbError('load canvas', error);
    const out = new Map<string, CanvasArtifact>();
    for (const row of data) {
      const parsed = CanvasArtifactSchema.safeParse(row.canvas_artifact);
      if (parsed.success) out.set(row.id, parsed.data);
    }
    return out;
  }

  /** Writes a message's cards back after a button changed one. */
  async saveCards(messageId: string, cards: readonly AssistantCard[]): Promise<void> {
    const { error } = await this.service
      .from('assistant_messages')
      .update({ cards: [...cards] satisfies Json })
      .eq('id', messageId)
      .eq('user_id', this.userId);
    if (error) throw dbError('save cards', error);
  }

  async insertQuestion(question: {
    threadId: string;
    parentId: string | null;
    text: string;
    intent: AssistantIntent;
    refs: readonly ContextRef[];
    capabilities: AssistantCapabilities;
  }): Promise<string> {
    const { data, error } = await this.service
      .from('assistant_messages')
      .insert({
        user_id: this.userId,
        thread_id: question.threadId,
        parent_id: question.parentId,
        role: 'user',
        status: 'complete',
        content: question.text,
        intent: question.intent,
        context_refs: [...question.refs] satisfies Json,
        capabilities: question.capabilities satisfies Json,
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23514' || error.code === '23503') {
        throw new HttpError('conflict', 'Bu mesaj bu sohbete eklenemedi. Sohbeti yenileyip tekrar dene.', { cause: error });
      }
      throw dbError('save question', error);
    }
    return data.id;
  }

  async insertAnswer(answer: { threadId: string; questionId: string; intent: AssistantIntent }): Promise<string> {
    const { data, error } = await this.service
      .from('assistant_messages')
      .insert({
        user_id: this.userId,
        thread_id: answer.threadId,
        parent_id: answer.questionId,
        role: 'assistant',
        status: 'pending',
        intent: answer.intent,
      })
      .select('id')
      .single();
    if (error) throw dbError('start answer', error);
    return data.id;
  }

  /** Unsent files of the student's own, tied to the question that carries them. */
  async attachFiles(questionId: string, fileIds: readonly string[], textOnlyIds: readonly string[] = []): Promise<ChatFile[]> {
    if (fileIds.length === 0) return [];
    const { data, error } = await this.user
      .from('assistant_files')
      .select('id, original_filename, mime_type, storage_path, size_bytes, message_id')
      .in('id', [...fileIds]);
    if (error) throw dbError('load files', error);
    const usable = data.filter((row) => row.message_id === null);
    if (usable.length !== new Set(fileIds).size) {
      throw new HttpError('bad_request', 'Eklenen dosyalardan biri bulunamadı ya da başka bir mesajla gönderilmiş.');
    }
    const textOnly = new Set(textOnlyIds);
    const marked = usable.filter((row) => textOnly.has(row.id)).map((row) => row.id);
    if (marked.length > 0) {
      // Said with the question, written before the file is tied to it: a sent file is not changed.
      const { error: markError } = await this.service
        .from('assistant_files')
        .update({ no_handwriting: true })
        .in('id', marked)
        .eq('user_id', this.userId)
        .is('message_id', null);
      if (markError) throw dbError('mark files', markError);
    }
    const { error: updateError } = await this.service
      .from('assistant_files')
      .update({ message_id: questionId })
      .in('id', usable.map((row) => row.id))
      .eq('user_id', this.userId)
      .is('message_id', null);
    if (updateError) throw dbError('attach files', updateError);
    return usable.map((row) => ({
      id: row.id,
      filename: row.original_filename,
      mimeType: row.mime_type,
      storagePath: row.storage_path,
      sizeBytes: row.size_bytes,
      messageId: questionId,
      noHandwriting: textOnly.has(row.id),
    }));
  }

  /** Files carried by these questions, oldest first. */
  async filesOf(messageIds: readonly string[]): Promise<ChatFile[]> {
    if (messageIds.length === 0) return [];
    const { data, error } = await this.user
      .from('assistant_files')
      .select('id, original_filename, mime_type, storage_path, size_bytes, message_id, no_handwriting')
      .in('message_id', [...messageIds])
      .order('created_at', { ascending: true });
    if (error) throw dbError('load chat files', error);
    return data.map((row) => ({
      id: row.id,
      filename: row.original_filename,
      mimeType: row.mime_type,
      storagePath: row.storage_path,
      sizeBytes: row.size_bytes,
      messageId: row.message_id,
      noHandwriting: row.no_handwriting,
    }));
  }

  /** "Durdur": the answer stops at its next step; what it already did stays done. */
  async cancel(answerId: string): Promise<boolean> {
    const message = await this.loadMessage(answerId);
    if (message.role !== 'assistant') throw new HttpError('bad_request', 'Yalnızca bir cevap durdurulabilir.');
    const { data, error } = await this.service
      .from('assistant_messages')
      .update({ status: 'cancelled' })
      .eq('id', answerId)
      .eq('user_id', this.userId)
      .in('status', ['pending', 'running'])
      .select('id');
    if (error) throw dbError('cancel answer', error);
    return data.length > 0;
  }
}
