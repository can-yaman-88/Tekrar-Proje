import type {
  ArtifactChanges,
  AssistantCapabilities,
  AssistantInvalidation,
  AssistantMemoryInput,
  CardOp,
  McpServerInput,
  QuizAnswer,
} from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { assistantRepository, type RegenerateTurn, type SendTurn } from '../data/assistant.repository';
import {
  type AnswerWatch,
  type AssistantMessage,
  type AssistantQuiz,
  type AssistantThread,
  finishedSince,
  INVALIDATION_ROOTS,
  markStalled,
  threadBusy,
} from '../domain/assistant';

export const assistantKeys = {
  all: ['assistant'] as const,
  threads: (archived: boolean) => ['assistant', 'threads', archived] as const,
  /** Under 'threads': whatever refreshes or patches the thread list reaches a task's conversations too. */
  taskThreads: (taskId: string) => ['assistant', 'threads', 'task', taskId] as const,
  taskRef: (taskId: string) => ['assistant', 'task-ref', taskId] as const,
  messages: (threadId: string) => ['assistant', 'messages', threadId] as const,
  files: (threadId: string, messageIds: string) => ['assistant', 'files', threadId, messageIds] as const,
  starters: (today: IsoDate) => ['assistant', 'starters', today] as const,
  memories: () => ['assistant', 'memories'] as const,
  rules: () => ['assistant', 'rules'] as const,
  mcp: () => ['assistant', 'mcp'] as const,
  mentionables: (today: IsoDate) => ['assistant', 'mentionables', today] as const,
  document: (messageId: string) => ['assistant', 'document', messageId] as const,
  quiz: (messageId: string) => ['assistant', 'quiz', messageId] as const,
  documentOfAttachment: (attachmentId: string) => ['assistant', 'document-of', attachmentId] as const,
  // Shared with Settings' model list: one fetch of the catalogue serves both.
  models: ['llm-models', 'full-catalogue'] as const,
};

/** How often a thread with an answer in progress is read again: the trace grows line by line. */
const LIVE_REFRESH_MS = 900;

/** Every running answer this tab has watched, by message id (unique across threads). */
const answerWatch: AnswerWatch = new Map();

/** Refreshes what the assistant says it changed, so every screen shows it without a reload. */
export async function refreshChanged(queryClient: QueryClient, families: readonly AssistantInvalidation[]): Promise<void> {
  const roots = new Set(families.flatMap((family) => INVALIDATION_ROOTS[family]));
  await Promise.all([...roots].map((root) => queryClient.invalidateQueries({ queryKey: [root] })));
}

export function useAssistantThreads(includeArchived = false) {
  return useQuery({
    queryKey: assistantKeys.threads(includeArchived),
    queryFn: () => assistantRepository.listThreads(includeArchived),
  });
}

/**
 * A thread's messages. While an answer is being written (or a new thread is
 * still being opened by the server) it is read again every second, so the
 * trace, the cards and the answer appear as they are made. An answer whose
 * server went away is shown failed once its row stops moving (markStalled).
 */
/** The conversations opened from a task's page ("Asistanla çalış"), shown among its attachments. */
export function useTaskThreads(taskId: string | null) {
  return useQuery({
    queryKey: assistantKeys.taskThreads(taskId ?? 'none'),
    queryFn: () => assistantRepository.threadsOfTask(taskId ?? ''),
    enabled: taskId !== null,
  });
}

/** A task's name for a conversation opened from it — any task, not only the @ menu's weeks. */
export function useTaskRef(taskId: string | null) {
  return useQuery({
    queryKey: assistantKeys.taskRef(taskId ?? 'none'),
    queryFn: async () => (await assistantRepository.taskRefs([taskId ?? ''])).at(0) ?? null,
    enabled: taskId !== null,
    staleTime: 5 * 60_000,
  });
}

export function useThreadMessages(threadId: string | null, waiting = false) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: assistantKeys.messages(threadId ?? 'none'),
    queryFn: async () => {
      const messages = await assistantRepository.listMessages(threadId ?? '');
      // An answer this tab watched being written is done: what it changed is refreshed. A long one was
      // handed on between server workers and finished after its request returned — the row is the only news.
      const finished = finishedSince(messages, answerWatch);
      if (finished.length > 0) void refreshChanged(queryClient, finished);
      return markStalled(messages, answerWatch, Date.now());
    },
    enabled: threadId !== null,
    staleTime: 5_000,
    refetchInterval: (query) => (waiting || threadBusy(query.state.data ?? []) ? LIVE_REFRESH_MS : false),
  });
}

