import {
  type AssistantCapabilities,
  AssistantCapabilitiesSchema,
  type AssistantCitation,
  CANVAS_TAB_OF,
  type CanvasTab,
  type CardOp,
  DEFAULT_ASSISTANT_CAPABILITIES,
  isAnswerInProgress,
} from '@contracts/assistant.contract';
import {
  type AssistantMessage,
  assistantRepository,
  branchOf,
  leafShowing,
  mentionFor,
  type MentionOption,
  openChatFile,
  threadBusy,
  type TurnInFlight,
  turnsInFlight,
  useAssistantThreads,
  useCancelAnswer,
  useCardAction,
  useMentionables,
  useRegenerate,
  useSendTurn,
  useTaskRef,
  useThreadMessages,
  useTurnsInFlight,
  useUpdateThread,
  withTurnsInFlight,
} from '@entities/assistant';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import { cardRepository } from '@entities/card';
import { pastExamRepository } from '@entities/past-exam';
import { type AskInput, type ChatActions, cardOpKey } from '@features/assistant-cards';
import type { ComposerDraft, ComposerHandle } from '@features/assistant-omnibox';
import type { CanvasSelection } from '@widgets/assistant-canvas';
import type { PendingQuestion } from '@widgets/assistant-chat';
import type { MemoryTab } from '@widgets/assistant-memory';
import { askPermission, assistantThreadPath, cardsPath, coursePath, examAnalysisPath, examPath, filePath, filesPath, notePath, paths, taskPath, THREAD_MESSAGE_PARAM, topicPath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { localStore } from '@shared/lib/storage';
import { showToast } from '@shared/lib/toast';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';

const CAPABILITIES_KEY = 'tekrar.assistant.capabilities';
const CANVAS_OPEN_KEY = 'tekrar.assistant.canvas-open';
const SEND_STATE_KEY = 'tekrar.assistant.send-state';
/** Threads whose "📋 Durum" choice is remembered; older ones fall back to the last choice. */
const SEND_STATE_THREADS = 200;
const isCapabilities = (value: unknown): value is AssistantCapabilities => AssistantCapabilitiesSchema.safeParse(value).success;
const isFlag = (value: unknown): value is boolean => typeof value === 'boolean';

/** "📋 Durumu gönder", per thread in this browser, and the last choice for a new one. Off until turned on. */
interface SendStateMemory {
  last: boolean;
  threads: Record<string, boolean>;
}
const isSendStateMemory = (value: unknown): value is SendStateMemory =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as SendStateMemory).last === 'boolean' &&
  typeof (value as SendStateMemory).threads === 'object' &&
  (value as SendStateMemory).threads !== null &&
  Object.values((value as SendStateMemory).threads).every(isFlag);

function rememberSendState(memory: SendStateMemory, threadId: string | null, on: boolean): SendStateMemory {
  const threads = threadId ? { ...memory.threads, [threadId]: on } : memory.threads;
  const kept = Object.entries(threads).slice(-SEND_STATE_THREADS);
  return { last: on, threads: Object.fromEntries(kept) };
}

/**
 * Rows a question points at, as chips, in the order given: @ rows from what
 * the composer already knows, past exam questions and cards read by id.
 */
async function resolveRefs(
  entries: readonly { kind: string; id: string; tag?: string }[],
  source: Parameters<typeof mentionFor>[0] | undefined,
): Promise<MentionOption[]> {
  const ids = (kind: string) => entries.filter((entry) => entry.kind === kind).map((entry) => entry.id);
  // A task outside the @ menu's weeks (an old one, one far ahead) is read by id.
  const unknownTasks = ids('task').filter((id) => !source || !mentionFor(source, 'task', id));
  const [questions, cards, tasks, quizzes] = await Promise.all([
    pastExamRepository.questionRefs(ids('question')).catch(() => []),
    cardRepository.cardRefs(ids('card')).catch(() => []),
    assistantRepository.taskRefs(unknownTasks).catch(() => []),
    assistantRepository.quizRefs(ids('quiz')).catch(() => []),
  ]);
  const refs: MentionOption[] = [];
  for (const entry of entries) {
    let option: MentionOption | null = null;
    if (entry.kind === 'question') {
      const row = questions.find((question) => question.id === entry.id);
      option = row ? { kind: 'question', id: row.id, label: row.label, detail: row.detail, group: 'Çıkmış sorular' } : null;
    } else if (entry.kind === 'card') {
      const row = cards.find((card) => card.id === entry.id);
      option = row ? { kind: 'card', id: row.id, label: row.label, detail: row.detail, group: 'Kartlar' } : null;
    } else if (entry.kind === 'quiz') {
      const row = quizzes.find((quiz) => quiz.id === entry.id);
      option = row ? { kind: 'quiz', id: row.id, label: row.title, detail: row.notes > 0 ? `${row.notes} not` : 'not yok', group: 'Sınav notları' } : null;
    } else {
      option = source ? mentionFor(source, entry.kind, entry.id) : null;
      const task = entry.kind === 'task' && !option ? tasks.find((row) => row.id === entry.id) : undefined;
      if (task) option = { kind: 'task', id: task.id, label: task.title, detail: task.dueDate, group: 'Görevler' };
    }
    if (option) refs.push(entry.tag ? { ...option, tag: entry.tag } : option);
  }
  return refs;
}

