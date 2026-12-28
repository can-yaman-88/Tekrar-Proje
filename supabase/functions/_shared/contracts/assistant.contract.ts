import { z } from 'zod';
import { APP_NAME } from '../domain/app-name.ts';
import { CardKindSchema } from './cards.contract.ts';
import {
  CheckinChangeSchema,
  CheckinExtractionSchema,
  CheckinPlanSchema,
  CustomWorkKindSchema,
  ExamFormatSchema,
  ExamPointTableEntrySchema,
} from './daily-checkin.contract.ts';
import { ExamKindSchema, IsoDateSchema, StudyStepSchema, TaskTypeSchema } from './enums.contract.ts';
import { ReasoningEffortSchema } from './llm-models.contract.ts';
import { PlanCourseMinutesSchema, PlanInterpretationSchema, WeeklyPlanModeSchema } from './weekly-plan.contract.ts';

// ---------------------------------------------------------------------------
// The study assistant.
//
// It reads everything the student has and decides nothing by arithmetic: it
// never counts days, never computes an ease factor, never writes a task row.
// The model reads the student's state through short handles (T1, K4, S2…) and
// a CALENDAR table, and answers with intents — which tool, which handles,
// which daysAhead. Code turns those into calls to the planners and RPCs that
// already exist, and those do the work.
//
// Three kinds of contract live here:
//   · what the app sends to assistant-chat and gets back;
//   · what assistant_messages and its neighbours store in their jsonb columns
//     (trace, citations, cards, canvas artifact, usage), read by both apps;
//   · what the model may answer: one step of the conversation, and the
//     separate writers for study material, quizzes, Feynman reviews and
//     research. Those go out as strict JSON Schema, so they follow the same
//     rules as every other wire schema (llm/json-schema.ts, llm/guards.ts):
//     every field required, optional as nullable, no unions but nullable.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Handles
// ---------------------------------------------------------------------------

/**
 * T görev · K konu · D ders · S sınav · H hata defteri maddesi · F sohbete
 * bırakılan dosya · G MAS görevi (read-only) — the check-in's own
 * (daily-checkin/aliases.ts) — and E konu/görev eki · P kalıcı plan kuralı ·
 * M hafıza notu · Q çıkmış sınav sorusu · C kart · N not (kaydedilmiş cevap ya
 * da öğrencinin notu) · Z bir tuval sınavı ve öğrencinin o sınavdaki notları,
 * which only the assistant names. A thread keeps every handle it mints
 * (assistant_threads.aliases), so yesterday's "T12" is today's T12.
 *
 * A G… row is MAS (side projects, everyday jobs): the study assistant sees
 * the week's load through it and may cite it, but no operation takes one —
 * every write resolves its ids with the study kinds only. On the MAS page's
 * own assistant P… is a project and E… a Gmail alert (mas.contract.ts); here
 * P and E keep the meanings stored threads already hold.
 */
export const AssistantHandlePrefixSchema = z.enum(['T', 'K', 'D', 'S', 'H', 'F', 'E', 'P', 'M', 'Q', 'C', 'N', 'Z', 'G']);
export type AssistantHandlePrefix = z.infer<typeof AssistantHandlePrefixSchema>;

export const AssistantHandleSchema = z.string().regex(/^[TKDSHFEPMQCNZG](?:[0-9a-f]{8}|[1-9][0-9]{0,4})$/);
export type AssistantHandle = z.infer<typeof AssistantHandleSchema>;

/** Web sources are numbered per answer (W1, W2…) and never kept as handles. */
export const WebSourceRefSchema = z.string().regex(/^W[1-9][0-9]{0,2}$/);

export const AssistantRefKindSchema = z.enum([
  'task',
  'topic',
  'course',
  'exam',
  'mistake',
  'file',
  'attachment',
  'directive',
  'memory',
  'web',
  'question',
  'card',
  'note',
  'quiz',
  'mas_task',
]);
export type AssistantRefKind = z.infer<typeof AssistantRefKindSchema>;

export const HANDLE_PREFIX_KIND = {
  T: 'task',
  K: 'topic',
  D: 'course',
  S: 'exam',
  H: 'mistake',
  F: 'file',
  E: 'attachment',
  P: 'directive',
  M: 'memory',
  Q: 'question',
  C: 'card',
  N: 'note',
  Z: 'quiz',
  G: 'mas_task',
} as const satisfies Record<AssistantHandlePrefix, AssistantRefKind>;

/** assistant_threads.aliases: every handle the thread has minted, and the row behind it. */
export const ThreadAliasesSchema = z.record(AssistantHandleSchema, z.uuid());
export type ThreadAliases = z.infer<typeof ThreadAliasesSchema>;

// ---------------------------------------------------------------------------
// The bar under the composer
// ---------------------------------------------------------------------------
export const AssistantCapabilitySchema = z.enum(['write', 'web', 'files', 'mcp']);
export type AssistantCapability = z.infer<typeof AssistantCapabilitySchema>;

/**
 * write: the assistant may change plans and tasks (always through a preview,
 *        a proposal or an undoable change); off, it only analyses and advises.
 * web:   web search and reading pages. files: study material and quizzes.
 * mcp:   the outside tools the student connected.
 */
export const AssistantCapabilitiesSchema = z.object({
  write: z.boolean(),
  web: z.boolean(),
  files: z.boolean(),
  mcp: z.boolean(),
});
export type AssistantCapabilities = z.infer<typeof AssistantCapabilitiesSchema>;

/** A new thread's toggles — the default of assistant_threads.capabilities. */
export const DEFAULT_ASSISTANT_CAPABILITIES: AssistantCapabilities = {
  write: false,
  web: false,
  files: false,
  mcp: false,
};

export const ASSISTANT_CAPABILITY_LABELS: Record<AssistantCapability, { on: string; off: string }> = {
  write: { on: '⚡ Plan & Görev Değiştirme İzni', off: '🔒 Salt Okunur Tavsiye' },
  web: { on: '🌐 Web & Akademik Araştırma', off: '🌐 Web kapalı' },
  files: { on: '📄 Dosya & Sınav Üretici', off: '📄 Dosya üretimi kapalı' },
  mcp: { on: '🔌 MCP Bağlantıları', off: '🔌 MCP kapalı' },
};

// ---------------------------------------------------------------------------
// What a question points at: @ders/konu/sınav/görev, #ek/hata/dosya/not — and,
// from other screens, a past exam's question (Sınav analizi), a card, or a
// canvas quiz with the notes the student wrote while solving it ('quiz': the
// id is the answer whose canvas holds the quiz).
// ---------------------------------------------------------------------------
export const ContextRefKindSchema = z.enum(['course', 'topic', 'exam', 'task', 'mistake', 'attachment', 'file', 'question', 'card', 'note', 'quiz']);
export type ContextRefKind = z.infer<typeof ContextRefKindSchema>;

export const ContextRefSchema = z.object({
  kind: ContextRefKindSchema,
  id: z.uuid(),
  /**
   * The short tag the question's text uses for it ("T1", "K2"): the app
   * writes the tag into the sentence, not the row's whole name. The assistant
   * swaps it for the thread's handle before the model reads the question
   * (_shared/domain/ref-tags.ts). Absent on questions written before tags.
   */
  tag: z
    .string()
    .regex(/^[DKSTHEFQCNZ][1-9][0-9]?$/)
    .optional(),
});
export type ContextRef = z.infer<typeof ContextRefSchema>;

// ---------------------------------------------------------------------------
// "/" templates
//
// Not the check-in's "/" commands — those are free text read by the check-in
// engine. These are ready questions for the assistant: picking one asks for
// what it needs (an exam, a topic, a day), fills the sentence and turns on the
// toggle it cannot work without.
// ---------------------------------------------------------------------------
/** guide: Rehber, the app's own guide (assistant-chat/guide.ts): it reads the app's guide and changes nothing. */
export const AssistantIntentSchema = z.enum(['chat', 'feynman', 'guide']);
export type AssistantIntent = z.infer<typeof AssistantIntentSchema>;

export interface AssistantSlashTemplate {
  command: string;
  label: string;
  description: string;
  /** What the student picks before sending; `{seçim}` in the prompt becomes it. */
  pick: 'exam' | 'course' | 'topic' | 'day' | null;
  /** The toggle this cannot work without; the composer turns it on. */
  needs: AssistantCapability | null;
  /** Needs the student's state in the prompt ("📋 Durumu gönder"); the composer turns it on. */
  state: boolean;
  intent: AssistantIntent;
  prompt: string;
}

export const ASSISTANT_SLASH_TEMPLATES: readonly AssistantSlashTemplate[] = [
  {
    command: '/vize-plani',
    label: 'Vize planı',
    description: 'Sınava kadar çalışma planı; kapsam eksikse önce sorar.',
    pick: 'exam',
    needs: 'write',
    state: true,
    intent: 'chat',
    prompt: '{seçim} için sınava kadar bir çalışma planı çıkar. Konu kapsamı eksikse önce bana sor; planı önizleme olarak göster.',
  },
  {
    command: '/eksik-analizi',
    label: 'Eksik analizi',
    description: 'Hata defteri, isabet ve tekrar radarından zayıf konular.',
    pick: null,
    needs: null,
    state: true,
    intent: 'chat',
    prompt:
      'Hata defterime, isabet oranlarıma ve tekrar radarına bakarak zayıf olduğum konuları grupla, nedenlerini açıkla ve bir telafi planı öner.',
  },
  {
    command: '/gecikenleri-dagit',
    label: 'Gecikenleri dağıt',
    description: 'Biriken işleri boş kapasiteye yayar.',
    pick: null,
    needs: 'write',
    state: true,
    intent: 'chat',
    prompt: 'Geciken görevlerimi boş kapasiteme göre önümüzdeki 7 güne dağıt; sığmayan bir şey kalırsa söyle.',
  },
  {
    command: '/feynman-kontrol',
    label: 'Feynman kontrolü',
    description: 'Anlatımını izlenceyle karşılaştırır, eksikleri bulur.',
    pick: 'topic',
    needs: null,
    state: false,
    intent: 'feynman',
    prompt: '{seçim} için Feynman anlatımımı kontrol et: eksik kalan yerleri bul, hata defterine yazılacakları öner.',
  },
  {
    command: '/calisma-kagidi-uret',
    label: 'Çalışma kâğıdı',
    description: 'Özet, formüller ve çözümlü sorularla bir kâğıt.',
    pick: 'topic',
    needs: 'files',
    state: false,
    intent: 'chat',
    prompt: '{seçim} için bir çalışma kâğıdı hazırla: kısa konu özeti, formüller ve takıldığım yerlere göre 10 soru.',
  },
  {
    command: '/kart-cikar',
    label: 'Kart çıkar',
    description: 'Konudan taslak kartlar; Kartlar sayfasında onaylarsın.',
    pick: 'topic',
    needs: 'files',
    state: false,
    intent: 'chat',
    prompt: '{seçim} konusundan 12 kart çıkar: tanımlar, formüller ve takıldığım yerler.',
  },
  {
    command: '/gunu-bosalt',
    label: 'Günü boşalt',
    description: 'O günün işlerini diğer günlere dağıtır.',
    pick: 'day',
    needs: 'write',
    state: true,
    intent: 'chat',
    prompt: '{seçim} günümü boşalt; görevleri diğer günlere dağıt.',
  },
];

// ---------------------------------------------------------------------------
// The answer's trace: every tool it ran, live
// ---------------------------------------------------------------------------
export const AssistantToolSchema = z.enum([
  // Inside the app.
  'get_student_telemetry',
  'read_note',
  'request_exam_scope',
  'update_exam_topics',
  'set_term_week',
  'preview_study_plan',
  'execute_task_mutations',
  'manage_mistakes',
  'manage_standing_directives',
  'manage_memories',
  'file_chat_files',
  // Outside it.
  'web_search',
  'read_url',
  'deep_research',
  'generate_material',
  'generate_cards',
  'feynman_review',
  'call_mcp_tool',
]);
export type AssistantTool = z.infer<typeof AssistantToolSchema>;

