// One answer: the student read, the model asked in steps, the tools run.
//
//   context  the student's state (snapshot.ts), the files of the question,
//            the branch so far — read once per worker, again after a write;
//   step     the model answers with one AssistantStep, its schema narrowed to
//            what the toggles allow and, on the last step, to the reply;
//   tools    memories always; writes when write is on — scope, term week,
//            previews, task changes, the mistake book, standing rules, files
//            — study material when files is on, and reads, whose results go
//            into the next step: telemetry, the web, deep research, MCP;
//   answer   the reply, its citations, its cards and what it cost, written
//            on the answer row, which has been showing the trace all along.
//
// A step that only asked for reads is followed by another; the last allowed
// step has no read fields, so the model has to write the reply.
//
// Time. A worker lives EDGE_WALL_CLOCK_MS (relay.ts), and one answer may need
// more than that: deep research, then a document, with a model that thinks.
// So the answer is worked in phases — a step's model call, the document, the
// research's search, its report, the reads — and before each one that needs
// time the answer checks what this worker has left. When it is not enough,
// it hands on: what it has so far is kept, and the phase starts on a fresh
// worker with a whole clock. Each model call may use all of the time its
// worker has — a reasoning model that thinks for two minutes is slow, not
// broken. Where the answer cannot hand on (no relay table yet, a JWT about to
// expire, too many workers), it plans as it always did: a read step only when
// a last step as slow as this model has been still fits after it.
import { z } from 'zod';
import {
  type AssistantCapabilities,
  type AssistantHandlePrefix,
  type AssistantIntent,
  type AssistantInvalidation,
  type AssistantStep,
  assistantStepSchemaFor,
  type AssistantUsage,
  completeAssistantStep,
  type ContextRef,
  EMPTY_ASSISTANT_STEP,
  type ExamScopeAnswer,
  type ExamScopePickerCard,
  stepNeedsResults,
  type WebSource,
} from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { REF_TAG_PREFIX, replaceRefTags } from '../_shared/domain/ref-tags.ts';
import type { Env } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import type { Logger } from '../_shared/http.ts';
import { MAX_PROMPT_CHARS } from '../_shared/llm/guards.ts';
import { createLlmProvider, type ImagePart, type LlmProviderName, resolveModel } from '../_shared/llm/index.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { UserLlmSettings } from '../_shared/user-model.ts';
import { AnswerWriter, type WriterCounters } from './answer.ts';
import { autoSavesExams, examSaveTarget, isExamArtifact, saveArtifact, saveArtifactByRequest } from './artifacts.ts';
import { buildCitations } from './citations.ts';
import type { ConversationRepository } from './conversation.ts';
import { ThreadHandles } from './handles.ts';
import { buildGuidePrompt, GUIDE_SYSTEM_PROMPT, type GuideSetup, guideThreadTitle, readGuideSetup } from './guide.ts';
import { buildTurnPrompt, type HistoryTurn, systemPrompt } from './prompt.ts';
import { type CarriedFiles, type PreparedFiles, readQuestionFiles, scanQuestionFiles } from './reading.ts';
import {
  handOn,
  invocationDeadline,
  jwtCovers,
  MAX_HOPS,
  MAX_TURN_MS,
  RelayStore,
  type RelayLink,
  retiresAt,
  WALL_CLOCK_MARGIN_MS,
  wallClockMs,
  WORKER_ID,
  WORKER_STARTED_AT,
  workerRetired,
} from './relay.ts';
import { type ChatFile, SnapshotRepository, type StudentSnapshot } from './snapshot.ts';
import type { ModelMeter, ToolContext } from './tools/context.ts';
import { applyExamScopeAnswer, askExamScopes, setExamScopes, setTermWeeks } from './tools/exam-scope.ts';
import { runFeynmanReview } from './tools/feynman.ts';
import { fileChatFiles } from './tools/files.ts';
import { runFlashcards } from './tools/flashcards.ts';
import { runMaterials } from './tools/materials.ts';
import { loadMcpServers, type McpServer, mcpPromptLines, runMcpCalls } from './tools/mcp.ts';
import { manageDirectives, manageMemories, manageMistakes } from './tools/notebook.ts';
import { previewPlans } from './tools/plan-preview.ts';
import { gatherResearch, type ResearchPending, synthesizeResearch } from './tools/research.ts';
import { runTaskChanges } from './tools/task-changes.ts';
import { readNotes } from './tools/notes.ts';
import { forgetStudyRecord, runTelemetry } from './tools/telemetry.ts';
import { runWeb, WebSourceBook } from './tools/web.ts';
import { heldMcpCalls, holdAfterOutside, readOutsideContent, urlReadGate } from './outside-content.ts';

/** Model calls one answer may make: read, read again, answer — and one to spare. */
export const MAX_STEPS = 4;
/** Less than this left, and the next step is the last: no more reads. */
const FINAL_STEP_RESERVE_MS = 35_000;
/** What a read step's tools take besides the model: telemetry, a search, a page or two. */
const READ_TOOLS_MS = 15_000;
/** Kept back from a model call: the answer still has to be written after it. */
const ANSWER_RESERVE_MS = 3_000;
/** Less than this left, and no model call is started at all. */
const MIN_MODEL_MS = 8_000;
/** A step's model call is planned at this when the model's pace is not known yet. */
const DEFAULT_PACE_MS = 25_000;
/** A writer — a worksheet, a quiz, the research report — gets at least this much of a worker. */
const WRITER_NEED_MS = 110_000;
/** Searching and reading pages for a step or for research, besides its planning call. */
const WEB_NEED_MS = 40_000;
/** Close to the answer's ceiling (MAX_TURN_MS), the next step is the last. */
const TURN_CEILING_RESERVE_MS = 3 * 60_000;
/**
 * A hand-off is worth it only when a fresh worker would give at least this
 * much more time than this one has: a worker that just took the answer and
 * spent a few seconds reading the context does not hand it on again.
 */
