import {
  type ArtifactChanges,
  type AssistantAddDirectiveResponse,
  AssistantAddDirectiveResponseSchema,
  type AssistantCancelResponse,
  AssistantCancelResponseSchema,
  type AssistantCapabilities,
  type AssistantCardActionResponse,
  AssistantCardActionResponseSchema,
  type AssistantMcpRefreshResponse,
  AssistantMcpRefreshResponseSchema,
  type AssistantMemoryInput,
  type AssistantPreviewArtifactResponse,
  AssistantPreviewArtifactResponseSchema,
  type AssistantQuizCardsResponse,
  AssistantQuizCardsResponseSchema,
  type AssistantQuizMistakesResponse,
  AssistantQuizMistakesResponseSchema,
  type AssistantQuizResultResponse,
  AssistantQuizResultResponseSchema,
  type AssistantRequest,
  type AssistantSaveArtifactResponse,
  AssistantSaveArtifactResponseSchema,
  type AssistantStartersResponse,
  AssistantStartersResponseSchema,
  type AssistantTurnResponse,
  AssistantTurnResponseSchema,
  type AssistantUpdateArtifactResponse,
  AssistantUpdateArtifactResponseSchema,
  CanvasArtifactSchema,
  type CardOp,
  isDocumentArtifact,
  type McpServerInput,
  McpServerInputSchema,
  type QuizAnswer,
} from '@contracts/assistant.contract';
import { ApiErrorResponseSchema } from '@contracts/http.contract';
import { LlmModelsResponseSchema, type LlmModelsResponse } from '@contracts/llm-models.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { isReasoningEffort, type ReasoningEffort } from '@domain/reasoning-effort';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction, type Json } from '@shared/api/supabase';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import { z } from 'zod';
import {
  type AssistantDocument,
  type AssistantQuiz,
  type AssistantMemory,
  type AssistantMessage,
  type AssistantThread,
  type ComposerFile,
  type McpServer,
  readCapabilities,
  readMemoryKind,
  readToolCatalog,
  type StandingRule,
  toMessage,
} from '../domain/assistant';
import type { Mentionables } from '../domain/mentionables';

/**
 * The answer can take a while — a slow thinker, reading the web, writing a
 * worksheet — and one server worker gives it up to its wall clock: 138 s on
 * the Free plan, 388 s on a paid one (EDGE_WALL_CLOCK_MS). The app waits
 * longer than either; the server keeps the request alive meanwhile, and the
 * answer row is watched, so nothing is lost if the request itself is dropped.
 * A longer answer is handed on to a fresh worker between its steps: the
 * request then returns "running" and the row tells the rest.
 */
const TURN_TIMEOUT_MS = 420_000;
/**
 * Handed on, the answer goes on with the token it was asked with — up to
 * fifteen minutes. A token closer to its end than this is renewed first.
 */
const TURN_TOKEN_LIFE_MS = 20 * 60_000;
const ACTION_TIMEOUT_MS = 120_000;
/** "Yanlışları karta çevir": a model writes the twins; the server answers before the gateway gives up. */
const QUIZ_CARDS_TIMEOUT_MS = 150_000;

const CHAT_FILE_BUCKET = 'assistant-files';
const ACCEPTED_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MESSAGE_COLUMNS =
  'id, thread_id, parent_id, role, status, content, intent, context_refs, capabilities, tool_calls, citations, cards, canvas_artifact, usage, error_message, created_at, updated_at';
const THREAD_COLUMNS = 'id, title, active_leaf_id, capabilities, llm_model, archived_at, last_message_at, created_at';
/**
 * The thread columns, newest database first: a column a later migration
 * added is left out while the database does not have it yet, so the list
 * still loads during a deploy (web first, `db push` after).
 */