/**
 * Steps that are not tools but still take time: building the context,
 * scanning the files of the question that have handwriting (once — the
 * transcript is kept), asking the model.
 */
export const AssistantTraceStepSchema = z.union([AssistantToolSchema, z.enum(['context', 'scan_files', 'model'])]);
export type AssistantTraceStep = z.infer<typeof AssistantTraceStepSchema>;

export const ToolTraceEntrySchema = z.object({
  /** "s2-1": step 2, call 1. Unique within the answer. */
  id: z.string().min(1).max(40),
  tool: AssistantTraceStepSchema,
  status: z.enum(['running', 'done', 'failed', 'skipped']),
  /** One Turkish line: "D2 izlencesi ve S1 vize kapsamı okundu". */
  label: z.string().max(300),
  /** What it found or why it failed: "topic_mistakes içinde 3 açık kayıt". */
  detail: z.string().max(1000).nullable().default(null),
  tone: z.enum(['info', 'warning', 'error']).default('info'),
  /** Handles it touched, for the badges beside the line. */
  refs: z.array(z.string().max(12)).max(40).default([]),
  startedAt: z.iso.datetime({ offset: true }),
  ms: z.number().int().min(0).nullable().default(null),
  /** Ids of the cards this line put on the answer: the app shows them right under it. */
  cards: z.array(z.string().max(40)).max(40).default([]),
});
export type ToolTraceEntry = z.infer<typeof ToolTraceEntrySchema>;

// ---------------------------------------------------------------------------
// Citations: [K4], [T12], [H3], [E2], [F1], [W1] in an answer, as badges
// ---------------------------------------------------------------------------
export const AssistantCitationSchema = z.object({
  ref: z.union([AssistantHandleSchema, WebSourceRefSchema]),
  kind: AssistantRefKindSchema,
  /** The row's own name: "Carnot Çevrimi", "odev4.pdf", "Birim çevirme". */
  label: z.string().max(200),
  /** The row behind the handle; null for a web source. */
  targetId: z.uuid().nullable(),
  /** The topic a task, mistake or attachment sits on — where a deep link lands. */
  topicId: z.uuid().nullable().default(null),
  url: z.url().nullable().default(null),
  /** One line for the hover card: "Hafta 4 · Termodinamik", "Teslim 18 Eki". */
  detail: z.string().max(300).nullable().default(null),
});
export type AssistantCitation = z.infer<typeof AssistantCitationSchema>;

// ---------------------------------------------------------------------------
// The check-in engine's operations the assistant may ask for.
//
// Field for field the check-in plan reader's: the assistant's task changes run
// through the same planner as a "/" check-in command, so they are kept within
// capacity, recorded, listed in Geçmiş and undone with revert_daily_checkin.
// Their descriptions speak of CALENDAR, TASKS, COURSES and REPORT DATE; the
// assistant's prompt uses the same sections.
// ---------------------------------------------------------------------------
const checkinOps = CheckinPlanSchema.shape;

/**
 * New work asked for by name. Not a field the check-in reader has: the engine
 * (assistant-chat/tools/checkin-engine.ts) turns each entry into the
 * planner's own operations — a loop step into studySteps, extra questions into
 * plannedWork (the student's own work), a mixed set into a mixed-set request —
 * so the loop's rules, the day's budget note and the undo are the check-in's.
 * One compact list rather than three of the check-in's, to keep the step's
 * schema small.
 */
export const AddWorkSchema = z
  .array(
    z.object({
      kind: z
        .enum(['review', 'concept_note', 'feynman', 'quiz', 'advanced_problems', 'problems', 'mixed_set'])
        .describe(
          'review: the short review of a topic whose loop is finished. concept_note, feynman, quiz (10 ' +
            "questions), advanced_problems: that step of the topic's loop. problems: extra questions on one " +
            "topic, the student's own practice. mixed_set: one set that mixes two to four topics.",
        ),
      topicIds: z
        .array(z.string())
        .describe(
          'Topics (K…). mixed_set: its two to four topics. Any other kind: each topic listed gets that work ' +
            '("bu dört konuya tekrar" = review with four topics).',
        ),
      dueInDays: z.number().int().describe('The day, from CALENDAR: 0 = today.'),
      problemCount: z
        .number()
        .int()
        .nullable()
        .describe('problems: questions (null = 10). mixed_set: questions in the set (null = 12). null otherwise.'),
    }),
  )
  .describe(
    'NEW work the student names: "bugüne kimyadan tekrar ekle", "yarına 20 türev sorusu koy", "karışık set ' +
      'ekle". Put on that day as asked; the app keeps the loop\'s order, adds nothing done or already waiting ' +
      'and says when the day goes over its budget.',
  );
export type AddWork = z.infer<typeof AddWorkSchema>;

export const AssistantTaskChangesSchema = z.object({
  taskReschedules: checkinOps.taskReschedules,
  taskRemovals: checkinOps.taskRemovals,
  dayClearances: checkinOps.dayClearances,
  dayLoads: checkinOps.dayLoads,
  dayBudgets: checkinOps.dayBudgets,
  capacityWaivers: checkinOps.capacityWaivers,
  capacityWaiverRemovals: checkinOps.capacityWaiverRemovals,
  courseHolds: checkinOps.courseHolds,
  taskBreakdowns: checkinOps.taskBreakdowns,
  backlogActions: checkinOps.backlogActions,
  priorities: checkinOps.priorities,
  addWork: AddWorkSchema,
});
export type AssistantTaskChanges = z.infer<typeof AssistantTaskChangesSchema>;

export const TASK_CHANGE_FIELDS = Object.keys(AssistantTaskChangesSchema.shape) as readonly (keyof AssistantTaskChanges)[];

export const EMPTY_TASK_CHANGES: AssistantTaskChanges = {
  taskReschedules: [],
  taskRemovals: [],
  dayClearances: [],
  dayLoads: [],
  dayBudgets: [],
  capacityWaivers: [],
  capacityWaiverRemovals: [],
  courseHolds: [],
  taskBreakdowns: [],
  backlogActions: [],
  priorities: [],
  addWork: [],
};

export function hasTaskChanges(changes: AssistantTaskChanges): boolean {
  return TASK_CHANGE_FIELDS.some((key) => changes[key].length > 0);
}

export const ProposalAddWorkSchema = z.array(
  AddWorkSchema.element.extend({
    includePrerequisites: z.boolean().optional(),
  }),
);
export type ProposalAddWork = z.infer<typeof ProposalAddWorkSchema>;

export const ProposalPinSchema = z.object({
  taskId: z.string(),
  pinned: z.boolean(),
});

export const ProposalLogTimeSchema = z.object({
  taskId: z.string(),
  minutes: z.number().int().min(1).max(720),
  day: IsoDateSchema,
});

export const ProposalTaskNoteSchema = z.object({
  taskId: z.string(),
  body: z.string().min(1).max(2000),
});

export const ProposalTaskRemovalSchema = checkinOps.taskRemovals.element.extend({
  keepLoop: z.boolean().optional(),
  suppressUntil: IsoDateSchema.nullable().optional(),
});
export type ProposalTaskRemoval = z.infer<typeof ProposalTaskRemovalSchema>;

export const ProposalTaskEditSchema = z.object({
  taskId: z.string(),
  title: z.string().min(1).max(200).optional(),
  estimateMinutes: z.number().int().min(5).max(600).optional(),
  note: z.string().min(1).max(2000).optional(),
  topicId: z.string().optional(),
});
export type ProposalTaskEdit = z.infer<typeof ProposalTaskEditSchema>;

export const ProposalCustomWorkSchema = z.object({
  courseId: z.string(),
  topicId: z.string(),
  title: z.string().min(1).max(200),
  kind: CustomWorkKindSchema,
  dueInDays: z.number().int(),
  dueDate: IsoDateSchema.nullable().optional(),
  estimateMinutes: z.number().int().min(5).max(600),
  steps: z.array(z.string().min(1).max(200)).max(20).optional(),
  urgent: z.boolean().optional(),
});
export type ProposalCustomWork = z.infer<typeof ProposalCustomWorkSchema>;

export const ProposalExamChangeSchema = z.object({
  action: z.enum(['insert', 'update', 'delete']),
  examId: z.string().nullable().optional(),
  courseId: z.string().nullable().optional(),
  kind: ExamKindSchema.nullable().optional(),
  title: z.string().min(1).max(120).nullable().optional(),
  examDate: IsoDateSchema.nullable().optional(),
  startTime: z.string().nullable().optional(),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
  format: ExamFormatSchema.nullable().optional(),
  pointTable: z.array(ExamPointTableEntrySchema).max(60).nullable().optional(),
  weightPercent: z.number().min(0).max(100).nullable().optional(),
});
export type ProposalExamChange = z.infer<typeof ProposalExamChangeSchema>;

/**
 * What a proposal keeps until "Uygula": the task changes, and an exam sprint
 * ("vize için plan çıkar") — both run by the check-in engine as one "/"
 * report, ids already resolved, so the undo is the report's own.
 */
export const CheckinProposalSchema = AssistantTaskChangesSchema.extend({
  // A proposal saved before addWork existed has none.
  addWork: ProposalAddWorkSchema.default([]),
  taskRemovals: z.array(ProposalTaskRemovalSchema),
  examPlans: z.array(
    z.object({
      examId: z.string(),
      // Add mode ("mevcutlara dokunma"): every task already there stays. A
      // plan saved before this existed was a replace.
      keepExisting: z.boolean().default(false),
    }),
  ),
  // One step of a card moved by itself; only outside AIs ask for it so far.
  stepMoves: z.array(z.object({ taskId: z.string(), dueInDays: z.number().int() })).optional(),
  // Pinned state changes (2.3); outside AIs ask via change_tasks.pins.
  pins: z.array(ProposalPinSchema).optional(),
  // Field edits & topic re-binding (2.9).
  taskEdits: z.array(ProposalTaskEditSchema).optional(),
  // Non-loop custom work (2.9).
  customWork: z.array(ProposalCustomWorkSchema).optional(),
  // Exam calendar & scope edits (1.2).
  examChanges: z.array(ProposalExamChangeSchema).optional(),
  examScopes: z.array(checkinOps.examScopes.element).optional(),
  // Task result outcomes, notes and focus-session time logs (1.1 record_task_results propose mode).
  outcomes: z.array(CheckinExtractionSchema.shape.taskOutcomes.element).optional(),
  taskNotes: z.array(ProposalTaskNoteSchema).optional(),
  logTimeItems: z.array(ProposalLogTimeSchema).optional(),
  // Full extracted check-in payload (1.1 checkin propose mode).
  extraction: CheckinExtractionSchema.optional(),
});
export type CheckinProposal = z.infer<typeof CheckinProposalSchema>;

export const EMPTY_CHECKIN_PROPOSAL: CheckinProposal = { ...EMPTY_TASK_CHANGES, examPlans: [] };

const ProposalSchema = z.object({
  /** The day the proposal's relative day offsets were counted from; rebased on apply if the day has moved. */
  reportDate: IsoDateSchema,
  changes: CheckinProposalSchema,
});

// ---------------------------------------------------------------------------
// In-chat cards (assistant_messages.cards)
//
// What a card shows is what the server measured; what a button does goes to
// an existing RPC or back to assistant-chat. A card's live state — a plan run
// applied or reverted, a check-in undone — is read from its own row, not
// copied here.
// ---------------------------------------------------------------------------
const CardIdSchema = z.string().min(1).max(40);

/** "Matematik vizesi için henüz konu kapsamı seçilmemiş": the topics, in syllabus order, to pick from. */
export const ExamScopePickerCardSchema = z.object({
  type: z.literal('exam_scope_picker'),
  id: CardIdSchema,
  reason: z.enum(['no_topics', 'no_term_week', 'confirm']),
  exam: z.object({
    id: z.uuid(),
    handle: AssistantHandleSchema,
    title: z.string(),
    date: IsoDateSchema,
    daysLeft: z.number().int(),
    courseId: z.uuid(),
    courseName: z.string(),
  }),
  /** The course's current teaching week, when known; the picker can offer "bu haftaya kadar". */
  currentWeek: z.number().int().nullable(),
  topics: z
    .array(
      z.object({
        id: z.uuid(),
        handle: AssistantHandleSchema,
        title: z.string(),
        week: z.number().int().nullable(),
        position: z.number().int(),
        selected: z.boolean(),
      }),
    )
    .max(200),
});
export type ExamScopePickerCard = z.infer<typeof ExamScopePickerCardSchema>;