const HAND_ON_GAIN_MS = 15_000;
/** "Sınavları otomatik PDF olarak kaydet": the time left the PDF needs, and the longest it is waited for. */
const AUTO_SAVE_MIN_MS = 15_000;
const AUTO_SAVE_TIMEOUT_MS = 60_000;

/**
 * One worker's time for an answer, model calls and tools together — research
 * and writing included: 138 s on the Free plan, 388 s on a paid one.
 */
export const turnBudgetMs = (env: Pick<Env, 'EDGE_WALL_CLOCK_MS'>): number => env.EDGE_WALL_CLOCK_MS - WALL_CLOCK_MARGIN_MS;

/**
 * Whether this step has to be the last, when the answer cannot hand on to a
 * fresh worker. A read step is worth starting only when the step after it —
 * about as slow as the slowest call this model has made — still fits;
 * otherwise the reads are wasted and the reply times out.
 */
export function mustBeFinal(step: number, leftMs: number, paceMs: number): boolean {
  return step >= MAX_STEPS || leftMs < Math.max(FINAL_STEP_RESERVE_MS, 2 * paceMs + READ_TOOLS_MS);
}

/**
 * How long this model takes per call, from the student's last answers with
 * it: the middle of the last three, so one slow afternoon does not make every
 * later answer skip its reads.
 */
export function typicalPace(slowestCalls: readonly number[]): number | null {
  const recent = slowestCalls.slice(0, 3).sort((a, b) => a - b);
  return recent.length === 0 ? null : recent[Math.floor(recent.length / 2)]!;
}

/** What this server offers; a toggle the student turns on before its tools exist here is said to be off. */
export const OFFERED_CAPABILITIES: AssistantCapabilities = { write: true, web: true, files: true, mcp: true };

/** Rehber's toggles: all off. It reads the app's guide, never the web or files, and writes nothing. */
const GUIDE_CAPABILITIES: AssistantCapabilities = { write: false, web: false, files: false, mcp: false };

export interface TurnDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  env: Env;
  log: Logger;
  settings: UserLlmSettings;
  conversation: ConversationRepository;
}

export interface TurnInput {
  threadId: string;
  threadAliases: unknown;
  questionId: string;
  answerId: string;
  question: string;
  intent: AssistantIntent;
  refs: readonly ContextRef[];
  capabilities: AssistantCapabilities;
  /** "📋 Durumu gönder": the student's state goes into the prompt (prompt.ts). */
  sendState: boolean;
  today: IsoDate;
  history: readonly HistoryTurn[];
  files: readonly ChatFile[];
  earlierFiles: readonly ChatFile[];
  /**
   * Files of an earlier question this one follows up on ("şimdi bundan soru
   * hazırla"): read again from what is kept, never scanned anew. Empty when
   * the question brings files of its own.
   */
  carried?: CarriedFiles;
  examScopeAnswer: { answer: ExamScopeAnswer; picker: ExamScopePickerCard } | null;
  /** The thread has no answer before this one: the model names it. */
  firstAnswer: boolean;
}

/** running: handed on to a fresh worker, which will finish it. */
export interface TurnResult {
  status: 'complete' | 'failed' | 'cancelled' | 'running';
  invalidate: AssistantInvalidation[];
}

/** What this server offers; a toggle the student turns on before its tools exist here is said to be off. */
export function effectiveCapabilities(requested: AssistantCapabilities): {
  capabilities: AssistantCapabilities;
  unavailable: (keyof AssistantCapabilities)[];
} {
  const capabilities = { ...requested };
  const unavailable: (keyof AssistantCapabilities)[] = [];
  for (const key of Object.keys(requested) as (keyof AssistantCapabilities)[]) {
    if (requested[key] && !OFFERED_CAPABILITIES[key]) {
      capabilities[key] = false;
      unavailable.push(key);
    }
  }
  return { capabilities, unavailable };
}

/**
 * A step that fails validation as a whole keeps what passes on its own:
 * lists item by item, anything else back to its empty value. A garbled
 * taskChangeMode never becomes "apply".
 */
export function salvageStep(schema: z.ZodType<Partial<AssistantStep>>) {
  return (json: unknown): { data: Partial<AssistantStep>; droppedItems: number } | null => {
    if (!(schema instanceof z.ZodObject)) return null;
    if (json === null || typeof json !== 'object' || Array.isArray(json)) return null;
    const source = json as Record<string, unknown>;
    let droppedItems = 0;
    const repaired: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
      const value = source[key];
      if (field instanceof z.ZodArray) {
        const items = Array.isArray(value) ? value : [];
        repaired[key] = items.filter((item) => {
          const ok = z.safeParse(field.element as z.ZodType, item).success;
          if (!ok) droppedItems++;
          return ok;
        });
      } else if (field.safeParse(value).success) {
        repaired[key] = value;
      } else {
        repaired[key] = EMPTY_ASSISTANT_STEP[key as keyof AssistantStep];
      }
    }
    const result = schema.safeParse(repaired);
    return result.success ? { data: result.data, droppedItems } : null;
  };
}

/** The message the student reads when an answer fails: what they can act on, never the internals. */
export function failureMessage(error: unknown): string {
  if (error instanceof LlmError) return error.toHttpError().message;
  if (error instanceof HttpError && error.status < 500) return error.message;
  return 'Cevap yazılırken bir sorun çıktı. Tekrar dene.';
}

/** Less than this left on the worker, and no file is scanned in this answer. */
const SCAN_NEED_MS = 60_000;

// ---------------------------------------------------------------------------
// What an answer has so far: all of it fits into JSON, to be handed on
// ---------------------------------------------------------------------------

/** Where the answer is. Each phase that needs time may start on a fresh worker. */
export type TurnPhase = 'pre' | 'decide' | 'materials' | 'reads' | 'research' | 'synthesis' | 'mcp' | 'close' | 'finish';

/** The step in progress, between its model call and its last tool. */
export interface StepWork {
  final: boolean;
  decided: AssistantStep;
  results: string[];
  /** The step changed rows: the next one reads the state again. */
  wrote: boolean;
  research: ResearchPending | null;
  modelStartedAt: number;
}