export function useMessageFiles(threadId: string | null, messageIds: readonly string[]) {
  const key = [...messageIds].sort().join(',');
  return useQuery({
    queryKey: assistantKeys.files(threadId ?? 'none', key),
    queryFn: () => assistantRepository.filesOfMessages(messageIds),
    enabled: threadId !== null && messageIds.length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useAssistantStarters(today: IsoDate, enabled = true) {
  return useQuery({
    queryKey: assistantKeys.starters(today),
    queryFn: () => assistantRepository.starters(today),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useAssistantMemories() {
  return useQuery({ queryKey: assistantKeys.memories(), queryFn: () => assistantRepository.listMemories() });
}

export function useStandingRules() {
  return useQuery({ queryKey: assistantKeys.rules(), queryFn: () => assistantRepository.listStandingRules() });
}

export function useMcpServers() {
  return useQuery({ queryKey: assistantKeys.mcp(), queryFn: () => assistantRepository.listMcpServers() });
}

export function useMentionables(today: IsoDate) {
  return useQuery({
    queryKey: assistantKeys.mentionables(today),
    queryFn: () => assistantRepository.mentionables(today),
    staleTime: 2 * 60_000,
  });
}

export function useModelCatalogue() {
  return useQuery({ queryKey: assistantKeys.models, queryFn: () => assistantRepository.models(), staleTime: 60 * 60_000 });
}

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------
export type SendVariables = Omit<SendTurn, 'action'>;
export type RegenerateVariables = Omit<RegenerateTurn, 'action'> & { threadId: string };

export function useSendTurn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['assistant', 'send'],
    // The server decides: offline it must fail at once, never queue a question.
    networkMode: 'always',
    retry: false,
    mutationFn: (variables: SendVariables) => assistantRepository.send(variables),
    onSuccess: async (response) => {
      await Promise.all([
        refreshChanged(queryClient, response.invalidate),
        queryClient.invalidateQueries({ queryKey: assistantKeys.messages(response.threadId) }),
        queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] }),
      ]);
    },
    onSettled: (_response, _error, variables) => {
      const threadId = variables.threadId ?? variables.newThreadId;
      if (threadId) void queryClient.invalidateQueries({ queryKey: assistantKeys.messages(threadId) });
    },
  });
}

export function useRegenerate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['assistant', 'regenerate'],
    networkMode: 'always',
    retry: false,
    mutationFn: ({ threadId: _threadId, ...variables }: RegenerateVariables) => assistantRepository.regenerate(variables),
    onSettled: async (response, _error, variables) => {
      if (response) await refreshChanged(queryClient, response.invalidate);
      await queryClient.invalidateQueries({ queryKey: assistantKeys.messages(variables.threadId) });
    },
  });
}

export function useCancelAnswer() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ answerId }: { answerId: string; threadId: string }) => assistantRepository.cancel(answerId),
    onSettled: (_response, _error, variables) => queryClient.invalidateQueries({ queryKey: assistantKeys.messages(variables.threadId) }),
  });
}

/** Writes a message back into the cached thread without waiting for a read. */
function patchMessage(queryClient: QueryClient, threadId: string, messageId: string, patch: Partial<AssistantMessage>) {
  queryClient.setQueryData<AssistantMessage[]>(assistantKeys.messages(threadId), (messages) =>
    messages?.map((message) => (message.id === messageId ? { ...message, ...patch } : message)),
  );
}

export function useCardAction() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({
      messageId,
      cardId,
      op,
      today,
      selectedIds,
    }: {
      threadId: string;
      messageId: string;
      cardId: string;
      op: CardOp;
      today: IsoDate;
      selectedIds?: string[];
    }) => assistantRepository.cardAction(messageId, cardId, op, today, selectedIds),
    onSuccess: async (response, variables) => {
      patchMessage(queryClient, variables.threadId, variables.messageId, { cards: response.cards });
      await refreshChanged(queryClient, response.invalidate);
    },
    onError: (_error, variables) => queryClient.invalidateQueries({ queryKey: assistantKeys.messages(variables.threadId) }),
  });
}

export function useSaveArtifact() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ messageId, topicId, taskId }: { threadId: string; messageId: string; topicId: string; taskId: string | null }) =>
      assistantRepository.saveArtifact(messageId, topicId, taskId),
    onSuccess: async (response, variables) => {
      await Promise.all([
        refreshChanged(queryClient, response.invalidate),
        queryClient.invalidateQueries({ queryKey: assistantKeys.messages(variables.threadId) }),
        // A quiz's page says where it was kept.
        queryClient.invalidateQueries({ queryKey: assistantKeys.quiz(variables.messageId) }),
      ]);
    },
  });
}