/** What set_exam_topics was called with, and what was there before — "Geri al" sets it back. */
export const ExamScopeSetCardSchema = z.object({
  type: z.literal('exam_scope_set'),
  id: CardIdSchema,
  examId: z.uuid(),
  examTitle: z.string(),
  weeks: z.object({ from: z.number().int().nullable(), until: z.number().int().nullable() }).nullable(),
  topicTitles: z.array(z.string()).max(200),
  topicIds: z.array(z.uuid()).max(200),
  previousTopicIds: z.array(z.uuid()).max(200),
  status: z.enum(['set', 'reverted']).default('set'),
});
export type ExamScopeSetCard = z.infer<typeof ExamScopeSetCardSchema>;

export const PlanDiffAddedSchema = z.object({
  /** Stable within the card; a step points at its container's key. */
  key: z.string().max(40),
  parentKey: z.string().max(40).nullable(),
  title: z.string(),
  type: TaskTypeSchema,
  step: StudyStepSchema.nullable(),
  dueDate: IsoDateSchema,
  courseLabel: z.string(),
  topicId: z.uuid().nullable(),
  topicTitle: z.string(),
  minutes: z.number().int().nullable(),
  /** tasks.plan_reason: why the planner chose it. */
  reason: z.string(),
});
export type PlanDiffAdded = z.infer<typeof PlanDiffAddedSchema>;

/** Work the plan moves to make room. Student-moved, urgent and homework-due work never moves. */
export const PlanDiffMovedSchema = z.object({
  taskId: z.uuid(),
  title: z.string(),
  courseLabel: z.string(),
  fromDate: IsoDateSchema,
  toDate: IsoDateSchema,
  reason: z.string(),
});
export type PlanDiffMoved = z.infer<typeof PlanDiffMovedSchema>;

/** Untouched generated work the plan replaces. */
export const PlanDiffRemovedSchema = z.object({
  taskId: z.uuid().nullable(),
  title: z.string(),
  dueDate: IsoDateSchema,
  courseLabel: z.string(),
});
export type PlanDiffRemoved = z.infer<typeof PlanDiffRemovedSchema>;

/** What a weekly preview was asked with, so "Üstüne ekle" can ask again, removing nothing. */
export const PlanDiffParamsSchema = z.object({
  weekStart: IsoDateSchema,
  day: IsoDateSchema.nullable(),
  request: z.string().max(1000).nullable(),
  /** Decided by code, not read from words: a make-up plan's topics, the exam a week works towards. */
  pinnedTopicIds: z.array(z.uuid()).max(20),
  examFocusIds: z.array(z.uuid()).max(10),
});
export type PlanDiffParams = z.infer<typeof PlanDiffParamsSchema>;

export const PlanDiffStatusSchema = z.enum(['preview', 'applied', 'reverted', 'dismissed', 'failed']);
export type PlanDiffStatus = z.infer<typeof PlanDiffStatusSchema>;

/**
 * A plan preview: green "+" added, yellow "→" moved, red "-" removed.
 *
 *   weekly_run  a weekly_plan_runs preview. "Uygula" writes the run, "Geri al"
 *               reverts it, "Üstüne ekle" previews the same span again in add
 *               mode. Previews expire after an hour, and a week that changed
 *               since the preview asks for a new one.
 *   exam_cram   the exam screen's sprint, built by the check-in engine as a
 *               proposal: "Uygula" runs it as a "/" report (dailyLogId), and
 *               "Geri al" is that report's undo.
 *
 * Every button goes to assistant-chat (card_action); the run's or the
 * report's own row says whether it still stands.
 */
export const PlanDiffCardSchema = z.object({
  type: z.literal('plan_diff'),
  id: CardIdSchema,
  source: z.enum(['weekly_run', 'exam_cram']),
  kind: z.enum(['week', 'day', 'exam_sprint', 'recovery']),
  title: z.string(),
  status: PlanDiffStatusSchema.default('preview'),
  runId: z.uuid().nullable(),
  examId: z.uuid().nullable(),
  params: PlanDiffParamsSchema.nullable().default(null),
  proposal: ProposalSchema.nullable().default(null),
  dailyLogId: z.uuid().nullable().default(null),
  mode: WeeklyPlanModeSchema,
  from: IsoDateSchema,
  to: IsoDateSchema,
  expiresAt: z.iso.datetime({ offset: true }).nullable().default(null),
  added: z.array(PlanDiffAddedSchema).max(200),
  moved: z.array(PlanDiffMovedSchema).max(200),
  removed: z.array(PlanDiffRemovedSchema).max(200),
  /** Open work in range the plan planned around and leaves as it is. */
  keptCount: z.number().int(),
  courseMinutes: z.array(PlanCourseMinutesSchema),
  notes: z.array(z.string()),
  interpretation: PlanInterpretationSchema,
  error: z.string().nullable().default(null),
});
export type PlanDiffCard = z.infer<typeof PlanDiffCardSchema>;

export const TelemetryDaySchema = z.object({
  date: IsoDateSchema,
  /** What resolveCapacity learned for that day. */
  capacityMinutes: z.number().int(),
  plannedMinutes: z.number().int(),
  /** task_sessions and focus_sessions, counted once. */
  actualMinutes: z.number().int(),
});
export type TelemetryDay = z.infer<typeof TelemetryDaySchema>;

/** "Tahmin 25 dk, gerçek 38 dk", per kind of task. */
export const TelemetryEstimateSchema = z.object({
  taskType: TaskTypeSchema,
  label: z.string(),
  estimatedMinutes: z.number().int(),
  actualMinutes: z.number().int(),
  samples: z.number().int(),
});
export type TelemetryEstimate = z.infer<typeof TelemetryEstimateSchema>;

/** "Vize 1 · 19 gün sonra: 7 konu kaldı, şu anki hızın haftada 1.3, gereken 2.6". */
export const TelemetryExamPaceSchema = z.object({
  examId: z.uuid(),
  handle: AssistantHandleSchema,
  title: z.string(),
  date: IsoDateSchema,
  daysLeft: z.number().int(),
  topicsTotal: z.number().int(),
  topicsLeft: z.number().int(),
  /** Topics finished per week lately, and per week from now on to make it. */
  pacePerWeek: z.number(),
  neededPerWeek: z.number(),
  /** What a topic has taken this student, for the "+X dk" simulator; null with no history. */
  minutesPerTopic: z.number().int().nullable(),
  /** Free minutes a day left until the exam, on average. */
  freeMinutesPerDay: z.number().int(),
});
export type TelemetryExamPace = z.infer<typeof TelemetryExamPaceSchema>;

export const TelemetryCardSchema = z.object({
  type: z.literal('telemetry'),
  id: CardIdSchema,
  title: z.string(),
  from: IsoDateSchema,
  to: IsoDateSchema,
  days: z.array(TelemetryDaySchema).max(62),
  estimates: z.array(TelemetryEstimateSchema).max(20),
  exams: z.array(TelemetryExamPaceSchema).max(20),
  /** The learned capacity's own explanation: weeks it saw, the 0.85 decay. */
  capacityNote: z.string().nullable(),
  lines: z.array(z.string()).max(12),
});
export type TelemetryCard = z.infer<typeof TelemetryCardSchema>;

export const WeakSpotReasonSchema = z.enum(['open_mistakes', 'low_accuracy', 'ease_drop', 'review_overdue', 'fading']);
export type WeakSpotReason = z.infer<typeof WeakSpotReasonSchema>;

export const WeakSpotsCardSchema = z.object({
  type: z.literal('weak_spots'),
  id: CardIdSchema,
  topics: z
    .array(
      z.object({
        topicId: z.uuid(),
        handle: AssistantHandleSchema,
        title: z.string(),
        courseName: z.string(),
        reasons: z.array(WeakSpotReasonSchema).min(1),
        /** Right over attempted on the latest scored task, 0–1. */
        accuracy: z.number().min(0).max(1).nullable(),
        easeFactor: z.number(),
        overdueDays: z.number().int().nullable(),
        mistakes: z
          .array(z.object({ id: z.uuid(), handle: AssistantHandleSchema, body: z.string() }))
          .max(20),
      }),
    )
    .max(50),
});
export type WeakSpotsCard = z.infer<typeof WeakSpotsCardSchema>;

/** "Fizik ödevi için 4 sa 10 dk iş var; o güne kadar boş kapasiten 2 sa 30 dk. 1 sa 40 dk açık." */
export const WorkloadGapCardSchema = z.object({
  type: z.literal('workload_gap'),
  id: CardIdSchema,
  title: z.string(),
  until: IsoDateSchema,
  workMinutes: z.number().int(),
  freeMinutes: z.number().int(),
  gapMinutes: z.number().int(),
  items: z
    .array(
      z.object({
        taskId: z.uuid(),
        handle: AssistantHandleSchema,
        title: z.string(),
        dueDate: IsoDateSchema,
        minutes: z.number().int(),
        /** Days past due; 0 or less for work not late yet. */
        daysLate: z.number().int(),
      }),
    )
    .max(100),
});
export type WorkloadGapCard = z.infer<typeof WorkloadGapCardSchema>;

/**
 * Changes, applied or proposed.
 *
 * applied: dailyLogId is the "/" report that made them — "Geri al" is
 * revert_daily_checkin, and the report's reverted_at says whether it stands.
 * A change outside the check-in engine (the teaching week) has no report and
 * no undo. proposed: the changes wait in `proposal` with real ids; "Uygula"
 * asks assistant-chat to run them, so the app never sends a change set of its
 * own making.
 */
export const BatchProposalSchema = z.object({
  kind: z.enum(['manage_topics', 'manage_courses']),
  label: z.string().max(240),
  ops: z.record(z.string(), z.json()),
});
export type BatchProposal = z.infer<typeof BatchProposalSchema>;

export const ChangeSetCardSchema = z.object({
  type: z.literal('change_set'),
  id: CardIdSchema,
  status: z.enum(['proposed', 'applied', 'reverted', 'failed', 'dismissed']),
  label: z.string(),
  lines: z.array(CheckinChangeSchema).max(100),
  dailyLogId: z.uuid().nullable(),
  undoBatchId: z.uuid().nullable().optional(),
  proposal: ProposalSchema.nullable(),
  batchProposal: BatchProposalSchema.nullable().optional(),
  error: z.string().nullable().default(null),
});
export type ChangeSetCard = z.infer<typeof ChangeSetCardSchema>;

export const QuickRepliesCardSchema = z.object({
  type: z.literal('quick_replies'),
  id: CardIdSchema,
  replies: z
    .array(z.object({ label: z.string().max(60), message: z.string().max(1000) }))
    .min(1)
    .max(4),
});
export type QuickRepliesCard = z.infer<typeof QuickRepliesCardSchema>;

export const WebSourceSchema = z.object({
  ref: WebSourceRefSchema,
  title: z.string().max(300),
  url: z.url(),
  site: z.string().max(120),
  snippet: z.string().max(600),
});
export type WebSource = z.infer<typeof WebSourceSchema>;

export const ResearchPhaseSchema = z.enum(['plan', 'search', 'match', 'synthesis']);
export type ResearchPhase = z.infer<typeof ResearchPhaseSchema>;

/** Araştırma Planı → Web & Akademik Kaynak Taraması → Hata Defteri & İzlence Eşleştirmesi → Sentez. */
export const ResearchCardSchema = z.object({
  type: z.literal('research'),
  id: CardIdSchema,
  question: z.string(),
  phases: z
    .array(
      z.object({
        phase: ResearchPhaseSchema,
        status: z.enum(['pending', 'running', 'done', 'failed']),
        detail: z.string().nullable(),
      }),
    )
    .length(4),
  sources: z.array(WebSourceSchema).max(30),
});
export type ResearchCard = z.infer<typeof ResearchCardSchema>;