export interface TurnProgress {
  phase: TurnPhase;
  /** The step being worked on; 0 before the first. */
  step: number;
  work: StepWork | null;
  results: string[];
  done: string[];
  invalidate: AssistantInvalidation[];
  meter: ModelMeter;
  usage: AssistantUsage;
  modelMs: number;
  slowestStepMs: number;
  reply: string | null;
  title: string | null;
  quickReplies: AssistantStep['quickReplies'];
  web: WebSource[];
  writer: WriterCounters;
  /** When the answer started, on its first worker. */
  startedAt: number;
  priorPace: number | null;
  /** Workers the answer has run on, this one included. */
  workers: number;
}

/** What goes into assistant_turn_relays; what is cheap to read again (history, files, aliases) is read again. */
export interface SavedTurn {
  v: 1;
  input: SavedTurnInput;
  progress: TurnProgress;
}

export type SavedTurnInput = Omit<TurnInput, 'threadAliases' | 'history' | 'files' | 'earlierFiles' | 'examScopeAnswer'>;

const PHASES: readonly TurnPhase[] = ['pre', 'decide', 'materials', 'reads', 'research', 'synthesis', 'mcp', 'close', 'finish'];

/** A relay row read back: this version's shape, or null (written by another version, or not at all). */
export function readSavedTurn(value: unknown): SavedTurn | null {
  if (typeof value !== 'object' || value === null) return null;
  const saved = value as Partial<SavedTurn>;
  if (saved.v !== 1 || typeof saved.input !== 'object' || typeof saved.progress !== 'object' || saved.progress === null) return null;
  if (!PHASES.includes(saved.progress.phase as TurnPhase) || !Array.isArray(saved.progress.results)) return null;
  return saved as SavedTurn;
}

function savedInputOf(input: TurnInput): SavedTurnInput {
  const { threadAliases: _aliases, history: _history, files: _files, earlierFiles: _earlier, examScopeAnswer: _scope, ...rest } = input;
  return rest;
}

function freshProgress(env: Env, settings: UserLlmSettings): TurnProgress {
  return {
    phase: 'pre',
    step: 0,
    work: null,
    results: [],
    done: [],
    invalidate: ['threads'],
    meter: { calls: 0, outputTokens: 0, ms: 0 },
    usage: {
      provider: env.LLM_PROVIDER satisfies LlmProviderName,
      model: settings.model ?? env.LLM_MODEL ?? '',
      steps: 0,
      promptChars: 0,
      promptLimit: MAX_PROMPT_CHARS,
      outputTokens: null,
      durationMs: 0,
      tokensPerSecond: null,
      slowestCallMs: null,
      handles: { D: 0, K: 0, T: 0, S: 0, H: 0, F: 0 },
    },
    modelMs: 0,
    slowestStepMs: 0,
    reply: null,
    title: null,
    quickReplies: [],
    web: [],
    writer: { step: 0, calls: 0, lastCardId: 0 },
    startedAt: Date.now(),
    priorPace: null,
    workers: 1,
  };
}

/** Thrown out of a phase once a fresh worker has taken the answer: this one is done with it. */
class HandedOn extends Error {}
/** Thrown when the student tapped "Durdur". */
class Cancelled extends Error {}

/** A new answer, from its first phase. `link` is how it can hand on; null keeps it on this worker. */
export function runTurn(deps: TurnDeps, input: TurnInput, link: RelayLink | null = null): Promise<TurnResult> {
  return new TurnRun(deps, input, freshProgress(deps.env, deps.settings), link).drive(false);
}

/** An answer another worker handed on, from the phase it stopped before. */
export function continueTurn(deps: TurnDeps, input: TurnInput, progress: TurnProgress, link: RelayLink | null): Promise<TurnResult> {
  return new TurnRun(deps, input, progress, link).drive(true);
}

class TurnRun {
  private readonly requestStartedAt = Date.now();
  /** This worker's end, less a margin: every phase here is done by then. */
  private readonly deadline: number;
  private readonly handles: ThreadHandles;
  private readonly relays: RelayStore;
  private readonly repo: SnapshotRepository;
  private readonly invalidate: Set<AssistantInvalidation>;
  private readonly done: Set<string>;
  private readonly web: WebSourceBook;
  private readonly capabilities: AssistantCapabilities;
  private readonly unavailable: (keyof AssistantCapabilities)[];
  private answer!: AnswerWriter;
  private ctx!: ToolContext;
  private prepared!: PreparedFiles;
  private mcpServers: McpServer[] = [];
  private mcpTools: string[] = [];
  /** A hand-off that did not go through is not tried again on this worker. */
  private handOffFailed = false;
  /**
   * The question and the conversation with their tags ("T1") swapped for the
   * thread's handles ("T4") — what the model reads. The input keeps the
   * student's own words: a hand-off saves it and the next worker swaps again.
   */
  private readonly question: string;
  private readonly history: readonly HistoryTurn[];
  /** Rehber (intent "guide"): the student's first steps and hidden parts of the app. */
  private guide: GuideSetup | null = null;

  constructor(
    private readonly deps: TurnDeps,
    private readonly input: TurnInput,
    private readonly p: TurnProgress,
    private readonly link: RelayLink | null,
  ) {
    this.deadline = invocationDeadline(deps.env, this.requestStartedAt);
    this.handles = ThreadHandles.from(input.threadAliases);
    const handleOf = (ref: Pick<ContextRef, 'kind' | 'id'>) => this.handles.of(REF_TAG_PREFIX[ref.kind] as AssistantHandlePrefix, ref.id);
    this.question = replaceRefTags(input.question, input.refs, handleOf);
    this.history = input.history.map((turn) =>
      turn.refs?.length ? { ...turn, content: replaceRefTags(turn.content, turn.refs, handleOf) } : turn,
    );
    this.relays = new RelayStore(deps.service, deps.userId);
    this.repo = new SnapshotRepository(deps.service, deps.user, deps.userId);
    this.invalidate = new Set(p.invalidate);
    this.done = new Set(p.done);
    this.web = WebSourceBook.from(p.web);
    const effective = effectiveCapabilities(input.intent === 'guide' ? GUIDE_CAPABILITIES : input.capabilities);
    this.capabilities = effective.capabilities;
    this.unavailable = effective.unavailable;
  }