/** A document the assistant wrote, for its own page (and the center peek). */
export function useAssistantDocument(messageId: string | null) {
  return useQuery({
    queryKey: assistantKeys.document(messageId ?? 'none'),
    queryFn: () => assistantRepository.document(messageId ?? ''),
    enabled: messageId !== null,
  });
}

/** A canvas quiz, for its own page (and the center peek away from its conversation). */
export function useAssistantQuiz(messageId: string | null) {
  return useQuery({
    queryKey: assistantKeys.quiz(messageId ?? 'none'),
    queryFn: () => assistantRepository.quiz(messageId ?? ''),
    enabled: messageId !== null,
  });
}

/** What a library file was saved from (a document or a quiz), for a link back from the file's page. */
export function useDocumentOfAttachment(attachmentId: string | null, enabled = true) {
  return useQuery({
    queryKey: assistantKeys.documentOfAttachment(attachmentId ?? 'none'),
    queryFn: () => assistantRepository.documentOfAttachment(attachmentId ?? ''),
    enabled: enabled && attachmentId !== null,
    staleTime: 5 * 60_000,
  });
}

/** "Kaydet" on the document page: stored on the answer; the page, the canvas and the chat show it. */
export function useUpdateArtifact() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ messageId, changes }: { threadId: string; messageId: string; changes: ArtifactChanges }) =>
      assistantRepository.updateArtifact(messageId, changes),
    onSuccess: async (response, variables) => {
      patchMessage(queryClient, variables.threadId, variables.messageId, { canvas: response.artifact });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: assistantKeys.document(variables.messageId) }),
        refreshChanged(queryClient, response.invalidate),
      ]);
    },
  });
}

/** "Önizle": the PDF as it would be kept, unsaved edits included. */
export function usePreviewArtifact() {
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ messageId, draft }: { messageId: string; draft?: ArtifactChanges }) => assistantRepository.previewArtifact(messageId, draft),
  });
}

/** "Yanlışları karta çevir" under a finished quiz. */
export function useQuizCards() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (messageId: string) => assistantRepository.quizCards(messageId),
    onSuccess: (response) => refreshChanged(queryClient, response.invalidate),
  });
}

export function useQuizMistakes() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (messageId: string) => assistantRepository.quizMistakes(messageId),
    onSuccess: (response) => refreshChanged(queryClient, response.invalidate),
  });
}

export function useQuizResult() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ messageId, answers, today }: { threadId: string; messageId: string; answers: QuizAnswer[]; today: IsoDate }) =>
      assistantRepository.quizResult(messageId, answers, today),
    onSuccess: async (response, variables) => {
      patchMessage(queryClient, variables.threadId, variables.messageId, { canvas: response.artifact });
      // The quiz's own page (or a peek of it) shows the score at once too.
      queryClient.setQueryData<AssistantQuiz | null>(assistantKeys.quiz(variables.messageId), (quiz) =>
        quiz ? { ...quiz, artifact: response.artifact } : quiz,
      );
      await refreshChanged(queryClient, response.invalidate);
      // The wrong answers' twin cards are written after the score: Kartlar looks again once they had the time.
      if (response.cardsPending > 0) {
        for (const delay of [45_000, 100_000]) setTimeout(() => void refreshChanged(queryClient, ['cards']), delay);
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Threads
// ---------------------------------------------------------------------------
export function useUpdateThread() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({
      threadId,
      ...fields
    }: { threadId: string } & Partial<{
      title: string;
      activeLeafId: string;
      capabilities: AssistantCapabilities;
      llmModel: string | null;
      llmEffort: ReasoningEffort | null;
      folder: string | null;
      taskId: string | null;
      archived: boolean;
    }>) =>
      assistantRepository.updateThread(threadId, fields),
    onMutate: async ({ threadId, ...fields }) => {
      await queryClient.cancelQueries({ queryKey: ['assistant', 'threads'] });
      const snapshot = queryClient.getQueriesData<AssistantThread[]>({ queryKey: ['assistant', 'threads'] });
      for (const [key, threads] of snapshot) {
        queryClient.setQueryData<AssistantThread[]>(
          key,
          threads?.map((thread) =>
            thread.id !== threadId
              ? thread
              : {
                  ...thread,
                  ...(fields.title !== undefined ? { title: fields.title } : {}),
                  ...(fields.activeLeafId !== undefined ? { activeLeafId: fields.activeLeafId } : {}),
                  ...(fields.capabilities !== undefined ? { capabilities: fields.capabilities } : {}),
                  ...(fields.llmModel !== undefined ? { llmModel: fields.llmModel } : {}),
                  ...(fields.llmEffort !== undefined ? { llmEffort: fields.llmEffort } : {}),
                  ...(fields.folder !== undefined ? { folder: fields.folder } : {}),
                  ...(fields.taskId !== undefined ? { taskId: fields.taskId } : {}),
                  ...(fields.archived !== undefined ? { archivedAt: fields.archived ? new Date().toISOString() : null } : {}),
                },
          ),
        );
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      for (const [key, threads] of context?.snapshot ?? []) queryClient.setQueryData(key, threads);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] }),
  });
}