/** What a plain search or a page read brought in: the sources [W1], [W2] point at. */
export const WebSourcesCardSchema = z.object({
  type: z.literal('web_sources'),
  id: CardIdSchema,
  queries: z.array(z.string().max(300)).max(10),
  sources: z.array(WebSourceSchema).max(30),
  /** What could not be reached, and why: "Vikipedi: zaman aşımı", "example.com: HTTP 404". */
  notes: z.array(z.string().max(300)).max(10).default([]),
});
export type WebSourcesCard = z.infer<typeof WebSourcesCardSchema>;

/** Dropped files kept as the attachments of the task or topic they belong to. */
export const FilesFiledCardSchema = z.object({
  type: z.literal('files_filed'),
  id: CardIdSchema,
  files: z
    .array(
      z.object({
        fileId: z.uuid(),
        handle: AssistantHandleSchema,
        name: z.string(),
        status: z.enum(['filed', 'skipped']),
        attachmentId: z.uuid().nullable(),
        taskId: z.uuid().nullable(),
        topicId: z.uuid().nullable(),
        /** "Ödev 3" or "Carnot Çevrimi": where it went. */
        targetTitle: z.string().nullable(),
        note: z.string().nullable(),
      }),
    )
    .max(10),
});
export type FilesFiledCard = z.infer<typeof FilesFiledCardSchema>;

/** What the answer wrote down: a memory, a standing plan rule, a mistake-book entry. */
export const MemoryUpdatesCardSchema = z.object({
  type: z.literal('memory_updates'),
  id: CardIdSchema,
  items: z
    .array(
      z.object({
        kind: z.enum(['memory', 'directive', 'mistake']),
        id: z.uuid().nullable(),
        label: z.string(),
        action: z.enum(['added', 'removed', 'resolved']),
        /** Why it could not be written, when it was not. */
        note: z.string().nullable().default(null),
      }),
    )
    .max(40),
});
export type MemoryUpdatesCard = z.infer<typeof MemoryUpdatesCardSchema>;

/**
 * Cards the assistant wrote as drafts (generate_cards). They wait on the
 * Kartlar page; "Hepsini onayla" here makes the remaining drafts active,
 * "Vazgeç" deletes them. `cards` is a preview of the first ones.
 */
export const CardDraftsCardSchema = z.object({
  type: z.literal('card_drafts'),
  id: CardIdSchema,
  status: z.enum(['draft', 'approved', 'discarded']),
  title: z.string().max(200),
  cardIds: z.array(z.uuid()).max(80),
  cards: z
    .array(
      z.object({
        id: z.uuid(),
        kind: CardKindSchema,
        front: z.string().max(600),
        back: z.string().max(400),
        topicTitle: z.string().max(200).nullable(),
      }),
    )
    .max(12),
});
export type CardDraftsCard = z.infer<typeof CardDraftsCardSchema>;

export const BooxPageSizeSchema = z.enum(['A4', 'A5', 'Letter']);
export type BooxPageSize = z.infer<typeof BooxPageSizeSchema>;

/** Student defaults for quiz and study material generation (7.4, profiles.quiz_settings). */
export const QuizSettingsSchema = z.object({
  noSubParts: z.boolean().optional(),
  defaultQuestionCount: z.number().int().min(3).max(24).optional(),
  maxMinutes: z.number().int().min(5).max(300).optional(),
  language: z.enum(['tr', 'en']).optional(),
});
export type QuizSettings = z.infer<typeof QuizSettingsSchema>;

/** Selectable sections for get_state({ sections }) (7.3). */
export const STATE_SECTIONS = [
  'calendar',
  'courses',
  'exams',
  'tasks',
  'topics',
  'mistakes',
  'rules',
  'notes',
  'memory',
  'files',
] as const;
export const StateSectionSchema = z.enum(STATE_SECTIONS);
export type StateSection = z.infer<typeof StateSectionSchema>;

/** Fixed schedule block kinds (5.1, class_sessions.kind). */
export const SCHEDULE_BLOCK_KINDS = ['lecture', 'recitation', 'lab', 'training', 'work', 'other'] as const;
export const ScheduleBlockKindSchema = z.enum(SCHEDULE_BLOCK_KINDS);
export type ScheduleBlockKind = z.infer<typeof ScheduleBlockKindSchema>;

export const PdfLayoutSchema = z.enum(['standard', 'boox']);
export type PdfLayout = z.infer<typeof PdfLayoutSchema>;

export const MISTAKE_TAGS = ['C', 'M', 'S', 'T', 'A'] as const;
export const MistakeTagSchema = z.enum(MISTAKE_TAGS);
export type MistakeTag = z.infer<typeof MistakeTagSchema>;

export const MISTAKE_TAG_LABELS: Record<MistakeTag, string> = {
  C: 'kavram',
  M: 'yöntem',
  S: 'işaret/birim',
  T: 'okuma/ihmal',
  A: 'hesap',
};

export const MistakeProposalItemSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(['add', 'evidence', 'resolve', 'correction']),
  topicId: z.uuid().nullable().default(null),
  topicTitle: z.string().max(200).nullable().default(null),
  taskId: z.uuid().nullable().default(null),
  mistakeId: z.uuid().nullable().default(null),
  mistakeHandle: z.string().max(20).nullable().default(null),
  mistakeBody: z.string().max(300).nullable().optional(),
  wasResolved: z.boolean().optional(),
  attemptId: z.uuid().nullable().default(null),
  body: z.string().max(600),
  correction: z.string().max(600).nullable().default(null),
  tags: z.array(MistakeTagSchema).max(5).default([]),
  happenedOn: IsoDateSchema.nullable().default(null),
  similar: z.array(z.string().max(20)).max(10).default([]),
});
export type MistakeProposalItem = z.infer<typeof MistakeProposalItemSchema>;

/** Proposed mistake-book updates with per-item checkboxes (3.4). */
export const MistakeProposalsCardSchema = z.object({
  type: z.literal('mistake_proposals'),
  id: CardIdSchema,
  status: z.enum(['proposed', 'applied', 'dismissed']).default('proposed'),
  title: z.string().max(200),
  items: z.array(MistakeProposalItemSchema).max(40),
  appliedIds: z.array(z.string().max(40)).max(40).default([]),
  error: z.string().nullable().default(null),
});
export type MistakeProposalsCard = z.infer<typeof MistakeProposalsCardSchema>;

/** Applied MAS change batch with glass-wall-safe undo via revert_mas_change_set (7.2). */
export const MasChangeSetCardSchema = z.object({
  type: z.literal('mas_change_set'),
  id: CardIdSchema,
  status: z.enum(['applied', 'reverted']),
  toolName: z.enum(['mas_change_tasks', 'mas_plan_goals', 'mas_manage_routines']),
  label: z.string().max(240),
  lines: z.array(z.string().max(400)).max(100),
  batchId: z.uuid(),
  error: z.string().nullable().default(null),
});
export type MasChangeSetCard = z.infer<typeof MasChangeSetCardSchema>;

export const AssistantCardSchema = z.discriminatedUnion('type', [
  ExamScopePickerCardSchema,
  ExamScopeSetCardSchema,
  PlanDiffCardSchema,
  TelemetryCardSchema,
  WeakSpotsCardSchema,
  WorkloadGapCardSchema,
  ChangeSetCardSchema,
  MasChangeSetCardSchema,
  QuickRepliesCardSchema,
  ResearchCardSchema,
  WebSourcesCardSchema,
  FilesFiledCardSchema,
  MemoryUpdatesCardSchema,
  CardDraftsCardSchema,
  MistakeProposalsCardSchema,
]);
export type AssistantCard = z.infer<typeof AssistantCardSchema>;
export type AssistantCardType = AssistantCard['type'];

// ---------------------------------------------------------------------------
// The canvas (assistant_messages.canvas_artifact)
// ---------------------------------------------------------------------------
export const StudyMaterialKindSchema = z.enum(['worksheet', 'formula_sheet', 'summary', 'mock_exam', 'quiz', 'mixed_set']);
export type StudyMaterialKind = z.infer<typeof StudyMaterialKindSchema>;

export const STUDY_MATERIAL_LABELS: Record<StudyMaterialKind, string> = {
  worksheet: 'Çalışma kâğıdı',
  formula_sheet: 'Formül özeti',
  summary: 'Konu özeti',
  mock_exam: 'Deneme sınavı',
  quiz: 'Mini sınav',
  mixed_set: 'Karışık tekrar seti',
};

/**
 * The language a study document is written in. The chat answers in Turkish;
 * the documents are in English — the courses are taught in English — unless
 * the student asks for Turkish (assistant-chat/tools/language.ts). Documents
 * written before this field were Turkish.
 */
export const MaterialLanguageSchema = z.enum(['en', 'tr']);
export type MaterialLanguage = z.infer<typeof MaterialLanguageSchema>;

/** A document's kind as its own pages call it: the PDF's header line, the quiz's headings. */
export const STUDY_MATERIAL_LABELS_EN: Record<StudyMaterialKind, string> = {
  worksheet: 'Worksheet',
  formula_sheet: 'Formula sheet',
  summary: 'Topic summary',
  mock_exam: 'Mock exam',
  quiz: 'Quiz',
  mixed_set: 'Mixed review set',
};

export const StructuredQuestionRubricStepSchema = z.object({
  step: z.string().trim().min(1).max(300),
  points: z.number().min(0).max(500),
});
export type StructuredQuestionRubricStep = z.infer<typeof StructuredQuestionRubricStepSchema>;

/** Stored structured question inside a mock exam or worksheet (3.1, 3.5). */
export const StructuredQuestionSchema = z.object({
  id: z.string().trim().min(1).max(40),
  topicId: z.uuid().nullable().default(null),
  /** Optional validated pattern handle (O…) from topic_patterns (3.5). */
  pattern: z.string().trim().min(1).max(40).nullable().optional(),
  /** Resolved topic_patterns UUID when pattern was validated. */
  patternId: z.uuid().nullable().optional(),
  points: z.number().min(0).max(1000),
  prompt: z.string().min(1).max(8000),
  answer: z.string().min(1).max(8000),
  rubric: z.array(StructuredQuestionRubricStepSchema).max(20).optional(),
});
export type StructuredQuestion = z.infer<typeof StructuredQuestionSchema>;

/** A document to read, print or keep: worksheet, formula sheet, summary, mock exam. */
export const MaterialArtifactSchema = z.object({
  kind: z.literal('material'),
  id: z.uuid(),
  materialKind: StudyMaterialKindSchema,
  title: z.string().max(200),
  topicIds: z.array(z.uuid()).max(10),
  taskId: z.uuid().nullable(),
  markdown: z.string().max(200_000),
  /** Structured questions for mock_exam / worksheet (3.1); omitted for unstructured materials. */
  questions: z.array(StructuredQuestionSchema).max(60).optional(),
  /**
   * Set once "Konu/Görev Eklerine Kaydet" has kept it as an attachment — or,
   * for an exam, Settings' "Sınavları otomatik PDF olarak kaydet".
   */
  savedAttachmentId: z.uuid().nullable().default(null),
  language: MaterialLanguageSchema.default('tr'),
});
export type MaterialArtifact = z.infer<typeof MaterialArtifactSchema>;

export const QuizQuestionSchema = z.object({
  id: z.string().max(20),
  topicId: z.uuid(),
  /** Optional validated pattern handle (O…) from topic_patterns (3.5). */
  pattern: z.string().trim().min(1).max(40).nullable().optional(),
  /** Resolved topic_patterns UUID when pattern was tagged (3.5). */
  patternId: z.uuid().nullable().optional(),
  /** A mixed set's letter for the topic ("A"); null in a single-topic quiz. */
  letter: z.string().max(1).nullable(),
  prompt: z.string().max(4000),
  /** Multiple choice; empty for an open question, marked by the student against `answer`. */
  choices: z.array(z.string().max(1000)).max(6),
  answerIndex: z.number().int().min(0).max(5).nullable(),
  answer: z.string().max(4000),
  explanation: z.string().max(4000),
});
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