const THREAD_COLUMN_SETS = [
  // 20261103000000: a conversation an outside AI writes over MCP.
  { columns: `${THREAD_COLUMNS}, folder, task_id, llm_effort, outside_client`, folders: true, tasks: true, effort: true, outside: true },
  // 20261020000000: the conversation's own thinking level.
  { columns: `${THREAD_COLUMNS}, folder, task_id, llm_effort`, folders: true, tasks: true, effort: true, outside: false },
  // 20261019000200: the task a conversation was opened from.
  { columns: `${THREAD_COLUMNS}, folder, task_id`, folders: true, tasks: true, effort: false, outside: false },
  // 20261016000000: thread groups.
  { columns: `${THREAD_COLUMNS}, folder`, folders: true, tasks: false, effort: false, outside: false },
  { columns: THREAD_COLUMNS, folders: false, tasks: false, effort: false, outside: false },
] as const;
/** Postgres' "undefined column": a database from before one of those migrations. */
const UNDEFINED_COLUMN = '42703';
const MAX_THREADS = 300;

/** The first column set this database answered; only ever moves down. */
let threadColumnSet = 0;

/**
 * Whether this database keeps thread groups: unknown until the first read,
 * false when the column is not there yet — the list still loads, only
 * without groups, and moving a thread into one says why it cannot.
 */
let foldersReady: boolean | null = null;
export const assistantFoldersReady = (): boolean | null => foldersReady;
/** Whether this database keeps a conversation's own thinking level; null until the first read. */
let effortReady: boolean | null = null;

interface ThreadRow {
  id: string;
  title: string;
  active_leaf_id: string | null;
  capabilities: Json;
  llm_model: string | null;
  llm_effort?: string | null;
  folder?: string | null;
  task_id?: string | null;
  outside_client?: string | null;
  archived_at: string | null;
  last_message_at: string;
  created_at: string;
}

const toThread = (row: ThreadRow): AssistantThread => ({
  id: row.id,
  title: row.title,
  activeLeafId: row.active_leaf_id,
  capabilities: readCapabilities(row.capabilities),
  llmModel: row.llm_model,
  llmEffort: isReasoningEffort(row.llm_effort) ? row.llm_effort : null,
  folder: row.folder ?? null,
  taskId: row.task_id ?? null,
  outsideClient: row.outside_client ?? null,
  archivedAt: row.archived_at,
  lastMessageAt: row.last_message_at,
  createdAt: row.created_at,
});

/** Which threads a read wants: the list (with or without the archive), or one task's. */
type ThreadFilter = { includeArchived: boolean } | { taskId: string };

export type SendTurn = Extract<AssistantRequest, { action: 'send' }>;
export type RegenerateTurn = Extract<AssistantRequest, { action: 'regenerate' }>;

const QuizCardsResultSchema = z.union([AssistantQuizCardsResponseSchema, ApiErrorResponseSchema]);

const call = <T>(body: AssistantRequest, schema: z.ZodType<T>, timeoutMs = ACTION_TIMEOUT_MS): Promise<T> =>
  invokeEdgeFunction('assistant-chat', body as unknown as Record<string, unknown>, schema, undefined, timeoutMs);

function extensionOf(file: File): string {
  if (file.type === 'application/pdf') return 'pdf';
  if (file.type === 'image/png') return 'png';
  if (file.type === 'image/webp') return 'webp';
  return 'jpg';
}

export class AssistantRepository extends BaseRepository {
  // --- Threads and messages -------------------------------------------------
  async listThreads(includeArchived: boolean): Promise<AssistantThread[]> {
    return this.readThreads('assistant_threads.list', { includeArchived });
  }

  /** The conversations opened from a task's page, newest first — archived ones too: they are still its. */
  async threadsOfTask(taskId: string): Promise<AssistantThread[]> {
    return this.readThreads('assistant_threads.ofTask', { taskId });
  }