/** Writes a change to every cached thread list at once; returns what to put back if the write fails. */
async function patchThreads(queryClient: QueryClient, change: (thread: AssistantThread) => AssistantThread) {
  await queryClient.cancelQueries({ queryKey: ['assistant', 'threads'] });
  const snapshot = queryClient.getQueriesData<AssistantThread[]>({ queryKey: ['assistant', 'threads'] });
  for (const [key, threads] of snapshot) queryClient.setQueryData<AssistantThread[]>(key, threads?.map(change));
  return { snapshot };
}

/** Conversations moved into a group (null: out of it). Shown at once, put back on failure. */
export function useMoveThreads() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ threadIds, folder }: { threadIds: readonly string[]; folder: string | null }) => assistantRepository.moveThreads(threadIds, folder),
    onMutate: ({ threadIds, folder }) => patchThreads(queryClient, (thread) => (threadIds.includes(thread.id) ? { ...thread, folder } : thread)),
    onError: (_error, _variables, context) => {
      for (const [key, threads] of context?.snapshot ?? []) queryClient.setQueryData(key, threads);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] }),
  });
}

/** A group renamed for every conversation in it, or (to: null) taken apart. Shown at once, put back on failure. */
export function useRenameFolder() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ from, to }: { from: string; to: string | null }) => assistantRepository.renameFolder(from, to),
    onMutate: ({ from, to }) => patchThreads(queryClient, (thread) => (thread.folder === from ? { ...thread, folder: to } : thread)),
    onError: (_error, _variables, context) => {
      for (const [key, threads] of context?.snapshot ?? []) queryClient.setQueryData(key, threads);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] }),
  });
}

export function useDeleteThread() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (threadId: string) => assistantRepository.deleteThread(threadId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] }),
  });
}

export function useDeleteMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ messageId }: { threadId: string; messageId: string }) => assistantRepository.deleteMessage(messageId),
    onSettled: (_r, _e, variables) => queryClient.invalidateQueries({ queryKey: assistantKeys.messages(variables.threadId) }),
  });
}

// ---------------------------------------------------------------------------
// Memory drawer
// ---------------------------------------------------------------------------
export function useAddMemory() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (input: AssistantMemoryInput) => assistantRepository.addMemory(input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.memories() }),
  });
}

export function useUpdateMemory() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ id, ...input }: AssistantMemoryInput & { id: string }) => assistantRepository.updateMemory(id, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.memories() }),
  });
}

export function useDeleteMemory() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => assistantRepository.deleteMemory(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.memories() }),
  });
}

export function useAddStandingRule() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (text: string) => assistantRepository.addDirective(text),
    onSettled: () => refreshChanged(queryClient, ['directives']),
  });
}

export function useDeleteStandingRule() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => assistantRepository.deleteStandingRule(id),
    onSettled: () => refreshChanged(queryClient, ['directives']),
  });
}

// ---------------------------------------------------------------------------
// MCP connections
// ---------------------------------------------------------------------------
export function useAddMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ input, token }: { input: McpServerInput; token: string | null }) => {
      const id = await assistantRepository.addMcpServer(input);
      if (token) await assistantRepository.setMcpToken(id, token);
      return id;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.mcp() }),
  });
}

export function useUpdateMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ id, ...fields }: { id: string } & Partial<{ enabled: boolean; allowedTools: string[] | null; label: string }>) =>
      assistantRepository.updateMcpServer(id, fields),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.mcp() }),
  });
}

export function useDeleteMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => assistantRepository.deleteMcpServer(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.mcp() }),
  });
}

export function useSetMcpToken() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ id, token }: { id: string; token: string | null }) =>
      token ? assistantRepository.setMcpToken(id, token) : assistantRepository.clearMcpToken(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.mcp() }),
  });
}

export function useRefreshMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (id: string) => assistantRepository.refreshMcp(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: assistantKeys.mcp() }),
  });
}

// ---------------------------------------------------------------------------
// Files in the composer
// ---------------------------------------------------------------------------
export function useUploadChatFile() {
  return useMutation({ networkMode: 'always', retry: false, mutationFn: (file: File) => assistantRepository.uploadFile(file) });
}

export function useRemoveChatFile() {
  return useMutation({ networkMode: 'always', mutationFn: (fileId: string) => assistantRepository.removeFile(fileId) });
}

export const openChatFile = (fileId: string) => assistantRepository.fileUrl(fileId);