/** One answer on the canvas: a choice, or — for an open question — the student's own verdict. */
export const QuizAnswerSchema = z.object({
  questionId: z.string().min(1).max(20),
  choiceIndex: z.number().int().min(0).max(5).nullable(),
  /** Open questions: "Doğru yaptım" / "Yanlış yaptım" after seeing the answer. */
  selfCorrect: z.boolean().nullable(),
});
export type QuizAnswer = z.infer<typeof QuizAnswerSchema>;

/**
 * A quiz solved on the canvas. Scored by assistant-chat (quiz_result), it
 * goes where the task screen would send it: a quiz task's result as a "/"
 * report through the check-in engine — set_task_status, correct_count, the
 * review schedule, undone from Geçmiş — and a mixed set's per-topic results
 * through complete_mixed_set (below 60 % a topic comes back tomorrow).
 * Without a task, the score only informs.
 */
export const QuizArtifactSchema = z.object({
  kind: z.literal('quiz'),
  id: z.uuid(),
  mode: z.enum(['quiz', 'mixed_set']),
  title: z.string().max(200),
  taskId: z.uuid().nullable(),
  /** mixed_set: each topic's letter, and the A B C A B A order the questions come in. */
  parts: z.array(z.object({ letter: z.string().max(1), topicId: z.uuid(), title: z.string() })).max(4),
  sequence: z.array(z.string().max(1)).max(40),
  questions: z.array(QuizQuestionSchema).min(1).max(40),
  language: MaterialLanguageSchema.default('tr'),
  /**
   * Set once it is kept as a PDF on its topic — by "Eklere kaydet", or by
   * itself when Settings' "Sınavları otomatik PDF olarak kaydet" is on.
   */
  savedAttachmentId: z.uuid().nullable().default(null),
  /** Filled when the student finishes it. */
  result: z
    .object({
      correct: z.number().int(),
      total: z.number().int(),
      byTopic: z.array(z.object({ topicId: z.uuid(), correct: z.number().int(), total: z.number().int() })),
      /** Pattern-level accuracy breakdown when questions carry a pattern handle (3.5). */
      byPattern: z
        .array(
          z.object({
            pattern: z.string().max(40),
            patternId: z.uuid().nullable().optional(),
            correct: z.number().int(),
            total: z.number().int(),
          }),
        )
        .optional(),
      finishedAt: z.iso.datetime({ offset: true }),
      answers: z.array(QuizAnswerSchema.extend({ correct: z.boolean() })).max(40).default([]),
      /** Where the score went. */
      recorded: z.enum(['quiz_task', 'mixed_set', 'none']).default('none'),
      /** The "/" report a quiz task's score was written as; its undo is the report's. */
      dailyLogId: z.uuid().nullable().default(null),
    })
    .nullable()
    .default(null),
});
export type QuizArtifact = z.infer<typeof QuizArtifactSchema>;

export const FeynmanPreQuestionCheckSchema = z.object({
  question: z.string().trim().min(1).max(400),
  studentAnswer: z.string().trim().max(1000).nullable().optional(),
  verdict: z.enum(['correct', 'partial', 'wrong', 'missing']),
  note: z.string().trim().max(600).default(''),
});
export type FeynmanPreQuestionCheck = z.infer<typeof FeynmanPreQuestionCheckSchema>;

/** The Feynman check: what the explanation covered, what it missed, what it got wrong. */
export const FeynmanReviewArtifactSchema = z.object({
  kind: z.literal('feynman_review'),
  id: z.uuid(),
  topicId: z.uuid(),
  taskId: z.uuid().nullable(),
  /** 0–100: how much of what the topic needs the explanation carried. */
  coverage: z.number().int().min(0).max(100),
  covered: z.array(z.string().max(300)).max(30),
  missing: z
    .array(z.object({ point: z.string().max(300), why: z.string().max(600), major: z.boolean() }))
    .max(30),
  misconceptions: z.array(z.object({ claim: z.string().max(400), correction: z.string().max(600) })).max(20),
  /** Ready for "Hata defterine yaz": one tap writes them into topic_mistakes. */
  suggestedMistakes: z.array(z.object({ body: z.string().min(2).max(300) })).max(10),
  nextStep: z.string().max(600),
  /** Check against the topic briefing's 3 pre-questions (4.1, optional for backward compatibility). */
  preQuestionCheck: z.array(FeynmanPreQuestionCheckSchema).max(6).optional(),
  /** Previous review's missing items closed in this review (4.2). */
  closedSinceLast: z.array(z.string().max(300)).max(30).optional(),
  /** Previous review's missing items still missing in this review (4.2). */
  stillMissing: z.array(z.string().max(300)).max(30).optional(),
  /** Library attachment UUIDs (E…) attached to this Feynman review (photos of handwritten pages, 4.2). */
  attachmentIds: z.array(z.uuid()).max(10).optional(),
});
export type FeynmanReviewArtifact = z.infer<typeof FeynmanReviewArtifactSchema>;

export const ResearchReportArtifactSchema = z.object({
  kind: z.literal('research_report'),
  id: z.uuid(),
  question: z.string().max(1000),
  markdown: z.string().max(200_000),
  sources: z.array(WebSourceSchema).max(30),
  topicIds: z.array(z.uuid()).max(10),
  language: MaterialLanguageSchema.default('tr'),
});
export type ResearchReportArtifact = z.infer<typeof ResearchReportArtifactSchema>;

export const CanvasArtifactSchema = z.discriminatedUnion('kind', [
  MaterialArtifactSchema,
  QuizArtifactSchema,
  FeynmanReviewArtifactSchema,
  ResearchReportArtifactSchema,
]);
export type CanvasArtifact = z.infer<typeof CanvasArtifactSchema>;

/** What the student may change on a canvas document from its page (update_artifact, preview_artifact). */
export const ArtifactChangesSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  markdown: z.string().max(200_000).optional(),
  materialKind: StudyMaterialKindSchema.optional(),
  language: MaterialLanguageSchema.optional(),
  topicIds: z.array(z.uuid()).max(10).optional(),
  taskId: z.uuid().nullable().optional(),
});
export type ArtifactChanges = z.infer<typeof ArtifactChangesSchema>;

/** The documents that have a page of their own: the ones the canvas's Dosyalar tab shows. */
export type DocumentArtifact = MaterialArtifact | ResearchReportArtifact;
export const isDocumentArtifact = (artifact: CanvasArtifact | null | undefined): artifact is DocumentArtifact =>
  artifact?.kind === 'material' || artifact?.kind === 'research_report';

/** The canvas's four tabs, and which artifact opens which. */
export const CanvasTabSchema = z.enum(['plan', 'feynman', 'quiz', 'files']);
export type CanvasTab = z.infer<typeof CanvasTabSchema>;

export const CANVAS_TAB_OF: Record<CanvasArtifact['kind'], CanvasTab> = {
  material: 'files',
  quiz: 'quiz',
  feynman_review: 'feynman',
  research_report: 'files',
};

// ---------------------------------------------------------------------------
// Usage: the telemetry bar
// ---------------------------------------------------------------------------
/**
 * Which query families an answer changed. The app refreshes them the moment
 * the response arrives, so the rest of the screen shows the change without a
 * reload.
 */
export const AssistantInvalidationSchema = z.enum([
  'tasks',
  'courses',
  'topics',
  'exams',
  'mistakes',
  'capacity',
  'weekly-plan',
  'attachments',
  'checkins',
  'memories',
  'directives',
  'threads',
  'cards',
  'past-exams',
  /** MAS rows an outside AI changed (projects, tasks, routines, goals, the day): the MAS screens read again. */
  'mas',
]);
export type AssistantInvalidation = z.infer<typeof AssistantInvalidationSchema>;

export const AssistantUsageSchema = z.object({
  provider: z.enum(['openai', 'openrouter', 'gemini']),
  model: z.string(),
  /** Model calls made for the answer. */
  steps: z.number().int().min(0),
  /** The largest prompt sent, against the 60 000-character guard. */
  promptChars: z.number().int().min(0),
  promptLimit: z.number().int().min(1),
  outputTokens: z.number().int().min(0).nullable(),
  durationMs: z.number().int().min(0),
  tokensPerSecond: z.number().min(0).nullable(),
  /**
   * The longest conversation step (the writers' calls — material, research —
   * write more and are timed on their own). The next answer plans its steps
   * by it: a model that thinks for a minute gets no read step it cannot
   * follow up. Absent on answers written before it was recorded.
   */
  slowestCallMs: z.number().int().min(0).nullable().optional(),
  /** Handles loaded into the context: how much of the student the model saw. */
  handles: z.object({
    D: z.number().int().min(0),
    K: z.number().int().min(0),
    T: z.number().int().min(0),
    S: z.number().int().min(0),
    H: z.number().int().min(0),
    F: z.number().int().min(0),
  }),
  /** Whether the student's state (COURSES … MISTAKES) went into the prompt. Absent on older answers: it always did. */
  stateSent: z.boolean().optional(),
  /**
   * Server workers the answer ran on. An answer that needs more than one
   * worker's life hands on to a fresh one between its steps; 1 = it fit.
   */
  workers: z.number().int().min(1).optional(),
  /**
   * What the answer changed, for the app to refresh. The response says it
   * too, but an answer handed on to another worker ends after its request
   * has returned: the app reads it here when the row turns complete.
   */
  invalidate: z.array(AssistantInvalidationSchema).optional(),
});
export type AssistantUsage = z.infer<typeof AssistantUsageSchema>;

// ---------------------------------------------------------------------------
// Rows the apps read
// ---------------------------------------------------------------------------
export const AssistantMessageRoleSchema = z.enum(['user', 'assistant']);
export type AssistantMessageRole = z.infer<typeof AssistantMessageRoleSchema>;

export const AssistantMessageStatusSchema = z.enum(['pending', 'running', 'complete', 'failed', 'cancelled']);
export type AssistantMessageStatus = z.infer<typeof AssistantMessageStatusSchema>;

/** Still being written: the app keeps reading it until it is not. */
export const isAnswerInProgress = (status: AssistantMessageStatus): boolean =>
  status === 'pending' || status === 'running';

/**
 * Keeps every item of a stored jsonb array that still parses. A card from an
 * older version, or one the server could not finish, must not take the rest
 * of the conversation down with it.
 */
export function parseEach<T>(schema: z.ZodType<T>, value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  const kept: T[] = [];
  for (const item of value) {
    const parsed = schema.safeParse(item);
    if (parsed.success) kept.push(parsed.data);
  }
  return kept;
}

export const AssistantMemoryKindSchema = z.enum(['preference', 'pedagogy', 'context', 'goal']);
export type AssistantMemoryKind = z.infer<typeof AssistantMemoryKindSchema>;

export const ASSISTANT_MEMORY_KIND_LABELS: Record<AssistantMemoryKind, string> = {
  preference: 'Çalışma tercihi',
  pedagogy: 'Öğrenme notu',
  context: 'Durum',
  goal: 'Hedef',
};

/** The drawer's form; the row is written with the app's own client, under RLS. */
export const AssistantMemoryInputSchema = z.object({
  kind: AssistantMemoryKindSchema,
  body: z.string().trim().min(2).max(500),
});
export type AssistantMemoryInput = z.infer<typeof AssistantMemoryInputSchema>;

export const McpServerNameSchema = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
export const McpTransportSchema = z.enum(['streamable_http', 'sse']);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpServerInputSchema = z.object({
  name: McpServerNameSchema,
  label: z.string().trim().min(1).max(60),
  url: z.url({ protocol: /^https$/ }).max(2048),
  transport: McpTransportSchema.default('streamable_http'),
  enabled: z.boolean().default(true),
  /** null allows every tool the server offers. */
  allowedTools: z.array(z.string().min(1).max(64)).max(100).nullable().default(null),
});
export type McpServerInput = z.input<typeof McpServerInputSchema>;