  async drive(resumed: boolean): Promise<TurnResult> {
    const { log } = this.deps;
    if (resumed) {
      const writer = await AnswerWriter.resume(this.deps.service, this.deps.userId, this.input.answerId, this.p.writer);
      // Cancelled (or deleted) while it was being handed on: nothing left to do.
      if (!writer) {
        await this.relays.drop(this.input.answerId);
        return { status: 'cancelled', invalidate: [...this.invalidate] };
      }
      this.answer = writer;
    } else {
      this.answer = new AnswerWriter(this.deps.service, this.deps.userId, this.input.answerId);
    }
    this.answer.startHeartbeat();
    try {
      await this.loadContext(!resumed);
      while (this.p.phase !== 'finish') {
        switch (this.p.phase) {
          case 'pre':
            await this.pre();
            break;
          case 'decide':
            await this.decide();
            break;
          case 'materials':
            await this.materials();
            break;
          case 'reads':
            await this.reads();
            break;
          case 'research':
            await this.research();
            break;
          case 'synthesis':
            await this.synthesis();
            break;
          case 'mcp':
            await this.mcp();
            break;
          case 'close':
            await this.close();
            break;
        }
      }
      return await this.finish();
    } catch (error) {
      if (error instanceof HandedOn) {
        log.info('assistant_handed_on', { workers: this.p.workers, phase: this.p.phase, step: this.p.step, ms: Date.now() - this.requestStartedAt });
        return { status: 'running', invalidate: [...this.invalidate] };
      }
      await this.saveHandles().catch(() => undefined);
      await this.relays.drop(this.input.answerId).catch(() => undefined);
      if (error instanceof Cancelled) return { status: 'cancelled', invalidate: [...this.invalidate] };
      log.error('assistant_failed', {
        message: error instanceof Error ? error.message : String(error),
        ms: Date.now() - this.p.startedAt,
        workerAgeMs: this.requestStartedAt - WORKER_STARTED_AT,
        workers: this.p.workers,
        steps: this.p.usage.steps,
      });
      await this.answer.fail(failureMessage(error), this.p.usage.steps > 0 ? this.finishUsage() : null);
      return { status: 'failed', invalidate: [...this.invalidate] };
    } finally {
      this.answer.stopHeartbeat();
    }
  }

  // --- Context ------------------------------------------------------------------

  private loadSnapshot(): Promise<StudentSnapshot> {
    return this.repo.load({
      today: this.input.today,
      question: [this.question, ...this.history.slice(-2).map((turn) => turn.content)].join('\n'),
      // A follow-up's carried library files are listed like pointed ones: the model can name them.
      refs: [...this.input.refs, ...(this.input.carried?.attachmentIds ?? []).map((id) => ({ kind: 'attachment' as const, id }))],
      files: this.input.files,
      earlierFiles: this.input.earlierFiles,
    });
  }