const latestOf = (messages: readonly AssistantMessage[]): AssistantMessage | undefined =>
  messages.reduce<AssistantMessage | undefined>((latest, message) => (!latest || message.createdAt >= latest.createdAt ? message : latest), undefined);

/** `composerRef` is the page's own: the box the assistant's buttons put questions into. */
export function useAssistantPage(composerRef: RefObject<ComposerHandle | null>) {
  const { threadId: routeThreadId } = useParams();
  const threadId = routeThreadId ?? null;
  const navigate = useNavigate();
  const today = useToday();

  const [showArchived, setShowArchived] = useState(false);
  const threads = useAssistantThreads(showArchived);
  const thread = threads.data?.find((row) => row.id === threadId) ?? null;
  const send = useSendTurn();
  const regenerate = useRegenerate();
  const cancel = useCancelAnswer();
  const card = useCardAction();
  const updateThread = useUpdateThread();
  // Only this conversation waits for its answer: another one — or a new one — takes questions meanwhile.
  const inFlight = useTurnsInFlight();
  const turnHere = threadId ? (inFlight.get(threadId) ?? null) : null;
  const waiting = turnHere !== null;
  const listedThreads = useMemo(() => withTurnsInFlight(threads.data ?? [], inFlight), [threads.data, inFlight]);
  const busyThreadIds = useMemo(() => new Set(inFlight.keys()), [inFlight]);
  const messagesQuery = useThreadMessages(threadId, waiting);
  const messages = useMemo(() => messagesQuery.data ?? [], [messagesQuery.data]);
  const mentionables = useMentionables(today);

  const [draftCapabilities, setDraftCapabilities] = useState<AssistantCapabilities>(() =>
    localStore.get(CAPABILITIES_KEY, DEFAULT_ASSISTANT_CAPABILITIES, isCapabilities),
  );
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draftEffort, setDraftEffort] = useState<ReasoningEffort | null>(null);
  const [sendStateMemory, setSendStateMemory] = useState<SendStateMemory>(() =>
    localStore.get(SEND_STATE_KEY, { last: false, threads: {} }, isSendStateMemory),
  );
  const pending: PendingQuestion | null = turnHere?.kind === 'send' ? { text: turnHere.text, parentId: turnHere.parentId } : null;
  /** A new conversation opened from a task's page: it is kept among that task's attachments once sent. */
  const [draftTask, setDraftTask] = useState<{ id: string; title: string } | null>(null);
  const [followNewest, setFollowNewest] = useState(false);
  const [editing, setEditing] = useState<{ parentId: string | null; text: string } | null>(null);
  const [pendingCardOp, setPendingCardOp] = useState<string | null>(null);
  const [canvasOpen, setCanvasOpen] = useState(() => localStore.get(CANVAS_OPEN_KEY, false, isFlag));
  const [canvas, setCanvas] = useState<CanvasSelection>({ tab: 'plan', messageId: null });
  const [memory, setMemory] = useState<{ open: boolean; tab: MemoryTab }>({ open: false, tab: 'rules' });
  /** The document or live quiz shown full size over the chat (center peek), by its answer's id. */
  const [peek, setPeek] = useState<{ kind: 'document' | 'quiz'; messageId: string } | null>(null);
  const openDocument = useCallback((messageId: string) => setPeek({ kind: 'document', messageId }), []);
  const openQuiz = useCallback((messageId: string) => setPeek({ kind: 'quiz', messageId }), []);

  const capabilities = thread?.capabilities ?? draftCapabilities;
  const sendState = (threadId ? sendStateMemory.threads[threadId] : undefined) ?? sendStateMemory.last;
  const model = thread ? thread.llmModel : draftModel;
  /** The conversation's own thinking level; null follows Settings. */
  const effort = thread ? thread.llmEffort : draftEffort;
  const latest = latestOf(messages);
  const [searchParams, setSearchParams] = useSearchParams();
  /** ?mesaj=: the message a link points at, until a question of the student's own takes them to the end. */
  const focusMessageId = followNewest ? null : searchParams.get(THREAD_MESSAGE_PARAM);
  const chosenLeafId = thread?.activeLeafId ?? null;
  const pointedLeafId = useMemo(() => leafShowing(messages, chosenLeafId, focusMessageId), [messages, chosenLeafId, focusMessageId]);
  const leafId = followNewest ? (latest?.id ?? null) : pointedLeafId;
  const branch = useMemo(() => branchOf(messages, leafId), [messages, leafId]);
  const answers = useMemo(() => branch.filter((message) => message.role === 'assistant'), [branch]);
  const running = messages.find((message) => message.role === 'assistant' && isAnswerInProgress(message.status)) ?? null;
  const busy = waiting || threadBusy(messages);
  const lastUsage = [...answers].reverse().find((message) => message.usage)?.usage ?? null;

  useEffect(() => localStore.set(CANVAS_OPEN_KEY, canvasOpen), [canvasOpen]);

  // "Asistana sor" from another screen: the question arrives in the address, put in the box once.
  const askText = searchParams.get('ask');
  const askRefs = searchParams.getAll('ref').join(',');
  // Only the app's own links may send at once or turn a toggle on; a link from outside only fills the box (R-02).
  const { needs: askNeeds, send: askSend, heldBack: askHeldBack } = askPermission(searchParams);
  // Rehber ("?" in the top bar, "Rehber" in the account menu): the question goes to the app's guide.
  const askGuide = searchParams.get('intent') === 'guide';
  const handledAsk = useRef<string | null>(null);
  useEffect(() => {
    if (!askText && !askGuide) return;
    if (askRefs && !mentionables.data) return;
    const key = `${askText ?? ''}|${askRefs}|${askNeeds ?? ''}|${askSend ? 'send' : ''}|${askGuide ? 'guide' : ''}`;
    if (handledAsk.current === key) return;
    handledAsk.current = key;
    // Asked from a quiz or a document over the chat: the chat comes forward.
    setPeek(null);
    const entries = askRefs
      ? askRefs.split(',').map((askRef) => {
          const [kind = '', id = ''] = askRef.split(':');
          return { kind, id };
        })
      : [];
    if (askHeldBack) showToast('Bu soru uygulama dışından bir bağlantıyla geldi: kutuya yazıldı ama gönderilmedi. Okuyup istersen kendin gönder.', 'info');
    void resolveRefs(entries, mentionables.data).then((refs) => {
      composerRef.current?.prefill({
        text: askText ?? '',
        refs,
        needs: askNeeds,
        send: askSend,
        ...(askGuide ? { intent: 'guide' as const } : {}),
        nonce: Date.now(),
      });
      setSearchParams({}, { replace: true });
    });
  }, [askText, askRefs, askNeeds, askSend, askHeldBack, askGuide, mentionables.data, composerRef, setSearchParams]);

  // "Asistanla çalış" on a task's page: a new conversation with the task's chip in the box, kept with the task.
  const askTask = searchParams.get('task');
  const handledTask = useRef<string | null>(null);
  useEffect(() => {
    if (!askTask) {
      handledTask.current = null;
      return;
    }
    if (threadId !== null || handledTask.current === askTask) return;
    handledTask.current = askTask;
    void resolveRefs([{ kind: 'task', id: askTask }], mentionables.data).then((refs) => {
      setSearchParams({}, { replace: true });
      const ref = refs.at(0);
      if (!ref) {
        showToast('Görev bulunamadı; silinmiş olabilir.', 'danger');
        return;
      }
      setDraftTask({ id: ref.id, title: ref.label });
      // The task's name becomes its tag in the sentence: "T1 ", and the student goes on from there.
      composerRef.current?.prefill({ text: `${ref.label} `, refs, nonce: Date.now() });
    });
  }, [askTask, threadId, mentionables.data, composerRef, setSearchParams]);

  // Another thread: what was half-done in the last one does not follow. A thread
  // whose answer is still on its way opens on its newest message.
  const [shownThread, setShownThread] = useState(threadId);
  if (shownThread !== threadId) {
    setShownThread(threadId);
    setFollowNewest(turnsInFlight.has(threadId));
    setEditing(null);
    setCanvas({ tab: 'plan', messageId: null });
    if (threadId !== null) setDraftTask(null);
  }

  // A document that appears in an answer just asked for opens on the canvas by itself.
  const lastAnswer = answers.at(-1);
  const artifact = lastAnswer?.canvas ?? null;
  const [seenArtifact, setSeenArtifact] = useState<string | null>(artifact?.id ?? null);
  if ((artifact?.id ?? null) !== seenArtifact) {
    setSeenArtifact(artifact?.id ?? null);
    // An outside AI's conversation is watched, not asked: what it opens comes forward by itself.
    // Not when a link opened the conversation at an older message: that one is what the student came for.
    const cameForAnother = focusMessageId !== null && focusMessageId !== lastAnswer?.id && seenArtifact === null;
    if (artifact && lastAnswer && !cameForAnother && (followNewest || thread?.outsideClient)) {
      setCanvas({ tab: CANVAS_TAB_OF[artifact.kind], messageId: lastAnswer.id });
      setCanvasOpen(true);
    }
  }

  const changeCapabilities = useCallback(
    (next: AssistantCapabilities) => {
      localStore.set(CAPABILITIES_KEY, next);
      if (thread) updateThread.mutate({ threadId: thread.id, capabilities: next });
      else setDraftCapabilities(next);
    },
    [thread, updateThread],
  );

  const keepSendState = useCallback((forThread: string | null, on: boolean) => {
    setSendStateMemory((memory) => {
      const next = rememberSendState(memory, forThread, on);
      localStore.set(SEND_STATE_KEY, next);
      return next;
    });
  }, []);
  const changeSendState = useCallback((on: boolean) => keepSendState(threadId, on), [keepSendState, threadId]);

  const changeModel = useCallback(
    (next: string | null) => {
      if (thread) updateThread.mutate({ threadId: thread.id, llmModel: next }, { onError: (error) => showToast(describeError(error).message, 'danger') });
      else setDraftModel(next);
    },
    [thread, updateThread],
  );

  const changeEffort = useCallback(
    (next: ReasoningEffort | null) => {
      if (thread) updateThread.mutate({ threadId: thread.id, llmEffort: next }, { onError: (error) => showToast(describeError(error).message, 'danger') });
      else setDraftEffort(next);
    },
    [thread, updateThread],
  );

  const sendDraft = useCallback(
    (draft: ComposerDraft, examScopeAnswer: { messageId: string; cardId: string; topicIds: string[]; currentWeek: number | null } | null = null) => {
      if (busy) return;
      const last = branch.at(-1);
      const parentId = editing ? editing.parentId : (last?.id ?? null);
      if (!editing && last && last.role !== 'assistant') {
        showToast('Önceki soru cevapsız kaldı; "Düzenle" ile yeniden sorabilirsin.', 'danger');
        return;
      }
      const newThreadId = threadId ? null : crypto.randomUUID();
      const questionCapabilities = draft.capabilities ?? capabilities;
      const questionSendState = draft.sendState ?? sendState;
      const taskId = newThreadId ? (draftTask?.id ?? null) : null;
      // Known as on its way before anything else happens: the screen that opens the new thread already shows it.
      const turn: TurnInFlight = {
        threadId: threadId ?? newThreadId ?? '',
        kind: 'send',
        text: draft.text,
        parentId,
        newThread: newThreadId !== null,
        taskId,
        startedAt: new Date().toISOString(),
      };
      turnsInFlight.start(turn);
      if (newThreadId) {
        // The new thread keeps the choice it was started with.
        keepSendState(newThreadId, questionSendState);
        navigate(assistantThreadPath(newThreadId));
      } else if (draft.sendState !== undefined) {
        keepSendState(threadId, draft.sendState);
      }
      setFollowNewest(true);
      setEditing(null);
      // Each question hears its own outcome, even when the student has moved on to ask another elsewhere.
      send
        .mutateAsync({
          threadId,
          newThreadId,
          taskId,
          parentId,
          text: draft.text,
          intent: draft.intent,
          contextRefs: draft.contextRefs,
          fileIds: draft.fileIds,
          textOnlyFileIds: draft.textOnlyFileIds ?? [],
          examScopeAnswer,
          capabilities: questionCapabilities,
          sendState: questionSendState,
          model: threadId ? null : model,
          effort: threadId ? null : effort,
          today,
        })
        .then(
          (response) => {
            if (response.status === 'failed') showToast('Cevap yazılamadı; ayrıntı cevabın altında.', 'danger');
          },
          (error: unknown) => showToast(describeError(error).message, 'danger'),
        )
        .finally(() => turnsInFlight.finish(turn));
    },
    [branch, busy, capabilities, draftTask, editing, effort, keepSendState, model, navigate, send, sendState, threadId, today],
  );

  const ask = useCallback(
    (input: AskInput) => {
      if (input.needs && !capabilities[input.needs]) changeCapabilities({ ...capabilities, [input.needs]: true });
      if (input.state && !sendState) changeSendState(true);
      composerRef.current?.prefill({ ...input, nonce: Date.now() });
    },
    [capabilities, changeCapabilities, changeSendState, composerRef, sendState],
  );

  const openCanvas = useCallback(
    (messageId: string, tab?: CanvasTab) => {
      const message = messages.find((row) => row.id === messageId);
      setCanvas({ tab: tab ?? (message?.canvas ? CANVAS_TAB_OF[message.canvas.kind] : 'plan'), messageId });
      setCanvasOpen(true);
    },
    [messages],
  );

  const openCitation = useCallback(
    (citation: AssistantCitation) => {
      switch (citation.kind) {
        case 'topic':
          if (citation.targetId) navigate(topicPath(citation.targetId));
          return;
        case 'task':
          if (citation.targetId) navigate(taskPath(citation.targetId));
          return;
        case 'exam':
          if (citation.targetId) navigate(examPath(citation.targetId));
          return;
        case 'course':
          navigate(citation.targetId ? coursePath(citation.targetId) : paths.courses);
          return;
        case 'attachment':
          if (citation.targetId) navigate(filePath(citation.targetId));
          else if (citation.topicId) navigate(topicPath(citation.topicId));
          else navigate(paths.files);
          return;
        case 'mistake':
          if (citation.topicId) navigate(topicPath(citation.topicId));
          else navigate(`${paths.notebook}?tab=mistakes`);
          return;
        case 'file':
          if (citation.targetId) {
            void openChatFile(citation.targetId)
              .then(({ url }) => window.open(url, '_blank', 'noopener,noreferrer'))
              .catch((error: unknown) => showToast(describeError(error).message, 'danger'));
          }
          return;
        case 'directive':
          setMemory({ open: true, tab: 'rules' });
          return;
        case 'memory':
          setMemory({ open: true, tab: 'memories' });
          return;
        case 'web':
          // Security R-22: only a web address opens; the server filters sources too.
          if (citation.url && /^https?:\/\//i.test(citation.url)) window.open(citation.url, '_blank', 'noopener,noreferrer');
          return;
        case 'question':
          if (citation.targetId) navigate(examAnalysisPath({ question: citation.targetId }));
          return;
        case 'card':
          if (citation.targetId) navigate(cardsPath({ card: citation.targetId }));
          return;
        case 'note':
          navigate(citation.targetId ? notePath(citation.targetId) : filesPath('notes'));
          return;
        case 'quiz':
          if (citation.targetId) setPeek({ kind: 'quiz', messageId: citation.targetId });
          return;
        case 'mas_task':
          navigate(paths.mas);
          return;
      }
    },
    [navigate],
  );

  const linkedTaskId = thread?.taskId ?? turnHere?.taskId ?? null;
  const linkedTask = useTaskRef(linkedTaskId);

  const actions: ChatActions | null = threadId
    ? {
        threadId,
        today,
        linkedTask: linkedTask.data ? { id: linkedTask.data.id, title: linkedTask.data.title, topicId: linkedTask.data.topicId } : null,
        busy,
        pendingCardOp,
        cardAction: (messageId: string, cardId: string, op: CardOp, selectedIds?: string[]) => {
          setPendingCardOp(cardOpKey(messageId, cardId, op));
          card.mutate(
            { threadId, messageId, cardId, op, today, selectedIds },
            {
              onSuccess: () => {
                if (op === 'apply') showToast('Uygulandı. Ekranlar güncellendi.', 'success');
                if (op === 'undo') showToast('Geri alındı.', 'success');
                if (op === 'add_on_top') showToast('Mevcut görevlere dokunmayan yeni önizleme hazır.', 'info');
              },
              onError: (error) => showToast(describeError(error).message, 'danger'),
              onSettled: () => setPendingCardOp(null),
            },
          );
        },
        ask,
        answerExamScope: ({ summary, ...answer }) => sendDraft({ text: summary, intent: 'chat', contextRefs: [], fileIds: [] }, answer),
        openCanvas,
        openDocument,
        openQuiz,
        openMemory: (tab) => setMemory({ open: true, tab }),
        openCitation,
      }
    : null;

  /** A new conversation: the empty screen with its starter cards. */
  const startNew = useCallback(() => {
    setFollowNewest(false);
    setEditing(null);
    setDraftTask(null);
    navigate(paths.assistant);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [composerRef, navigate]);

  return {
    today,
    threadId,
    thread,
    threads,
    /** The list as shown: conversations being opened are in it already, busy ones on top. */
    listedThreads,
    busyThreadIds,
    /** The task this conversation was opened from, for the header. */
    linkedTask: linkedTaskId && linkedTask.data ? { id: linkedTaskId, title: linkedTask.data.title } : null,
    /** A new conversation that will be kept with this task (until the student lets go of it). */
    draftTask: threadId === null ? draftTask : null,
    clearDraftTask: () => setDraftTask(null),
    showArchived,
    setShowArchived,
    messages,
    messagesLoading: threadId !== null && messagesQuery.isPending,
    messagesError: messagesQuery.isError ? describeError(messagesQuery.error) : null,
    branch,
    answers,
    leafId,
    focusMessageId,
    pending,
    busy,
    running,
    mentionables: mentionables.data,
    capabilities,
    changeCapabilities,
    sendState,
    changeSendState,
    model,
    changeModel,
    effort,
    changeEffort,
    lastUsage,
    editing,
    cancelEditing: () => setEditing(null),
    actions,
    newThreadActions: {
      threadId: 'new',
      today,
      busy,
      pendingCardOp: null,
      cardAction: () => undefined,
      ask,
      answerExamScope: () => undefined,
      openCanvas: () => undefined,
      openDocument,
      openQuiz,
      openMemory: (tab: MemoryTab) => setMemory({ open: true, tab }),
      openCitation,
    } satisfies ChatActions,
    onSend: (draft: ComposerDraft) => sendDraft(draft),
    onStop: () => {
      if (running && threadId) cancel.mutate({ answerId: running.id, threadId });
    },
    onSwitchLeaf: (leaf: string) => {
      if (!threadId) return;
      setFollowNewest(false);
      // Another branch was chosen: the message a link pointed at no longer decides what shows.
      if (focusMessageId) setSearchParams({}, { replace: true });
      updateThread.mutate({ threadId, activeLeafId: leaf });
    },
    onEditQuestion: (question: AssistantMessage) => {
      setEditing({ parentId: question.parentId, text: question.content });
      // Its chips come back with their tags: the sentence still says "T1".
      void resolveRefs(question.contextRefs, mentionables.data).then((refs) =>
        composerRef.current?.prefill({ text: question.content, intent: question.intent, refs, nonce: Date.now() }),
      );
    },
    onRegenerate: (question: AssistantMessage) => {
      if (!threadId || busy) return;
      const turn: TurnInFlight = {
        threadId,
        kind: 'regenerate',
        text: '',
        parentId: question.id,
        newThread: false,
        taskId: null,
        startedAt: new Date().toISOString(),
      };
      turnsInFlight.start(turn);
      setFollowNewest(true);
      regenerate
        .mutateAsync({ threadId, questionId: question.id, capabilities, sendState, model: null, effort: null, today })
        .catch((error: unknown) => showToast(describeError(error).message, 'danger'))
        .finally(() => turnsInFlight.finish(turn));
    },
    startNew,
    canvasOpen,
    canvas,
    setCanvas,
    toggleCanvas: () => setCanvasOpen((open) => !open),
    closeCanvas: () => setCanvasOpen(false),
    peekDocument: peek?.kind === 'document' ? peek.messageId : null,
    peekQuiz: peek?.kind === 'quiz' ? peek.messageId : null,
    closePeek: () => setPeek(null),
    memory,
    openMemory: (tab: MemoryTab) => setMemory({ open: true, tab }),
    setMemoryTab: (tab: MemoryTab) => setMemory((current) => ({ ...current, tab })),
    closeMemory: () => setMemory((current) => ({ ...current, open: false })),
  };
}

export type AssistantPageModel = ReturnType<typeof useAssistantPage>;