/** assistant_mcp_servers.tool_catalog: what the server said it offers. */
export const McpToolSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(2000).default(''),
  /** The tool's own JSON Schema for its arguments, as the server sent it. */
  inputSchema: z.record(z.string(), z.unknown()).default({}),
});
export type McpTool = z.infer<typeof McpToolSchema>;

export const McpToolCatalogSchema = z.array(McpToolSchema).max(100);

// ---------------------------------------------------------------------------
// Client ⇄ assistant-chat
// ---------------------------------------------------------------------------


/** The answer to an exam-scope card, sent with the next question instead of being typed. */
export const ExamScopeAnswerSchema = z.object({
  messageId: z.uuid(),
  cardId: CardIdSchema,
  topicIds: z.array(z.uuid()).max(200),
  /** The teaching week it is now, when the card asked for it. */
  currentWeek: z.number().int().min(1).max(30).nullable().default(null),
});
export type ExamScopeAnswer = z.infer<typeof ExamScopeAnswerSchema>;

/**
 * apply: a proposal or a preview, written. undo: what a card wrote, taken
 * back. dismiss: a proposal not wanted. add_on_top: a weekly preview asked
 * again, removing nothing.
 */
export const CardOpSchema = z.enum(['apply', 'undo', 'dismiss', 'add_on_top']);
export type CardOp = z.infer<typeof CardOpSchema>;

const TurnOptionsSchema = z.object({
  capabilities: AssistantCapabilitiesSchema,
  /**
   * "📋 Durumu gönder": whether the prompt carries the student's state —
   * courses, exams, days, tasks, topics, the mistake book, standing rules.
   * Off, the model sees what the question points at (@, #), the topics it
   * names, memory, files and its tools' results; its reads still fetch the
   * rest when they need it. An app that does not send it gets the state, as
   * before the toggle existed.
   */
  sendState: z.boolean().default(true),
  /** This thread's model; null keeps the thread's (or Settings') choice. */
  model: z.string().trim().min(2).max(120).nullable().default(null),
  /**
   * A new thread's thinking level (the slider beside the model); null keeps
   * the thread's (or Settings') choice. An existing thread's level is changed
   * on the thread itself.
   */
  effort: ReasoningEffortSchema.nullable().default(null),
  /** The device's own date: CALENDAR and every daysAhead count from it. */
  today: IsoDateSchema,
});

export const AssistantRequestSchema = z.discriminatedUnion('action', [
  TurnOptionsSchema.extend({
    action: z.literal('send'),
    /** null starts a new thread. */
    threadId: z.uuid().nullable(),
    /**
     * A new thread's id, chosen by the app: it can open the thread and watch
     * the answer being written before this request returns. Ignored when
     * threadId is set.
     */
    newThreadId: z.uuid().nullable().default(null),
    /**
     * A new thread opened from a task's page ("Asistanla çalış"): the thread
     * keeps the task, and shows under that task's attachments. Ignored when
     * threadId is set; a task that is gone by then leaves the thread unlinked.
     */
    taskId: z.uuid().nullable().default(null),
    /**
     * The message this question follows: the answer on screen, or — when a
     * question is edited — that question's own parent. null on a first question.
     */
    parentId: z.uuid().nullable(),
    text: z.string().trim().min(1).max(8000),
    intent: AssistantIntentSchema.default('chat'),
    contextRefs: z.array(ContextRefSchema).max(20).default([]),
    /** assistant_files rows uploaded for this question, not yet sent. */
    fileIds: z.array(z.uuid()).max(10).default([]),
    /**
     * Of those, the PDFs the student marked "el yazısı yok": read from their
     * text layer, never scanned. Every other PDF is read by a vision model
     * (once — the transcript is kept by the file's fingerprint).
     */
    textOnlyFileIds: z.array(z.uuid()).max(10).default([]),
    examScopeAnswer: ExamScopeAnswerSchema.nullable().default(null),
  }),
  TurnOptionsSchema.extend({
    action: z.literal('regenerate'),
    /** The question to answer again; the new answer is a sibling of the old one. */
    questionId: z.uuid(),
  }),
  z.object({
    action: z.literal('cancel'),
    answerId: z.uuid(),
  }),
  z.object({
    action: z.literal('starters'),
    today: IsoDateSchema,
  }),
  z.object({
    /** A button on a card. */
    action: z.literal('card_action'),
    messageId: z.uuid(),
    cardId: CardIdSchema,
    op: CardOpSchema,
    today: IsoDateSchema,
    /** Selected item ids for checkbox cards (mistake_proposals); omitted means all items. */
    selectedIds: z.array(z.string().min(1).max(40)).max(40).optional(),
  }),
  z.object({
    /**
     * "Konu/Görev Eklerine Kaydet" on a canvas document. Kept as a PDF: the
     * attachments bucket, both apps' viewers and the offline cache speak PDF
     * and images; the canvas hands out the Markdown itself as a download.
     */
    action: z.literal('save_artifact'),
    messageId: z.uuid(),
    format: z.literal('pdf').default('pdf'),
    topicId: z.uuid(),
    taskId: z.uuid().nullable().default(null),
  }),
  z.object({
    /**
     * The document page (web: /materials/:messageId): the student's own edits
     * to a canvas document — a study material or a research report. Only the
     * fields sent change; a research report's title is its question, and it
     * has no kind or task.
     */
    action: z.literal('update_artifact'),
    messageId: z.uuid(),
    changes: ArtifactChangesSchema,
  }),
  z.object({
    /**
     * "Önizle": the document set as the PDF "Eklere kaydet" would keep — with
     * the page's unsaved edits when they are sent — and nothing kept.
     */
    action: z.literal('preview_artifact'),
    messageId: z.uuid(),
    draft: ArtifactChangesSchema.optional(),
  }),
  z.object({
    /** The canvas quiz, answered: scored here, recorded where the task screen would record it. */
    action: z.literal('quiz_result'),
    messageId: z.uuid(),
    answers: z.array(QuizAnswerSchema).max(40),
    today: IsoDateSchema,
  }),
  z.object({
    /**
     * "Yanlışları karta çevir" under a finished canvas quiz: each wrong answer
     * becomes its open-ended twin card (other numbers, no options), or a
     * "which method, first step?" card for a long calculation. With Kartlar'
     * "Otomatik kart" on they already are; a card that exists is not made twice.
     */
    action: z.literal('quiz_cards'),
    messageId: z.uuid(),
  }),
  z.object({
    /**
     * "Yanlışları hata defterine yaz" under a finished canvas quiz: each wrong
     * answer becomes a concrete mistake-book entry — the question and the
     * answer given in front, the key and why as its correction ("Doğrusu").
     * The same entry, still open, is not written twice.
     */
    action: z.literal('quiz_mistakes'),
    messageId: z.uuid(),
  }),
  z.object({
    /** A standing plan rule typed into the memory drawer, read like "her hafta" in a plan request. */
    action: z.literal('add_directive'),
    text: z.string().trim().min(3).max(500),
  }),
  z.object({
    /** Ask an MCP server what it offers, now. */
    action: z.literal('mcp_refresh'),
    serverId: z.uuid(),
  }),
  z.object({
    /**
     * The function to itself, never the app: an answer handed on to a fresh
     * worker (assistant-chat/relay.ts). The token is the relay row's, good once.
     */
    action: z.literal('continue'),
    answerId: z.uuid(),
    token: z.uuid(),
  }),
]);
export type AssistantRequest = z.input<typeof AssistantRequestSchema>;
export type AssistantRequestParsed = z.infer<typeof AssistantRequestSchema>;

/**
 * send / regenerate. The answer is written to assistant_messages as it is
 * worked on, so a dropped connection loses nothing: the app reads the row.
 * status running: the answer was handed on to a fresh worker and is still
 * being written; the row says when it is done, and usage.invalidate what it
 * changed.
 */