  private async readThreads(operation: string, filter: ThreadFilter): Promise<AssistantThread[]> {
    for (let index = threadColumnSet; index < THREAD_COLUMN_SETS.length; index += 1) {
      const set = THREAD_COLUMN_SETS[index];
      if (!set) break;
      // A database without the link has no task conversations to show.
      if ('taskId' in filter && !set.tasks) return [];
      const newest = () => {
        const query = this.db.from('assistant_threads').select(set.columns).order('last_message_at', { ascending: false }).limit(MAX_THREADS);
        if ('taskId' in filter) return query.eq('task_id', filter.taskId);
        return filter.includeArchived ? query : query.is('archived_at', null);
      };
      // The student's own chats and the outside AIs' are read apart, so a busy AI never pushes an own chat off the list.
      const reads = await Promise.all(
        set.outside ? [newest().is('outside_client', null), newest().not('outside_client', 'is', null)] : [newest()],
      );
      const error = reads.find((read) => read.error)?.error ?? null;
      if (!error) {
        threadColumnSet = index;
        foldersReady = set.folders;
        effortReady = set.effort;
        return reads
          .flatMap((read) => read.data as unknown as ThreadRow[])
          .sort((a, b) => Date.parse(b.last_message_at) - Date.parse(a.last_message_at))
          .map(toThread);
      }
      if (error.code !== UNDEFINED_COLUMN || index === THREAD_COLUMN_SETS.length - 1) throw fromPostgrestError(error, operation);
    }
    return [];
  }

  async listMessages(threadId: string): Promise<AssistantMessage[]> {
    const rows = await this.execute(
      'assistant_messages.list',
      this.db.from('assistant_messages').select(MESSAGE_COLUMNS).eq('thread_id', threadId).order('created_at').limit(2_000),
    );
    return rows.map(toMessage);
  }