  /** The student read, the files prepared, the MCP servers listed: on the first worker as a trace line, after a hand-off quietly. */
  private async loadContext(first: boolean): Promise<void> {
    const { deps, input, capabilities } = this;
    const read = async () => {
      const [snapshot, prepared, mcpServers, priorPace, guideSetup] = await Promise.all([
        this.loadSnapshot(),
        readQuestionFiles(
          { service: deps.service, user: deps.user, userId: deps.userId, repo: this.repo },
          input.files,
          input.refs.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id),
          {
            chatFiles: input.earlierFiles.filter((file) => input.carried?.fileIds.includes(file.id)),
            pointedIds: input.carried?.attachmentIds ?? [],
          },
        ),
        capabilities.mcp ? loadMcpServers(deps.user) : Promise.resolve([] as McpServer[]),
        first ? deps.conversation.slowestCallsWith(resolveModel(deps.env, deps.settings.model)).then(typicalPace) : Promise.resolve(this.p.priorPace),
        input.intent === 'guide' ? readGuideSetup(deps.user, deps.service, deps.userId) : Promise.resolve(null),
      ]);
      return { snapshot, prepared, mcpServers, priorPace, guideSetup };
    };
    const loaded = first
      ? await this.answer.run(
          'context',
          input.intent === 'guide'
            ? 'Rehber okunuyor'
            : input.sendState
              ? 'Öğrencinin durumu okunuyor'
              : 'Bağlam hazırlanıyor (durum gönderilmiyor)',
          [],
          async () => {
            const value = await read();
            const { context } = value.snapshot;
            return {
              value,
              detail: value.guideSetup
                ? `Kurulum ${value.guideSetup.progress.finished}/${value.guideSetup.progress.total} · ${value.guideSetup.hidden.length} kapalı bölüm`
                : input.sendState
                ? `${context.courses.length} ders, ${context.topics.length} konu, ${context.tasks.length} görev, ` +
                  `${context.exams.length} sınav, ${context.openMistakes.length} açık hata` +
                  (input.files.length > 0 ? `, ${input.files.length} dosya` : '')
                : `Durum gönderilmiyor: andıkların${input.files.length > 0 ? `, ${input.files.length} dosya` : ''} ve sorunun konuları`,
            };
          },
        )
      : await read();
    this.prepared = await this.scanFiles(loaded.prepared, first);
    this.mcpServers = loaded.mcpServers;
    this.guide = loaded.guideSetup;
    this.mcpTools = mcpPromptLines(loaded.mcpServers);
    this.p.priorPace = loaded.priorPace;
    if (first && loaded.prepared.notes.length > 0) this.p.results.push(`[dosyalar]\n${loaded.prepared.notes.join('\n')}`);
    this.ctx = {
      service: deps.service,
      user: deps.user,
      userId: deps.userId,
      env: deps.env,
      log: deps.log,
      settings: deps.settings,
      today: input.today,
      handles: this.handles,
      snapshot: loaded.snapshot,
      repo: this.repo,
      answer: this.answer,
      deadline: this.deadline,
      canHandOn: () => this.canHandOn(FINAL_STEP_RESERVE_MS),
      invalidate: this.invalidate,
      question: this.question,
      history: this.history,
      images: this.prepared.images,
      documents: this.prepared.documents,
      web: this.web,
      meter: this.p.meter,
    };
  }

  /**
   * Files that need a vision model — handwriting, a scan, a library photo —
   * read now, on the answer's first worker and when there is time: a trace
   * line of their own, and the transcript kept for every later answer.
   */
  private async scanFiles(prepared: PreparedFiles, first: boolean): Promise<PreparedFiles> {
    const { deps } = this;
    const readingDeps = { service: deps.service, user: deps.user, userId: deps.userId, repo: this.repo };
    if (prepared.toScan.length === 0) return prepared;
    const left = this.deadline - Date.now();
    if (!first || left < SCAN_NEED_MS) {
      return scanQuestionFiles(readingDeps, prepared, null, first ? 'bu cevaba zaman yetmedi' : null);
    }
    const names = prepared.toScan.slice(0, 2).map((file) => file.filename).join(', ');
    return this.answer.run('scan_files', `✍ El yazısı taranıyor: ${names}`, [], async () => {
      const llm = () =>
        createLlmProvider(
          { ...deps.env, LLM_TIMEOUT_MS: Math.max(5_000, Math.min(deps.env.LLM_TIMEOUT_MS, this.deadline - Date.now() - FINAL_STEP_RESERVE_MS)) },
          deps.settings.model,
          deps.settings.apiKey,
        );
      const started = Date.now();
      const value = await scanQuestionFiles(readingDeps, prepared, llm, null);
      const scanned = value.read.filter((file) => file.reading.scannedNow);
      deps.log.info('files_scanned', { asked: prepared.toScan.length, scanned: scanned.length, ms: Date.now() - started });
      return {
        value,
        detail:
          scanned.length > 0
            ? `${scanned.length} dosya tarandı (${scanned.map((file) => `${file.filename}${file.reading.pages ? ` · ${file.reading.pages} sayfa` : ''}`).join(', ')}); bir dahaki sefere taranmaz`
            : 'taranamadı; basılı metniyle devam ediliyor',
      };
    });
  }

  // --- Time ---------------------------------------------------------------------

  private pace(): number {
    return Math.max(this.p.priorPace ?? 0, this.p.slowestStepMs) || DEFAULT_PACE_MS;
  }

  /** What a fresh worker has: never ask for more than that. */
  private freshBudget(): number {
    return wallClockMs(this.deps.env) - WALL_CLOCK_MARGIN_MS;
  }

  private writerNeed(): number {
    return Math.max(WRITER_NEED_MS, this.pace() * 2.5);
  }

  /** Whether the answer can go on on a fresh worker before a phase of `needMs`. */
  private canHandOn(needMs: number): boolean {
    const link = this.link;
    if (link === null || this.handOffFailed || !this.relays.available) return false;
    const need = Math.min(needMs, this.freshBudget());
    return this.p.workers < MAX_HOPS && Date.now() - this.p.startedAt + need < MAX_TURN_MS && jwtCovers(link, need);
  }

  /**
   * Before a phase that needs `needMs`: on this worker if it has the time,
   * else on a fresh one — this throws HandedOn once the next worker took it.
   * When it cannot hand on, the phase runs here with what is left.
   */
  private async ensureTime(needMs: number, what: string): Promise<void> {
    const need = Math.min(needMs, this.freshBudget() - 2_000);
    const left = this.deadline - Date.now();
    if (left >= need) return;
    if (this.freshBudget() - left < HAND_ON_GAIN_MS || !this.canHandOn(need)) return;
    await this.handOn(what);
  }

  private async handOn(what: string): Promise<void> {
    const { env } = this.deps;
    const link = this.link!;
    // This worker received its own hand-off and still takes requests: one sent
    // now could come back here. Once it is retired, the next one lands on a fresh worker.
    if (link.from === WORKER_ID && !workerRetired(env, Date.now())) {
      const wait = retiresAt(env) - Date.now();
      if (wait > 0 && this.deadline - Date.now() - wait > 8_000) {
        await this.answer.run('context', 'Yeni bir sunucu süresi bekleniyor', [], async () => {
          await new Promise((resolve) => setTimeout(resolve, wait));
          return { value: null, detail: `${Math.round(wait / 1000)} sn` };
        });
      }
    }
    const next = this.p.workers + 1;
    const line = this.answer.start('context', `⏱ Süre yenileniyor: ${what} yeni bir sunucu adımında`, []);
    this.answer.finish(line, { status: 'done', detail: `${this.p.workers}. sunucu adımı bitti, ${next}. başlıyor` });
    await this.saveHandles();
    const state: SavedTurn = {
      v: 1,
      input: savedInputOf(this.input),
      progress: {
        ...this.p,
        done: [...this.done],
        invalidate: [...this.invalidate],
        web: [...this.web.all()],
        writer: this.answer.counters(),
        workers: next,
      },
    };
    // Nothing of this worker's may still be on its way to the row when the next one starts writing.
    this.answer.stopHeartbeat();
    await this.answer.settled();
    const token = await this.relays.save(this.input.answerId, state, next);
    if (token !== null && (await handOn(link, this.input.answerId, token))) throw new HandedOn();
    // It did not go: the phase runs here, with the time this worker has.
    this.handOffFailed = true;
    this.answer.startHeartbeat();
    this.answer.finish(line, {
      status: 'done',
      tone: 'warning',
      label: 'Yeni sunucu adımı başlatılamadı',
      detail: 'Bu adımda kalan süreyle devam ediliyor',
    });
    this.deps.log.info('assistant_hand_on_failed', { saved: token !== null, workers: this.p.workers });
  }

  // --- Phases -------------------------------------------------------------------

  /** Before the first step: the student's picks on a scope card, then — for an explanation — the Feynman check. */
  private async pre(): Promise<void> {
    if (this.input.examScopeAnswer && !this.done.has('pre:exam_scope')) {
      this.done.add('pre:exam_scope');
      this.p.results.push(...(await applyExamScopeAnswer(this.ctx, this.input.examScopeAnswer.answer, this.input.examScopeAnswer.picker)));
    }
    if (this.input.intent === 'feynman' && !this.done.has('pre:feynman')) {
      // The explanation is checked before the conversation starts, so the first step already reads the verdict.
      await this.ensureTime(this.writerNeed(), 'Feynman kontrolü');
      this.done.add('pre:feynman');
      this.p.results.push(...(await runFeynmanReview(this.ctx, this.prepared.documents)));
    }
    this.p.step = 1;
    this.p.phase = 'decide';
  }

  /** The step's model call, then what it writes: memories, and the app's own changes when write is on. */
  private async decide(): Promise<void> {
    const { deps, input, capabilities, p } = this;
    const { env } = deps;
    if (await this.answer.cancelled()) throw new Cancelled();
    await this.ensureTime(Math.max(FINAL_STEP_RESERVE_MS, this.pace() * 1.5 + 10_000), `adım ${p.step}`);
    const left = this.deadline - Date.now();
    if (left < MIN_MODEL_MS) {
      p.phase = 'finish';
      return;
    }
    const step = p.step;
    // With a fresh worker for the next step, time is no reason to stop reading; the answer's ceiling is.
    // Rehber answers in one call: it has nothing to look up between steps.
    const final =
      this.guide !== null ||
      step >= MAX_STEPS ||
      Date.now() - p.startedAt > MAX_TURN_MS - TURN_CEILING_RESERVE_MS ||
      (!this.canHandOn(FINAL_STEP_RESERVE_MS) && mustBeFinal(step, left, this.pace()));
    this.answer.setStep(step);

    const built = this.guide
      ? {
          prompt: buildGuidePrompt({ today: input.today, question: this.question, history: this.history, setup: this.guide }),
          counts: { D: 0, K: 0, T: 0, S: 0, H: 0, F: 0 },
        }
      : buildTurnPrompt({
          snapshot: this.ctx.snapshot,
          handles: this.handles,
          capabilities,
          unavailable: this.unavailable,
          intent: input.intent,
          question: this.question,
          history: this.history,
          documents: this.prepared.documents,
          imageCount: this.prepared.images.length,
          fileSeen: this.prepared.fileSeen,
          results: p.results,
          mcpTools: this.mcpTools,
          step,
          maxSteps: final ? step : MAX_STEPS,
          sendState: input.sendState,
        });
    p.usage.promptChars = Math.max(p.usage.promptChars, built.prompt.length);
    p.usage.handles = built.counts;
    const schema = assistantStepSchemaFor({ capabilities, final });
    // All of what this worker has left, not LLM_TIMEOUT_MS: that one is for requests the app waits on.
    const llm = createLlmProvider(
      { ...env, LLM_TIMEOUT_MS: Math.max(1_000, this.deadline - Date.now() - ANSWER_RESERVE_MS) },
      deps.settings.model,
      deps.settings.apiKey,
      deps.settings.effort,
    );
    const modelStartedAt = Date.now();
    const generated = await this.answer.run('model', final ? 'Cevap yazılıyor' : `Model düşünüyor (adım ${step})`, [], async () => {
      const result = await llm.generateStructured({
        system: this.guide ? GUIDE_SYSTEM_PROMPT : systemPrompt(this.ctx.snapshot.context.studyStyle),
        user: built.prompt,
        images: this.prepared.images,
        schema,
        schemaName: 'assistant_step',
        salvage: salvageStep(schema),
        maxOutputTokens: Math.round((env.LLM_MAX_OUTPUT_TOKENS * 3) / 4),
      });
      return {
        value: result,
        detail: `${result.model} · istem ${built.prompt.length.toLocaleString('tr-TR')} karakter${input.sendState ? '' : ' · durum gönderilmedi'}`,
      };
    });
    p.modelMs += Date.now() - modelStartedAt;
    p.slowestStepMs = Math.max(p.slowestStepMs, Date.now() - modelStartedAt);
    p.usage.steps++;
    p.usage.model = generated.model;
    p.usage.provider = llm.name;
    if (generated.outputTokens !== null) p.usage.outputTokens = (p.usage.outputTokens ?? 0) + generated.outputTokens;

    // After outside content nothing acts for the student without their word (R-06, outside-content.ts).
    const held = holdAfterOutside(completeAssistantStep(generated.data), this.outsideRead());
    const decided = held.step;
    p.title ??= decided.threadTitle && this.guide ? guideThreadTitle(decided.threadTitle) : decided.threadTitle;
    if (decided.quickReplies.length > 0) p.quickReplies = decided.quickReplies;
    // A tap on "Durdur" while the model was thinking: nothing it asked for is done.
    if (await this.answer.cancelled()) throw new Cancelled();

    const ctx = this.ctx;
    const results: string[] = [...held.notes];
    let wrote = false;
    if (capabilities.write) {
      // Memories only with write on (R-05). Rehber keeps none: a question about a button says nothing about the student.
      if (!this.guide) results.push(...(await manageMemories(ctx, decided.memoriesToSave, decided.forgetMemoryIds)));
      results.push(...(await askExamScopes(ctx, decided.examScopeQuestions)));
      results.push(...(await setExamScopes(ctx, decided.examScopes)));
      results.push(...(await setTermWeeks(ctx, decided.termWeeks)));
      const changes = await runTaskChanges(ctx, decided, p.usage.model, this.done);
      results.push(...changes.blocks);
      wrote = changes.wrote;
      results.push(...(await manageMistakes(ctx, decided.mistakesToRecord, decided.resolveMistakeIds, decided.mistakeCorrections)));
      results.push(...(await manageDirectives(ctx, decided.standingDirectives, decided.removeDirectiveIds)));
      results.push(...(await fileChatFiles(ctx, decided.filePlacements, this.done)));
      // Previews last: a plan made after this step's changes sees them.
      results.push(...(await previewPlans(ctx, decided.planPreviews, this.done)));
    }
    p.work = { final, decided, results, wrote, research: null, modelStartedAt };
    p.phase = 'materials';
  }

  /** Whether this answer has read anything a third party could have written (R-06). */
  private outsideRead(): boolean {
    return readOutsideContent(this.done, this.prepared.documents.length + this.prepared.images.length);
  }

  private work(): StepWork {
    const work = this.p.work;
    if (!work) throw new Error(`Turn phase ${this.p.phase} without a step in progress.`);
    return work;
  }

  /** The document and the flashcards the step asked for: writers of their own, each of which gets a worker's time. */
  private async materials(): Promise<void> {
    const work = this.work();
    if (this.capabilities.files && work.decided.materials.length > 0 && !this.done.has('material:step')) {
      if (!this.done.has('material') && this.answer.canvas === null) await this.ensureTime(this.writerNeed(), 'belge yazımı');
      work.results.push(...(await runMaterials(this.ctx, work.decided.materials, this.done)));
      // A hand-off before the cards must not write the document twice.
      this.done.add('material:step');
    }
    if (this.capabilities.files && work.decided.flashcards.length > 0) {
      if (!this.done.has('flashcards')) await this.ensureTime(this.writerNeed(), 'kart yazımı');
      work.results.push(...(await runFlashcards(this.ctx, work.decided.flashcards, this.done)));
    }
    this.done.delete('material:step');
    this.p.phase = work.final ? 'close' : 'reads';
  }

  /** Telemetry, and the web searches and pages the step asked for. */
  private async reads(): Promise<void> {
    const work = this.work();
    work.results.push(...(await runTelemetry(this.ctx, work.decided.telemetry)));
    work.results.push(...(await readNotes(this.ctx, work.decided.noteReads)));
    if (this.capabilities.web) {
      if (work.decided.webSearches.length > 0 || work.decided.urlReads.length > 0) await this.ensureTime(WEB_NEED_MS, 'web araması');
      const gate = this.outsideRead() ? urlReadGate((url) => this.ctx.web.has(url), this.question) : null;
      work.results.push(...(await runWeb(this.ctx, work.decided, this.done, gate)));
    }
    this.p.phase = this.capabilities.web ? 'research' : 'mcp';
  }

  /** Deep research up to its report: plan, search, read, match. */
  private async research(): Promise<void> {
    const work = this.work();
    if (work.decided.research.some((item) => item.question.trim().length >= 3) && !this.done.has('research')) {
      await this.ensureTime(this.pace() + WEB_NEED_MS, 'derin araştırma');
      const gathered = await gatherResearch(this.ctx, work.decided.research, this.done);
      work.results.push(...gathered.results);
      work.research = gathered.pending;
    }
    this.p.phase = work.research ? 'synthesis' : 'mcp';
  }

  /** The research report: the long call, on a worker's whole clock when it can be. */
  private async synthesis(): Promise<void> {
    const work = this.work();
    const pending = work.research;
    if (pending) {
      await this.ensureTime(this.writerNeed(), 'araştırma raporu');
      work.results.push(...(await synthesizeResearch(this.ctx, pending)));
      work.research = null;
    }
    this.p.phase = 'mcp';
  }

  private async mcp(): Promise<void> {
    const work = this.work();
    if (this.capabilities.mcp) {
      work.results.push(
        ...(this.outsideRead()
          ? heldMcpCalls(work.decided.mcpCalls)
          : await runMcpCalls(this.ctx, work.decided.mcpCalls, this.mcpServers, this.done)),
      );
    }
    this.p.phase = 'close';
  }

  /** The step's results into TOOL RESULTS; the reply, when it has one; on to the next step or the end. */
  private async close(): Promise<void> {
    const work = this.work();
    const { p } = this;
    if (work.wrote) {
      // The rows changed under the snapshot: the next step reads them as they are now.
      this.ctx.snapshot = await this.loadSnapshot();
      forgetStudyRecord(this.ctx);
    }
    p.results.push(...work.results.map((block) => `(adım ${p.step}) ${block}`));
    const { decided } = work;
    // The reply was written with the request, before the writer ran: "hazırlıyorum" is only
    // true if the document (or the cards) came. When it did not, the next step reads why and
    // says so; on the last step the reply stands, with a line under it.
    const missing = this.missingWork(decided);
    if (decided.reply !== null && decided.reply.trim().length > 0 && (work.final || (!stepNeedsResults(decided) && missing === null))) {
      p.reply = missing === null ? decided.reply.trim() : `${decided.reply.trim()}\n\n_${missing} yazılamadı; nedeni yukarıdaki uyarıda._`;
    }
    this.deps.log.info('assistant_step', {
      step: p.step,
      final: work.final,
      reads: decided.telemetry.length + decided.noteReads.length,
      results: work.results.length,
      replied: p.reply !== null,
      ms: Date.now() - work.modelStartedAt,
      workers: p.workers,
    });
    p.work = null;
    if (p.reply !== null || p.step >= MAX_STEPS) {
      p.phase = 'finish';
    } else {
      p.step++;
      p.phase = 'decide';
    }
  }

  /**
   * Settings' "Sınavları otomatik PDF olarak kaydet": the exam this answer
   * wrote is kept on its task's (or first) topic as the PDF "Eklere kaydet"
   * would keep. Sent as a request of its own, so setting the PDF never costs
   * the answer its CPU time; when it cannot be kept, a line says why and the
   * canvas still offers the button.
   */
  private async autoSaveExam(): Promise<void> {
    const canvas = this.answer.canvas;
    if (canvas === null || !isExamArtifact(canvas) || canvas.savedAttachmentId !== null) return;
    const { service, user, userId } = this.deps;
    if (!(await autoSavesExams(service, userId))) return;
    const target = await examSaveTarget(user, canvas).catch(() => null);
    if (target === null) {
      this.answer.warn(
        'generate_material',
        'Sınav PDF olarak kaydedilmedi',
        'Sınav bir konuya bağlı değil. Tuvaldeki "Eklere kaydet" ile konusunu seçip kaydedebilirsin.',
      );
      return;
    }
    const left = this.deadline - Date.now();
    if (left < AUTO_SAVE_MIN_MS) {
      this.answer.warn('generate_material', 'Sınav PDF olarak kaydedilmedi', 'Bu cevabın süresi doldu. Tuvaldeki "Eklere kaydet" ile kaydedebilirsin.');
      return;
    }
    const line = this.answer.start('generate_material', 'Sınav PDF olarak kaydediliyor', [this.handles.of('K', target.topicId)]);
    // The request reads the exam from the row: everything written so far is there first.
    await this.answer.settled();
    try {
      const body = { messageId: this.input.answerId, ...target };
      const saved = this.link
        ? await saveArtifactByRequest(this.link, body, Math.min(AUTO_SAVE_TIMEOUT_MS, left - 5_000))
        : await saveArtifact({ service, user, userId }, body);
      this.answer.markCanvasSaved(saved.attachmentId);
      this.invalidate.add('attachments');
      this.answer.finish(line, {
        status: 'done',
        label: 'Sınav PDF olarak kaydedildi',
        detail: `"${saved.title}" ${target.taskId ? 'görevin ve konunun' : 'konunun'} eklerinde`,
      });
      this.deps.log.info('exam_auto_saved', { attachmentId: saved.attachmentId, kind: canvas.kind });
    } catch (error) {
      const reason = error instanceof Error ? error.message.replace(/\.$/, '') : 'Bilinmeyen bir sorun';
      this.answer.finish(line, {
        status: 'done',
        tone: 'warning',
        label: 'Sınav PDF olarak kaydedilemedi',
        detail: `${reason}. Tuvaldeki "Eklere kaydet" ile elle kaydedebilirsin.`,
      });
      this.deps.log.info('exam_auto_save_failed', { message: reason });
    }
  }

  /** What the step asked a writer for and did not get: "Belge", "Kartlar"; null when it got all of it. */
  private missingWork(decided: AssistantStep): string | null {
    if (!this.capabilities.files) return null;
    if (decided.materials.length > 0 && this.answer.canvas === null) return 'Belge';
    if (decided.flashcards.length > 0 && !this.answer.cards.some((card) => card.type === 'card_drafts')) return 'Kartlar';
    return null;
  }

  private async finish(): Promise<TurnResult> {
    const { p, input } = this;
    if (p.quickReplies.length > 0) {
      this.answer.addCard({
        type: 'quick_replies',
        id: this.answer.nextCardId('replies'),
        replies: p.quickReplies.slice(0, 4).map((item) => ({
          label: item.label.trim().slice(0, 60) || 'Devam',
          message: item.message.trim().slice(0, 1000) || item.label,
        })),
      });
    }
    const content =
      p.reply ??
      (this.answer.canvas !== null
        ? 'Hazırladığım belge sağdaki çalışma tuvalinde açık.'
        : this.answer.cards.length > 0
          ? 'Bulduklarım yukarıdaki kartlarda. Hangisiyle devam edelim?'
          : 'Bu soruya şu an bir cevap yazamadım. Soruyu biraz daha açarak tekrar sorar mısın?');
    await this.autoSaveExam();
    const citations = await buildCitations(this.deps.user, this.handles, this.ctx.snapshot, content, this.web);
    await this.saveHandles();
    const written = await this.answer.complete({ content, citations, usage: this.finishUsage() });
    await this.relays.drop(input.answerId);
    if (!written) return { status: 'cancelled', invalidate: [...this.invalidate] };
    if (input.firstAnswer && p.title) await this.deps.conversation.titleThread(input.threadId, p.title);
    this.deps.log.info('assistant_answered', {
      workerAgeMs: this.requestStartedAt - WORKER_STARTED_AT,
      workers: p.workers,
      priorPace: p.priorPace,
      slowestCallMs: p.slowestStepMs,
      steps: p.usage.steps,
      cards: this.answer.cards.length,
      citations: citations.length,
      promptChars: p.usage.promptChars,
      stateSent: input.sendState,
      ms: Date.now() - p.startedAt,
      writerCalls: p.meter.calls,
      webSources: this.web.all().length,
      canvas: this.answer.canvas?.kind ?? null,
    });
    return { status: 'complete', invalidate: [...this.invalidate] };
  }

  private finishUsage(): AssistantUsage {
    const { p } = this;
    // The writers' calls count too: research, material, the Feynman check.
    const outputTokens = p.usage.outputTokens === null && p.meter.outputTokens === 0 ? null : (p.usage.outputTokens ?? 0) + p.meter.outputTokens;
    const ms = p.modelMs + p.meter.ms;
    return {
      ...p.usage,
      steps: p.usage.steps + p.meter.calls,
      outputTokens,
      durationMs: Date.now() - p.startedAt,
      tokensPerSecond: outputTokens !== null && ms > 0 ? Math.round((outputTokens / (ms / 1000)) * 10) / 10 : null,
      slowestCallMs: p.slowestStepMs > 0 ? p.slowestStepMs : null,
      stateSent: this.input.sendState,
      workers: p.workers,
      invalidate: [...this.invalidate],
    };
  }

  private async saveHandles(): Promise<void> {
    if (!this.handles.changed) return;
    const stored = this.handles.toStored();
    if (stored === null) {
      this.deps.log.info('thread_handles_full', { threadId: this.input.threadId });
      return;
    }
    await this.deps.conversation.updateThread(this.input.threadId, { aliases: stored });
  }
}