export const AssistantTurnResponseSchema = z.object({
  threadId: z.uuid(),
  questionId: z.uuid(),
  answerId: z.uuid(),
  status: AssistantMessageStatusSchema,
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantTurnResponse = z.infer<typeof AssistantTurnResponseSchema>;

/** "continue": the next worker took the answer and goes on with it in the background. */
export const AssistantContinueResponseSchema = z.object({
  answerId: z.uuid(),
  accepted: z.literal(true),
});
export type AssistantContinueResponse = z.infer<typeof AssistantContinueResponseSchema>;

/** "Durdur": whether the answer was still being written when the tap arrived. */
export const AssistantCancelResponseSchema = z.object({
  answerId: z.uuid(),
  cancelled: z.boolean(),
});
export type AssistantCancelResponse = z.infer<typeof AssistantCancelResponseSchema>;

/** "Bugün ne yapmalıyım?": what a new conversation opens with, read from the student's real state. */
export const StarterCardSchema = z.object({
  kind: z.enum([
    'exam_without_topics',
    'term_week_missing',
    'low_accuracy',
    'overdue',
    'workload_gap',
    'reviews_due',
    'exam_soon',
    'missing_checkins',
  ]),
  tone: z.enum(['urgent', 'warning', 'info']),
  title: z.string().max(120),
  body: z.string().max(300),
  /** The question sent when it is tapped. */
  prompt: z.string().max(1000),
  /** The toggle that question needs. */
  needs: AssistantCapabilitySchema.nullable(),
});
export type StarterCard = z.infer<typeof StarterCardSchema>;

export const AssistantStartersResponseSchema = z.object({ cards: z.array(StarterCardSchema).max(4) });
export type AssistantStartersResponse = z.infer<typeof AssistantStartersResponseSchema>;

/** The message's cards after the button: the one it changed, and a new preview when it made one. */
export const AssistantCardActionResponseSchema = z.object({
  messageId: z.uuid(),
  cardId: CardIdSchema,
  cards: z.array(AssistantCardSchema),
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantCardActionResponse = z.infer<typeof AssistantCardActionResponseSchema>;

export const AssistantSaveArtifactResponseSchema = z.object({
  attachmentId: z.uuid(),
  title: z.string(),
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantSaveArtifactResponse = z.infer<typeof AssistantSaveArtifactResponseSchema>;

/** update_artifact: the document as it now stands. */
export const AssistantUpdateArtifactResponseSchema = z.object({
  messageId: z.uuid(),
  artifact: CanvasArtifactSchema,
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantUpdateArtifactResponse = z.infer<typeof AssistantUpdateArtifactResponseSchema>;

/** preview_artifact: the PDF, base64, as "Eklere kaydet" would keep it. */
export const AssistantPreviewArtifactResponseSchema = z.object({
  title: z.string(),
  pdfBase64: z.string(),
  bytes: z.number().int().min(0),
});
export type AssistantPreviewArtifactResponse = z.infer<typeof AssistantPreviewArtifactResponseSchema>;

export const AssistantQuizResultResponseSchema = z.object({
  messageId: z.uuid(),
  artifact: QuizArtifactSchema,
  /** Why the score was not recorded on a task, when it was not. */
  note: z.string().nullable(),
  /** Questions answered wrong that became cards (Kartlar) — only with "Otomatik kart" on. */
  cardsAdded: z.number().int().min(0).default(0),
  /**
   * Wrong answers whose open-ended twin cards are being written now, after
   * the score (only with "Otomatik kart" on): they reach Kartlar in a minute.
   */
  cardsPending: z.number().int().min(0).default(0),
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantQuizResultResponse = z.infer<typeof AssistantQuizResultResponseSchema>;

export const AssistantQuizCardsResponseSchema = z.object({
  messageId: z.uuid(),
  /** Wrong answers that became cards now; 0 when they all were cards already. */
  cardsAdded: z.number().int().min(0),
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantQuizCardsResponse = z.infer<typeof AssistantQuizCardsResponseSchema>;

export const AssistantQuizMistakesResponseSchema = z.object({
  messageId: z.uuid(),
  /** Wrong answers written into the mistake book now; 0 when they all were there already. */
  mistakesAdded: z.number().int().min(0),
  invalidate: z.array(AssistantInvalidationSchema),
});
export type AssistantQuizMistakesResponse = z.infer<typeof AssistantQuizMistakesResponseSchema>;

export const AssistantAddDirectiveResponseSchema = z.object({
  directiveId: z.uuid(),
  label: z.string(),
  /** What it was understood as, in words the student can check. */
  lines: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type AssistantAddDirectiveResponse = z.infer<typeof AssistantAddDirectiveResponseSchema>;

export const AssistantMcpRefreshResponseSchema = z.object({
  serverId: z.uuid(),
  tools: McpToolCatalogSchema,
  error: z.string().nullable(),
});
export type AssistantMcpRefreshResponse = z.infer<typeof AssistantMcpRefreshResponseSchema>;

// ---------------------------------------------------------------------------
// LLM: one step of the conversation.
//
// Like the check-in reader, one object with a list per kind of action; an
// unused list is empty. The model asks for reads, gets their results in the
// next step, and answers when it knows enough; writes are previews, proposals
// or undoable changes. Ids are handles: assistant-chat resolves every
// `…Id`/`…Ids` field through the thread's handles, and a handle the model
// invents is simply not found.
//
// The toggles shape the schema itself (assistantStepSchemaFor): with writing
// off there is no field to ask for a change in, and on the last allowed step
// there is no field to ask for another read — the model has to answer.
// ---------------------------------------------------------------------------
export const TelemetryViewSchema = z.enum([
  'overview',
  'capacity',
  'estimates',
  'exam_pace',
  'weak_spots',
  'workload',
  'course',
  'materials',
  'checkins',
  'focus',
  'cards',
  'attempts',
  'patterns',
  'feynman',
]);
export type TelemetryView = z.infer<typeof TelemetryViewSchema>;

export const AssistantStepSchema = z.object({
  reply: z
    .string()
    .nullable()
    .describe(
      "Your answer to the student, in Turkish Markdown. Name rows by handle in brackets — [K4], [T12], [H3], [E2], " +
        '[F1], [S1], [D2] — and web sources as [W1]; the app turns them into links. Numbers come from tool results ' +
        'and the context, never from your own counting. null while you are waiting for reads you ask for in this step.',
    ),
  threadTitle: z
    .string()
    .nullable()
    .describe('A 2–6 word Turkish title for the conversation, on its first answer only; null otherwise.'),
  telemetry: z
    .array(
      z.object({
        view: TelemetryViewSchema.describe(
          'overview: courses, exam readiness, the week\'s load. capacity: learned daily capacity against time ' +
            'actually studied, day by day. estimates: estimated against real minutes per kind of task. exam_pace: ' +
            'topics left before an exam, pace now and pace needed. weak_spots: open mistakes, accuracy under 60 %, ' +
            'falling ease, overdue and fading reviews. workload: late work and coming deadlines against free ' +
            'capacity. course: one course\'s topics in syllabus order, its exams and what they cover. materials: ' +
            'a topic\'s or a task\'s attachments. checkins: recent check-ins and days without one. ' +
            `focus: study time from every clock (${APP_NAME} stopwatch, Focus Timer, entries): totals, averages, courses, patterns. ` +
            'cards: the flashcards (Kartlar) — how many, recall per topic, the ones forgotten most (C…). ' +
            'attempts: recent scored mock exams/worksheets with totals and tag/topic/pattern breakdowns. ' +
            'patterns: accuracy (x/y) per topic problem-solving pattern (O…) across quizzes and attempts. ' +
            'feynman: Feynman review coverage progression and closed/open gaps per topic.',
        ),
        courseId: z.string().nullable().describe('Course handle (D…) to narrow to; null for every course.'),
        examId: z.string().nullable().describe('Exam handle (S…) for exam_pace or course; else null.'),
        topicId: z.string().nullable().describe('Topic handle (K…) for materials or weak_spots; else null.'),
        taskId: z.string().nullable().describe('Task handle (T…) for materials; else null.'),
        days: z.number().int().nullable().describe('How far back to look ("son 2 hafta" = 14); null = 14.'),
      }),
    )
    .describe(
      "Reads of the student's real data. Ask before you judge: the results come back in the next step and are " +
        'shown to the student as cards.',
    ),
  noteReads: z
    .array(
      z.object({
        noteId: z.string().describe('Note handle (N…) from NOTES or POINTED AT.'),
        heading: z
          .string()
          .nullable()
          .describe('One heading of the note to read only its section (a long note names the ones it left out); null for the whole note.'),
      }),
    )
    .describe("Reads of the student's own notes: their text comes back in the next step. At most 4 a step."),
  quickReplies: z
    .array(
      z.object({
        label: z.string().describe('2–5 words on the button.'),
        message: z.string().describe('The Turkish message sent for the student when tapped.'),
      }),
    )
    .describe('Up to 4 one-tap next steps — the options for a workload gap, a follow-up question. Empty when none fit.'),
  memoriesToSave: z
    .array(
      z.object({
        kind: AssistantMemoryKindSchema.describe(
          'preference: how they like to study ("sabahları çalışır"); pedagogy: how they learn best ("örnekle daha ' +
            'iyi anlıyor"); context: their situation ("cumartesileri işte"); goal: what they aim for ("finalde AA").',
        ),
        body: z.string().describe('One short Turkish sentence about the student.'),
      }),
    )
    .describe(
      'Lasting facts about how this student studies, said by them or plain from this conversation. Never a ' +
        'schedule, never a mistake (that is the mistake book), never anything MEMORY already holds.',
    ),
  forgetMemoryIds: z.array(z.string()).describe('Memory handles (M…) the student asks you to forget.'),
  examScopeQuestions: z
    .array(
      z.object({
        examId: z.string().describe('Exam handle (S…).'),
        reason: z
          .enum(['no_topics', 'no_term_week', 'confirm'])
          .describe(
            'no_topics: EXAMS shows it covers no topic. no_term_week: its course has no teaching week, so "up ' +
              'to week 5" cannot be placed. confirm: it has topics but the student doubts them.',
          ),
      }),
    )
    .describe(
      'Ask which topics an exam covers instead of planning from a guess. The app shows the course\'s topics in ' +
        'syllabus order to pick from; your reply asks the question in words.',
    ),
  examScopes: checkinOps.examScopes,
  termWeeks: z
    .array(
      z.object({
        courseIds: z.array(z.string()).describe('Course handles (D…); empty = every course.'),
        week: z.number().int().describe('The teaching week it is now, as the student says it ("6. haftadayız" = 6).'),
      }),
    )
    .describe('The current teaching week, when the student tells you and COURSES shows it unknown or wrong.'),
  planPreviews: z
    .array(
      z.object({
        kind: z
          .enum(['week', 'day', 'exam_sprint', 'recovery'])
          .describe(
            'week: the weekly planner for one week. day: one day planned again. exam_sprint: the last-week plan ' +
              'for an exam, its mixed sets included. recovery: a make-up plan for the topics in topicIds.',
          ),
        weekOffset: z.number().int().nullable().describe('week: 0 = this week, 1 = next week; null otherwise.'),
        daysAhead: z.number().int().nullable().describe('day: the day, from CALENDAR; null otherwise.'),
        examId: z
          .string()
          .nullable()
          .describe('exam_sprint: the exam (S…). week: an exam to put first, if the student names one. Else null.'),
        topicIds: z.array(z.string()).describe('recovery: the topics (K…) to make up, weakest first. Else empty.'),
        request: z
          .string()
          .nullable()
          .describe(
            'What the student wants of the plan, in their own words ("cuma hafif olsun, diferansiyele ağırlık ' +
              'ver"); a few sentences at most, under 1000 characters. null when they asked for nothing in particular.',
          ),
        mode: WeeklyPlanModeSchema.describe(
          'add when what is already planned must stay ("üstüne ekle", "diğer görevlere dokunma", "mevcutları ' +
            'koru"); replace otherwise. exam_sprint: add keeps every task already there and adds only what is missing.',
        ),
      }),
    )
    .describe(
      'A PREVIEW of a study plan; nothing is written. The student applies or discards it on the card. Within 7 ' +
        'days of an exam use exam_sprint for that exam. A plan chooses its own work: work the student names goes ' +
        'in addWork instead.',
    ),
  taskChangeMode: z
    .enum(['none', 'apply', 'propose'])
    .describe(
      'How this step\'s task changes (taskReschedules … addWork) are made. apply: now — only when the ' +
        'student asked for exactly these changes; every applied change can be undone. propose: shown as a card ' +
        'the student applies with one tap — when you suggest them yourself. none: no task changes.',
    ),
  taskChangeLabel: z
    .string()
    .nullable()
    .describe('Short Turkish title for the change set ("Geciken 6 işi 7 güne dağıt"); null with none.'),
  ...AssistantTaskChangesSchema.shape,
  mistakesToRecord: z
    .array(
      z.object({
        topicId: z.string().describe('Topic handle (K…).'),
        body: z.string().describe("What went wrong, in the student's own words."),
        taskId: z.string().nullable().describe('The task (T…) it happened in; null if none.'),
        correction: z
          .string()
          .nullable()
          .describe('"Doğrusu": the right way, in one or two sentences, when the student says it or asks you for it; else null.'),
      }),
    )
    .describe(
      'New entries in the mistake book — only CONCRETE mistakes the student says they made, or confirms ' +
        '("u\'yu yanlış seçtim"), never a vague difficulty ("integralde zorlandım").',
    ),
  resolveMistakeIds: z.array(z.string()).describe('Mistake handles (H…) the student says are behind them now.'),
  mistakeCorrections: z
    .array(
      z.object({
        mistakeId: z.string().describe('Mistake handle (H…).'),
        correction: z.string().describe('The right way, in one or two sentences, with the formula when there is one.'),
      }),
    )
    .describe(
      '"Doğrusu" written next to entries of the mistake book, when the student asks for it ("H1\'in doğrusunu yaz") ' +
        'or tells you the right way. It replaces what the entry had.',
    ),
  standingDirectives: z
    .array(
      z.object({
        request: z.string().describe('The rule in the student\'s words: "her hafta pazartesileri hafif tut".'),
      }),
    )
    .describe('Rules the weekly planner should follow EVERY week from now on. One-week wishes go in planPreviews.'),
  removeDirectiveIds: z.array(z.string()).describe('Standing rule handles (P…) the student wants gone.'),
  filePlacements: z
    .array(
      z.object({
        fileId: z.string().describe('Dropped file handle (F…).'),
        taskId: z.string().nullable().describe('The task (T…) it belongs to; null when only a topic fits.'),
        topicId: z.string().nullable().describe('The topic (K…) it is material for; null when taskId is set.'),
        title: z.string().nullable().describe('A clearer Turkish name for it ("Ödev 4 çözümleri"); null keeps its own.'),
      }),
    )
    .describe(
      'Where each dropped file belongs, so it is kept as that task\'s or topic\'s attachment and never has to be ' +
        'attached again. Leave out a file that belongs nowhere.',
    ),
  webSearches: z
    .array(z.object({ query: z.string().describe('A search query, in the language the sources are likely in.') }))
    .describe('Web searches; results (W1, W2…) come back in the next step.'),
  urlReads: z
    .array(z.object({ url: z.string().describe('An https address: one the student gave, or a result worth reading.') }))
    .describe('Pages to read in full; their text comes back in the next step.'),
  research: z
    .array(
      z.object({
        question: z.string().describe('What to find out, in one Turkish sentence.'),
        topicIds: z.array(z.string()).describe('Topics (K…) it is about, so their mistakes and syllabus are matched.'),
      }),
    )
    .describe(
      'Deep research when one search is not enough — the student does not understand a topic or wants sources: ' +
        'plan, search the web and academic sources, match against their mistakes and syllabus, synthesise.',
    ),
  materials: z
    .array(
      z.object({
        kind: StudyMaterialKindSchema.describe(
          'worksheet: summary, formulas and worked problems. formula_sheet: formulas only. summary: the topic in ' +
            'brief. mock_exam: a printable exam. quiz: questions solved on the canvas. mixed_set: interleaved ' +
            'questions from two to four topics.',
        ),
        topicIds: z.array(z.string()).describe('Topics (K…) it covers.'),
        taskId: z
          .string()
          .nullable()
          .describe('The task (T…) it is for — a quiz task whose score it will record; else null.'),
        questionCount: z.number().int().nullable().describe('Questions to write; null = 10.'),
        brief: z
          .string()
          .describe(
            'What to emphasise, in one or two sentences — from the mistake book and this conversation. Say here ' +
              'if the student wants the document in Turkish; otherwise it is written in English.',
          ),
      }),
    )
    .describe('Study material to write and open on the canvas. The document itself is written separately.'),
  flashcards: z
    .array(
      z.object({
        topicIds: z.array(z.string()).describe('Topics (K…) the cards are on; empty when the source names them.'),
        cardIds: z.array(z.string()).describe('source cards: the cards (C…) to rewrite; else empty.'),
        source: z
          .enum(['files', 'answer', 'topics', 'cards'])
          .describe(
            'files: from the files of the question (E, F). answer: from your previous answer in CONVERSATION ' +
              '("bunu karta çevir"). topics: from the topics\' material and the mistake book. cards: new cards in ' +
              'place of pointed cards (C…) the student keeps forgetting — split or rephrase them.',
          ),
        count: z.number().int().nullable().describe('Cards to write; null = 12.'),
        brief: z
          .string()
          .describe('What the cards should cover, one or two sentences — what the student asked for, their mistakes.'),
      }),
    )
    .describe(
      'Flashcards to write as DRAFTS (Kartlar): the student approves them before they are studied. One request per answer.',
    ),
  mcpCalls: z
    .array(
      z.object({
        server: z.string().describe('Server name from MCP TOOLS.'),
        tool: z.string().describe('Tool name from MCP TOOLS.'),
        argumentsJson: z.string().describe('The arguments as one JSON object, matching the tool\'s input schema.'),
      }),
    )
    .describe('Calls to the outside tools in MCP TOOLS; results come back in the next step.'),
});
export type AssistantStep = z.infer<typeof AssistantStepSchema>;
type StepField = keyof AssistantStep;

export const EMPTY_ASSISTANT_STEP: AssistantStep = {
  reply: null,
  threadTitle: null,
  telemetry: [],
  noteReads: [],
  quickReplies: [],
  memoriesToSave: [],
  forgetMemoryIds: [],
  examScopeQuestions: [],
  examScopes: [],
  termWeeks: [],
  planPreviews: [],
  taskChangeMode: 'none',
  taskChangeLabel: null,
  ...EMPTY_TASK_CHANGES,
  mistakesToRecord: [],
  resolveMistakeIds: [],
  mistakeCorrections: [],
  standingDirectives: [],
  removeDirectiveIds: [],
  filePlacements: [],
  webSearches: [],
  urlReads: [],
  research: [],
  materials: [],
  flashcards: [],
  mcpCalls: [],
};

/** Which fields each toggle opens, and which of them are reads that need another step. */
const STEP_FIELDS: { always: StepField[]; reads: StepField[] } & Record<AssistantCapability, StepField[]> = {
  always: ['reply', 'threadTitle', 'quickReplies', 'telemetry', 'noteReads'],
  // Memories go into every later answer's prompt: only with write on (security report R-05), so a text read
  // with write off cannot plant a lasting instruction or wipe the student's notes.
  write: [
    'memoriesToSave',
    'forgetMemoryIds',
    'examScopeQuestions',
    'examScopes',
    'termWeeks',
    'planPreviews',
    'taskChangeMode',
    'taskChangeLabel',
    ...TASK_CHANGE_FIELDS,
    'mistakesToRecord',
    'resolveMistakeIds',
    'mistakeCorrections',
    'standingDirectives',
    'removeDirectiveIds',
    'filePlacements',
  ],
  web: ['webSearches', 'urlReads', 'research'],
  files: ['materials', 'flashcards'],
  mcp: ['mcpCalls'],
  reads: ['telemetry', 'noteReads', 'webSearches', 'urlReads', 'research', 'mcpCalls'],
};

export interface AssistantStepScope {
  capabilities: AssistantCapabilities;
  /** The last step the answer may take: no more reads, only the answer. */
  final: boolean;
}

export function assistantStepFields(scope: AssistantStepScope): StepField[] {
  const fields = [
    ...STEP_FIELDS.always,
    ...AssistantCapabilitySchema.options.flatMap((capability) =>
      scope.capabilities[capability] ? STEP_FIELDS[capability] : [],
    ),
  ];
  return scope.final ? fields.filter((field) => !STEP_FIELDS.reads.includes(field)) : fields;
}

/** The step schema this answer may use: only the fields its toggles open. */
export function assistantStepSchemaFor(scope: AssistantStepScope): z.ZodType<Partial<AssistantStep>> {
  const mask: Partial<Record<StepField, true>> = {};
  for (const field of assistantStepFields(scope)) mask[field] = true;
  return AssistantStepSchema.pick(mask);
}

/** A step answered against a narrowed schema, with every field it could not use left empty. */
export function completeAssistantStep(partial: Partial<AssistantStep>): AssistantStep {
  return { ...EMPTY_ASSISTANT_STEP, ...partial };
}

/** Whether a step asked for anything that must come back before the answer can be written. */
export function stepNeedsResults(step: AssistantStep): boolean {
  return STEP_FIELDS.reads.some((field) => (step[field] as readonly unknown[]).length > 0);
}

// ---------------------------------------------------------------------------
// LLM: the writers behind the tools. Each is its own call with its own
// prompt; the conversation step only asks for them.
// ---------------------------------------------------------------------------

/** generate_material: worksheet, formula sheet, summary, mock exam. */
export const StudyMaterialDraftSchema = z.object({
  title: z.string().describe('Title of the document, in the language LANGUAGE names.'),
  markdown: z
    .string()
    .describe(
      'The whole document in Markdown, in the language LANGUAGE names: headings, lists, tables. Formulas in ' +
        'LaTeX between $…$ or $$…$$. Problems numbered, each with its worked solution at the end.',
    ),
});
export type StudyMaterialDraft = z.infer<typeof StudyMaterialDraftSchema>;

/** Structured question input sent by an outside AI in create_study_material (3.1). */
export const StructuredQuestionDraftSchema = z.object({
  id: z.string().trim().min(1).max(40).describe('Question id, e.g. "Q1", "S1".'),
  topic: z.string().trim().min(1).max(40).optional().describe('Topic handle (K…) the question tests.'),
  pattern: z.string().trim().min(1).max(40).nullable().optional().describe('Optional validated pattern handle (O…) from topic_patterns.'),
  points: z.number().min(0).max(1000).describe('Maximum points for this question.'),
  prompt: z.string().trim().min(1).max(8000).describe('Question prompt in Markdown/LaTeX (no a/b/c sub-parts; put breakdown in rubric).'),
  answer: z.string().trim().min(1).max(8000).describe('Worked solution / answer key entry in Markdown/LaTeX.'),
  rubric: z.array(StructuredQuestionRubricStepSchema).max(20).optional().describe('Optional grading rubric steps with point shares.'),
});
export type StructuredQuestionDraft = z.infer<typeof StructuredQuestionDraftSchema>;

/** MCP create_study_material content schema supporting optional structured questions[] (3.1). */
export const McpStudyMaterialDraftSchema = z.object({
  title: z.string().trim().min(1).max(200).describe('Title of the document, in the language LANGUAGE names.'),
  markdown: z
    .string()
    .max(200_000)
    .optional()
    .describe(
      'Full document in Markdown (optional when `questions` is given; otherwise required). Formulas in LaTeX ($…$ / $$…$$). Answer key always at the end.',
    ),
  questions: z
    .array(StructuredQuestionDraftSchema)
    .max(60)
    .optional()
    .describe(
      'Structured questions for mock_exam / worksheet (id, topic K…, optional pattern O…, points, prompt, answer, rubric[]). No a/b/c sub-parts; use rubric steps instead.',
    ),
});
export type McpStudyMaterialDraft = z.infer<typeof McpStudyMaterialDraftSchema>;

/** generate_material: quiz and mixed set. The order of a mixed set is decided by code. */
export const QuizDraftSchema = z.object({
  title: z.string().describe('Title of the quiz, in the language LANGUAGE names.'),
  questions: z
    .array(
      z.object({
        topicId: z.string().describe('Topic handle (K…) the question tests.'),
        pattern: z.string().trim().min(1).max(40).nullable().optional().describe('Optional pattern handle (O…) from topic_patterns.'),
        prompt: z.string().describe('The question in Markdown, in the language LANGUAGE names; formulas in LaTeX.'),
        choices: z.array(z.string()).describe('Four or five options for multiple choice; empty for an open question.'),
        answerIndex: z.number().int().nullable().describe('Index of the right option; null for an open question.'),
        answer: z.string().describe('The right answer, worked out briefly.'),
        explanation: z
          .string()
          .describe('Why — the step students get wrong, tied to the student\'s MISTAKES when one fits.'),
      }),
    )
    .describe('The questions, as many as asked, every listed topic covered.'),
});
export type QuizDraft = z.infer<typeof QuizDraftSchema>;

/** The Feynman check: the student's explanation against the syllabus and the topic's material. */
export const FeynmanReviewDraftSchema = z.object({
  coverage: z
    .number()
    .int()
    .describe('0–100: how much of what this topic needs the explanation carried, judged against SYLLABUS and MATERIAL.'),
  covered: z.array(z.string()).describe('What the explanation got right, short Turkish phrases.'),
  missing: z
    .array(
      z.object({
        point: z.string().describe('What is missing, short Turkish phrase.'),
        why: z.string().describe('Why it matters for this topic, one Turkish sentence.'),
        major: z.boolean().describe('true when the topic cannot be understood without it.'),
      }),
    )
    .describe('What the explanation left out.'),
  misconceptions: z
    .array(
      z.object({
        claim: z.string().describe('What the student wrote that is wrong, quoted or close to it.'),
        correction: z.string().describe('What is right, one or two Turkish sentences.'),
      }),
    )
    .describe('Statements in the explanation that are wrong.'),
  suggestedMistakes: z
    .array(z.object({ body: z.string().describe('A mistake-book entry, one Turkish sentence, in the student\'s voice.') }))
    .describe('Entries worth writing into the mistake book: the major gaps and the misconceptions. At most five.'),
  nextStep: z.string().describe('The one thing to do next, one Turkish sentence.'),
  preQuestionCheck: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(400),
        studentAnswer: z.string().trim().max(1000).nullable().optional(),
        verdict: z.enum(['correct', 'partial', 'wrong', 'missing']),
        note: z.string().trim().max(600).optional(),
      }),
    )
    .max(6)
    .optional()
    .describe('Optional check of the topic briefing\'s 3 pre-questions (when a briefing exists).'),
  closedSinceLast: z
    .array(z.string().trim().min(1).max(300))
    .max(30)
    .optional()
    .describe('Optional items from the previous Feynman review\'s missing list that are now covered.'),
  stillMissing: z
    .array(z.string().trim().min(1).max(300))
    .max(30)
    .optional()
    .describe('Optional items from the previous Feynman review\'s missing list that remain missing.'),
});
export type FeynmanReviewDraft = z.infer<typeof FeynmanReviewDraftSchema>;

/** deep_research, first step: what to look for. */
export const ResearchPlanDraftSchema = z.object({
  queries: z.array(z.string()).describe('Three to six search queries, web and academic, in the sources\' language.'),
  focus: z.string().describe('What the answer must explain, given the student\'s MISTAKES, one Turkish sentence.'),
});
export type ResearchPlanDraft = z.infer<typeof ResearchPlanDraftSchema>;

/** deep_research, last step: the report. */
export const ResearchSynthesisDraftSchema = z.object({
  markdown: z
    .string()
    .describe(
      'The report in Markdown, in the language LANGUAGE names, cited inline: sources as [W1], the student\'s topics and mistakes as [K4], ' +
        '[H2]. Explain where they got stuck before anything else.',
    ),
  usedSourceRefs: z.array(z.string()).describe('The W… sources the report actually relies on.'),
  matchedMistakeIds: z.array(z.string()).describe('Mistake handles (H…) the report explains.'),
});
export type ResearchSynthesisDraft = z.infer<typeof ResearchSynthesisDraftSchema>;