  async updateThread(
    threadId: string,
    fields: Partial<{
      title: string;
      activeLeafId: string;
      capabilities: AssistantCapabilities;
      llmModel: string | null;
      llmEffort: ReasoningEffort | null;
      folder: string | null;
      taskId: string | null;
      archived: boolean;
    }>,
  ): Promise<void> {
    if (fields.folder !== undefined) this.requireFolders();
    if (fields.llmEffort !== undefined && effortReady === false) {
      throw new AppError('validation', 'Sohbete düşünme seviyesi vermek için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    await this.execute(
      'assistant_threads.update',
      this.db
        .from('assistant_threads')
        .update({
          ...(fields.title !== undefined ? { title: fields.title } : {}),
          ...(fields.activeLeafId !== undefined ? { active_leaf_id: fields.activeLeafId } : {}),
          ...(fields.capabilities !== undefined ? { capabilities: fields.capabilities as unknown as Json } : {}),
          ...(fields.llmModel !== undefined ? { llm_model: fields.llmModel } : {}),
          ...(fields.llmEffort !== undefined ? { llm_effort: fields.llmEffort } : {}),
          ...(fields.folder !== undefined ? { folder: fields.folder } : {}),
          ...(fields.taskId !== undefined ? { task_id: fields.taskId } : {}),
          ...(fields.archived !== undefined ? { archived_at: fields.archived ? new Date().toISOString() : null } : {}),
        })
        .eq('id', threadId)
        .select('id'),
    );
  }

  /** Conversations moved into a group (null: out of any). */
  async moveThreads(threadIds: readonly string[], folder: string | null): Promise<void> {
    this.requireFolders();
    if (threadIds.length === 0) return;
    await this.execute('assistant_threads.moveThreads', this.db.from('assistant_threads').update({ folder }).in('id', [...threadIds]).select('id'));
  }

  /** A group renamed — every conversation in it moves to the new name — or, with null, taken apart. */
  async renameFolder(from: string, to: string | null): Promise<void> {
    this.requireFolders();
    await this.execute('assistant_threads.renameFolder', this.db.from('assistant_threads').update({ folder: to }).eq('folder', from).select('id'));
  }

  private requireFolders(): void {
    if (foldersReady === false) {
      throw new AppError('validation', 'Sohbet grupları için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    await this.execute('assistant_threads.delete', this.db.from('assistant_threads').delete().eq('id', threadId).select('id'));
  }

  /** Deletes a message and the branch below it. */
  async deleteMessage(messageId: string): Promise<void> {
    await this.execute('assistant_messages.delete', this.db.from('assistant_messages').delete().eq('id', messageId).select('id'));
  }

  // --- Turns and buttons ------------------------------------------------------
  async send(request: Omit<SendTurn, 'action'>): Promise<AssistantTurnResponse> {
    await this.renewTokenFor(TURN_TOKEN_LIFE_MS);
    return call({ action: 'send', ...request }, AssistantTurnResponseSchema, TURN_TIMEOUT_MS);
  }

  async regenerate(request: Omit<RegenerateTurn, 'action'>): Promise<AssistantTurnResponse> {
    await this.renewTokenFor(TURN_TOKEN_LIFE_MS);
    return call({ action: 'regenerate', ...request }, AssistantTurnResponseSchema, TURN_TIMEOUT_MS);
  }

  /** A session token that lasts at least `lifeMs` more, renewed now if it would not; a failed renewal leaves it as it is. */
  private async renewTokenFor(lifeMs: number): Promise<void> {
    const { data } = await this.db.auth.getSession();
    const expiresAt = data.session?.expires_at;
    if (!data.session || expiresAt === undefined || expiresAt * 1000 - Date.now() > lifeMs) return;
    await this.db.auth.refreshSession().catch(() => undefined);
  }

  cancel(answerId: string): Promise<AssistantCancelResponse> {
    return call({ action: 'cancel', answerId }, AssistantCancelResponseSchema);
  }

  starters(today: IsoDate): Promise<AssistantStartersResponse> {
    return call({ action: 'starters', today }, AssistantStartersResponseSchema);
  }

  cardAction(
    messageId: string,
    cardId: string,
    op: CardOp,
    today: IsoDate,
    selectedIds?: string[],
  ): Promise<AssistantCardActionResponse> {
    return call(
      { action: 'card_action', messageId, cardId, op, today, ...(selectedIds ? { selectedIds } : {}) },
      AssistantCardActionResponseSchema,
    );
  }

  saveArtifact(messageId: string, topicId: string, taskId: string | null): Promise<AssistantSaveArtifactResponse> {
    return call({ action: 'save_artifact', messageId, topicId, taskId, format: 'pdf' }, AssistantSaveArtifactResponseSchema);
  }

  // --- Documents: the page of a material or a research report ----------------
  /** A document the assistant wrote, with the conversation it is in; null when the answer has none (any more). */
  async document(messageId: string): Promise<AssistantDocument | null> {
    const row = await this.execute(
      'assistant_messages.document',
      this.db.from('assistant_messages').select('id, thread_id, canvas_artifact, created_at').eq('id', messageId).maybeSingle(),
    );
    if (!row) return null;
    const artifact = CanvasArtifactSchema.safeParse(row.canvas_artifact).data;
    if (!isDocumentArtifact(artifact)) return null;
    const thread = await this.execute(
      'assistant_threads.title',
      this.db.from('assistant_threads').select('title').eq('id', row.thread_id).maybeSingle(),
    );
    return { messageId: row.id, threadId: row.thread_id, threadTitle: thread?.title ?? null, createdAt: row.created_at, artifact };
  }

  /** A canvas quiz, with the conversation it is in; null when the answer has none (any more). */
  async quiz(messageId: string): Promise<AssistantQuiz | null> {
    const row = await this.execute(
      'assistant_messages.quiz',
      this.db.from('assistant_messages').select('id, thread_id, canvas_artifact, created_at').eq('id', messageId).maybeSingle(),
    );
    if (!row) return null;
    const artifact = CanvasArtifactSchema.safeParse(row.canvas_artifact).data;
    if (artifact?.kind !== 'quiz') return null;
    const thread = await this.execute(
      'assistant_threads.title',
      this.db.from('assistant_threads').select('title').eq('id', row.thread_id).maybeSingle(),
    );
    return { messageId: row.id, threadId: row.thread_id, threadTitle: thread?.title ?? null, createdAt: row.created_at, artifact };
  }

  /**
   * What a library file was saved from ("Eklere kaydet", or a quiz kept by
   * itself): a document's page, or a quiz's — each has a page of its own.
   */
  async documentOfAttachment(attachmentId: string): Promise<{ messageId: string; kind: 'document' | 'quiz' } | null> {
    const rows = await this.execute(
      'assistant_messages.documentOfAttachment',
      this.db
        .from('assistant_messages')
        .select('id, kind:canvas_artifact->>kind')
        .eq('canvas_artifact->>savedAttachmentId', attachmentId)
        .in('canvas_artifact->>kind', ['material', 'research_report', 'quiz'])
        .limit(1),
    );
    const [first] = rows;
    return first ? { messageId: first.id, kind: first.kind === 'quiz' ? 'quiz' : 'document' } : null;
  }

  updateArtifact(messageId: string, changes: ArtifactChanges): Promise<AssistantUpdateArtifactResponse> {
    return call({ action: 'update_artifact', messageId, changes }, AssistantUpdateArtifactResponseSchema);
  }

  /** The PDF "Eklere kaydet" would keep, with unsaved edits laid over it — nothing is kept. */
  previewArtifact(messageId: string, draft?: ArtifactChanges): Promise<AssistantPreviewArtifactResponse> {
    return call({ action: 'preview_artifact', messageId, ...(draft ? { draft } : {}) }, AssistantPreviewArtifactResponseSchema);
  }

  /** "Yanlışları karta çevir": a finished quiz's wrong answers as cards. */
  async quizCards(messageId: string): Promise<AssistantQuizCardsResponse> {
    // A writer turns the wrong answers into their twins: kept alive, its failure in the body.
    const result = await call({ action: 'quiz_cards', messageId }, QuizCardsResultSchema, QUIZ_CARDS_TIMEOUT_MS);
    if ('error' in result) {
      throw new AppError(result.error.code === 'rate_limited' ? 'rate_limited' : 'server', result.error.message, { requestId: result.error.requestId });
    }
    return result;
  }

  /** "Yanlışları hata defterine yaz": each wrong answer an entry, with the key as its correction. */
  quizMistakes(messageId: string): Promise<AssistantQuizMistakesResponse> {
    return call({ action: 'quiz_mistakes', messageId }, AssistantQuizMistakesResponseSchema);
  }

  quizResult(messageId: string, answers: QuizAnswer[], today: IsoDate): Promise<AssistantQuizResultResponse> {
    return call({ action: 'quiz_result', messageId, answers, today }, AssistantQuizResultResponseSchema);
  }

  addDirective(text: string): Promise<AssistantAddDirectiveResponse> {
    return call({ action: 'add_directive', text }, AssistantAddDirectiveResponseSchema);
  }

  refreshMcp(serverId: string): Promise<AssistantMcpRefreshResponse> {
    return call({ action: 'mcp_refresh', serverId }, AssistantMcpRefreshResponseSchema);
  }

  /** The model catalogue the telemetry bar picks from (shared with Settings' own list). */
  models(): Promise<LlmModelsResponse> {
    return invokeEdgeFunction('llm-models', {}, LlmModelsResponseSchema);
  }

  // --- Files in the composer ---------------------------------------------------
  async uploadFile(file: File): Promise<ComposerFile> {
    if (!ACCEPTED_FILE_TYPES.includes(file.type)) {
      throw new AppError('validation', 'Yalnızca PDF, JPEG, PNG ve WebP eklenebilir.');
    }
    if (file.size > MAX_FILE_BYTES) throw new AppError('validation', `"${file.name}" 20 MB'tan büyük.`);
    const userId = await this.requireUserId();
    const id = crypto.randomUUID();
    const path = `${userId}/${id}.${extensionOf(file)}`;
    const { error: uploadError } = await this.db.storage.from(CHAT_FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) throw new AppError('server', `"${file.name}" yüklenemedi.`, { cause: uploadError });
    try {
      await this.execute(
        'assistant_files.insert',
        this.db
          .from('assistant_files')
          .insert({ id, user_id: userId, storage_path: path, original_filename: file.name.slice(0, 255) || 'dosya', mime_type: file.type, size_bytes: file.size })
          .select('id'),
      );
    } catch (error) {
      await this.db.storage.from(CHAT_FILE_BUCKET).remove([path]);
      throw error;
    }
    return { id, filename: file.name, mimeType: file.type, sizeBytes: file.size };
  }

  /** A file taken back before sending: its row goes, and its object with it (the table's trigger). */
  async removeFile(fileId: string): Promise<void> {
    await this.execute('assistant_files.delete', this.db.from('assistant_files').delete().eq('id', fileId).is('message_id', null).select('id'));
  }

  /** A short-lived link to a file of the conversation, for the preview. */
  async fileUrl(fileId: string): Promise<{ url: string; mimeType: string; filename: string }> {
    const row = await this.execute(
      'assistant_files.get',
      this.db.from('assistant_files').select('storage_path, mime_type, original_filename').eq('id', fileId).single(),
    );
    const { data, error } = await this.db.storage.from(CHAT_FILE_BUCKET).createSignedUrl(row.storage_path, 600);
    if (error || !data) throw new AppError('server', 'Dosya açılamadı.', { cause: error });
    return { url: data.signedUrl, mimeType: row.mime_type, filename: row.original_filename };
  }

  async filesOfMessages(messageIds: readonly string[]): Promise<Map<string, ComposerFile[]>> {
    if (messageIds.length === 0) return new Map();
    const rows = await this.execute(
      'assistant_files.of_messages',
      this.db.from('assistant_files').select('id, message_id, original_filename, mime_type, size_bytes').in('message_id', [...messageIds]),
    );
    const out = new Map<string, ComposerFile[]>();
    for (const row of rows) {
      if (!row.message_id) continue;
      out.set(row.message_id, [
        ...(out.get(row.message_id) ?? []),
        { id: row.id, filename: row.original_filename, mimeType: row.mime_type, sizeBytes: row.size_bytes },
      ]);
    }
    return out;
  }

  // --- Memory and standing rules -----------------------------------------------
  async listMemories(): Promise<AssistantMemory[]> {
    const rows = await this.execute(
      'assistant_memories.list',
      this.db.from('assistant_memories').select('id, kind, body, source, created_at').order('created_at', { ascending: false }).limit(200),
    );
    return rows.map((row) => ({
      id: row.id,
      kind: readMemoryKind(row.kind),
      body: row.body,
      source: row.source === 'assistant' ? 'assistant' : 'student',
      createdAt: row.created_at,
    }));
  }

  async addMemory(input: AssistantMemoryInput): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'assistant_memories.insert',
      this.db.from('assistant_memories').insert({ id: crypto.randomUUID(), user_id: userId, kind: input.kind, body: input.body }).select('id'),
    );
  }

  async updateMemory(id: string, input: AssistantMemoryInput): Promise<void> {
    await this.execute(
      'assistant_memories.update',
      this.db.from('assistant_memories').update({ kind: input.kind, body: input.body }).eq('id', id).select('id'),
    );
  }

  async deleteMemory(id: string): Promise<void> {
    await this.execute('assistant_memories.delete', this.db.from('assistant_memories').delete().eq('id', id).select('id'));
  }

  async listStandingRules(): Promise<StandingRule[]> {
    const rows = await this.execute(
      'plan_standing_directives.list',
      this.db.from('plan_standing_directives').select('id, label, created_at, source_message_id').order('created_at', { ascending: false }),
    );
    return rows.map((row) => ({ id: row.id, label: row.label, createdAt: row.created_at, sourceMessageId: row.source_message_id }));
  }

  async deleteStandingRule(id: string): Promise<void> {
    await this.execute('plan_standing_directives.delete', this.db.from('plan_standing_directives').delete().eq('id', id).select('id'));
  }

  // --- MCP servers ---------------------------------------------------------------
  async listMcpServers(): Promise<McpServer[]> {
    const rows = await this.execute(
      'assistant_mcp_servers.list',
      this.db
        .from('assistant_mcp_servers')
        .select('id, name, label, url, transport, enabled, allowed_tools, tool_catalog, token_hint, last_checked_at, last_error')
        .order('name'),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      label: row.label,
      url: row.url,
      transport: row.transport === 'sse' ? 'sse' : 'streamable_http',
      enabled: row.enabled,
      allowedTools: row.allowed_tools,
      tools: readToolCatalog(row.tool_catalog),
      tokenHint: row.token_hint,
      lastCheckedAt: row.last_checked_at,
      lastError: row.last_error,
    }));
  }

  async addMcpServer(input: McpServerInput): Promise<string> {
    const parsed = McpServerInputSchema.parse(input);
    const userId = await this.requireUserId();
    const id = crypto.randomUUID();
    await this.execute(
      'assistant_mcp_servers.insert',
      this.db
        .from('assistant_mcp_servers')
        .insert({ id, user_id: userId, name: parsed.name, label: parsed.label, url: parsed.url, transport: parsed.transport, enabled: parsed.enabled, allowed_tools: parsed.allowedTools })
        .select('id'),
    );
    return id;
  }

  async updateMcpServer(id: string, fields: Partial<{ enabled: boolean; allowedTools: string[] | null; label: string }>): Promise<void> {
    await this.execute(
      'assistant_mcp_servers.update',
      this.db
        .from('assistant_mcp_servers')
        .update({
          ...(fields.enabled !== undefined ? { enabled: fields.enabled } : {}),
          ...(fields.allowedTools !== undefined ? { allowed_tools: fields.allowedTools } : {}),
          ...(fields.label !== undefined ? { label: fields.label } : {}),
        })
        .eq('id', id)
        .select('id'),
    );
  }

  async deleteMcpServer(id: string): Promise<void> {
    await this.execute('assistant_mcp_servers.delete', this.db.from('assistant_mcp_servers').delete().eq('id', id).select('id'));
  }

  async setMcpToken(id: string, token: string): Promise<void> {
    await this.execute('set_mcp_server_token', this.db.rpc('set_mcp_server_token', { p_server_id: id, p_token: token }));
  }

  async clearMcpToken(id: string): Promise<void> {
    await this.execute('clear_mcp_server_token', this.db.rpc('clear_mcp_server_token', { p_server_id: id }));
  }

  // --- What a question can point at --------------------------------------------
  /**
   * Tasks by id, as chips: for a task outside the @ menu's weeks — an old
   * one, or one far ahead — that a question is handed pointing at.
   */
  async taskRefs(ids: readonly string[]): Promise<{ id: string; title: string; dueDate: IsoDate; topicId: string }[]> {
    if (ids.length === 0) return [];
    const rows = await this.execute('assistant.taskRefs', this.db.from('tasks').select('id, title, due_date, topic_id').in('id', [...ids]));
    return rows.map((row) => ({ id: row.id, title: row.title, dueDate: row.due_date, topicId: row.topic_id }));
  }

  /**
   * Canvas quizzes by their answer's id, as chips: "Notlarımı asistana sor"
   * points the question at a quiz and the notes written on it.
   */
  async quizRefs(messageIds: readonly string[]): Promise<{ id: string; title: string; notes: number }[]> {
    if (messageIds.length === 0) return [];
    const [messages, notes] = await Promise.all([
      this.execute('assistant.quizRefs', this.db.from('assistant_messages').select('id, canvas_artifact').in('id', [...messageIds])),
      this.db
        .from('quiz_notes')
        .select('message_id')
        .in('message_id', [...messageIds])
        .then(({ data }) => data ?? []),
    ]);
    return messages.flatMap((row) => {
      const canvas = row.canvas_artifact as { kind?: unknown; title?: unknown } | null;
      if (canvas?.kind !== 'quiz' || typeof canvas.title !== 'string') return [];
      return [{ id: row.id, title: canvas.title, notes: notes.filter((note) => note.message_id === row.id).length }];
    });
  }

  async mentionables(today: IsoDate): Promise<Mentionables> {
    const from = new Date(`${today}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - 21);
    const until = new Date(`${today}T00:00:00Z`);
    until.setUTCDate(until.getUTCDate() + 28);
    const [courses, topics, exams, tasks, attachments, mistakes, notes] = await Promise.all([
      this.execute('mentionables.courses', this.db.from('courses').select('id, name, code').order('name')),
      this.execute(
        'mentionables.topics',
        this.db.from('topics').select('id, title, week_number, position, course_id').order('week_number', { nullsFirst: false }).order('position').limit(1_500),
      ),
      this.execute('mentionables.exams', this.db.from('exams').select('id, title, exam_date, course_id').order('exam_date').limit(200)),
      this.execute(
        'mentionables.tasks',
        this.db
          .from('tasks')
          .select('id, title, due_date, topic_id, status, type')
          .gte('due_date', from.toISOString().slice(0, 10))
          .lte('due_date', until.toISOString().slice(0, 10))
          .order('due_date')
          .limit(600),
      ),
      // A MAS project's files are not the study assistant's (a database without project folders lists them all).
      this.db
        .from('attachments')
        .select('id, title, kind, topic_id, course_id, task_id, mime_type')
        .is('mas_project_id', null)
        .order('created_at', { ascending: false })
        .limit(600)
        .then(async ({ data, error }) => {
          if (!error) return data;
          if (error.code !== '42703') throw fromPostgrestError(error, 'mentionables.attachments');
          return this.execute(
            'mentionables.attachments',
            this.db.from('attachments').select('id, title, kind, topic_id, course_id, task_id, mime_type').order('created_at', { ascending: false }).limit(600),
          );
        }),
      this.execute(
        'mentionables.mistakes',
        this.db.from('topic_mistakes').select('id, body, topic_id, resolved_at').order('created_at', { ascending: false }).limit(400),
      ),
      // Notes (20261021000100): a database without them yet lists none. A MAS project's notes are not the
      // study assistant's either (a database without note projects, 20261102000000, lists them all).
      this.db
        .from('notes')
        .select('id, title, topic_id, course_id, origin')
        .is('mas_project_id', null)
        .order('updated_at', { ascending: false })
        .limit(600)
        .then(async ({ data, error }) => {
          if (!error) return data;
          if (error.code !== '42703') return [];
          const { data: all } = await this.db.from('notes').select('id, title, topic_id, course_id, origin').order('updated_at', { ascending: false }).limit(600);
          return all ?? [];
        }),
    ]);
    return {
      courses: courses.map((row) => ({ id: row.id, name: row.name, code: row.code })),
      topics: topics.map((row) => ({ id: row.id, title: row.title, week: row.week_number, position: row.position, courseId: row.course_id })),
      exams: exams.map((row) => ({ id: row.id, title: row.title, date: row.exam_date, courseId: row.course_id })),
      tasks: tasks.map((row) => ({ id: row.id, title: row.title, dueDate: row.due_date, topicId: row.topic_id, status: row.status, type: row.type })),
      attachments: attachments.map((row) => ({ id: row.id, title: row.title, kind: row.kind === 'link' ? 'link' : 'file', topicId: row.topic_id, courseId: row.course_id, taskId: row.task_id, mimeType: row.mime_type })),
      mistakes: mistakes.map((row) => ({ id: row.id, body: row.body, topicId: row.topic_id, resolved: row.resolved_at !== null })),
      notes: notes.map((row) => ({ id: row.id, title: row.title, topicId: row.topic_id, courseId: row.course_id, fromAssistant: row.origin === 'assistant' })),
    };
  }
}

export const assistantRepository = new AssistantRepository();
