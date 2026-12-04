// The tools an outside AI gets: everything Tekrar's study assistant can do,
// through the assistant's own tools. Their arguments are the assistant's own
// step fields where there is one (a plan preview, task changes, the mistake
// book), so the rules and the descriptions the assistant's model reads are
// the ones the outside AI reads too; ids are the thread's handles (D1, K4,
// T12, S1, H3, N1…), never raw uuids.
//
// Writing documents: the outside AI is the writer. create_quiz,
// create_study_material, create_flashcards and feynman_review called without
// `content` hand it the brief Tekrar's own writer would get — the topic's
// place in the syllabus, the mistake book, the lecturer's material, the
// kind's rules — and nothing is written; called again with `content`, the
// draft goes through the same code as the assistant's: topics checked, a
// mixed set put in A B C A B A order, the canvas opened, drafts kept for
// Kartlar. No model of Tekrar's is paid for it.
import { z } from 'zod';
import {
  AssistantStepSchema,
  AssistantTaskChangesSchema,
  CanvasArtifactSchema,
  type CardOp,
  CardOpSchema,
  type ContextRef,
  completeAssistantStep,
  EMPTY_TASK_CHANGES,
  FeynmanReviewDraftSchema,
  QuizAnswerSchema,
  QuizArtifactSchema,
  QuizDraftSchema,
  type ResearchReportArtifact,
  StudyMaterialDraftSchema,
  TelemetryViewSchema,
  type WebSource,
} from '../_shared/contracts/assistant.contract.ts';
import { FlashcardDraftSchema } from '../_shared/contracts/cards.contract.ts';
import { normaliseHandoffCode } from '../_shared/domain/outside-ai.ts';
import { replaceRefTags, REF_TAG_PREFIX } from '../_shared/domain/ref-tags.ts';
import { HttpError } from '../_shared/errors.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { addQuizMistakes, examSaveTarget, recordQuizResult, saveArtifact } from '../assistant-chat/artifacts.ts';
import { cardAction } from '../assistant-chat/cards.ts';
import type { ThreadHandles } from '../assistant-chat/handles.ts';
import { buildTurnPrompt } from '../assistant-chat/prompt.ts';
import { quizNotesText } from '../assistant-chat/quiz-notes.ts';
import { readQuestionFiles } from '../assistant-chat/reading.ts';
import { setExamScopes, setTermWeeks } from '../assistant-chat/tools/exam-scope.ts';
import { runFeynmanReview } from '../assistant-chat/tools/feynman.ts';
import { runFlashcards } from '../assistant-chat/tools/flashcards.ts';
import { runMaterials } from '../assistant-chat/tools/materials.ts';
import { manageDirectives, manageMemories, manageMistakes } from '../assistant-chat/tools/notebook.ts';
import { readNotes } from '../assistant-chat/tools/notes.ts';
import { previewPlans } from '../assistant-chat/tools/plan-preview.ts';
import { runTaskChanges } from '../assistant-chat/tools/task-changes.ts';
import { runTelemetry } from '../assistant-chat/tools/telemetry.ts';
import { EMPTY_DIRECTIVES } from '../generate-weekly-plan/directives.ts';
import { parseCardRef, renderCard } from './render.ts';
import { capabilitiesOf, type CallOutcome, type CallPlan, type CallScope, liveUrl } from './run.ts';
import { basePlan, handle, joined, tool, type ToolDef } from './tool-def.ts';
import { MAS_TOOLS } from './mas/index.ts';
import { LIBRARY_TOOLS } from './tools-library.ts';
import { SCHOOL_TOOLS } from './tools-school.ts';
import { STUDY_TIME_TOOLS } from './tools-study-time.ts';

export type { ToolAnnotations, ToolDef } from './tool-def.ts';

const step = AssistantStepSchema.shape;

/** The handles of one kind a call names, resolved now; the unknown ones are said in the answer. */
function refsOf(handles: ThreadHandles, entries: readonly [ContextRef['kind'], string | null | undefined][]): ContextRef[] {
  const prefixOf = REF_TAG_PREFIX as Record<ContextRef['kind'], string>;
  const out: ContextRef[] = [];
  for (const [kind, value] of entries) {
    if (!value) continue;
    const id = handles.idOf(value, prefixOf[kind] as Parameters<ThreadHandles['idOf']>[1]);
    if (id && !out.some((ref) => ref.id === id)) out.push({ kind, id });
  }
  return out;
}

/** The brief a writer gathered for the outside AI, when the call came without its content. */
function briefOf(scope: CallScope, toolName: string): CallOutcome | null {
  const asked = scope.ctx.outside?.asked ?? [];
  if (asked.length === 0) return null;
  const brief = asked[0]!;
  return {
    text: [
      `# Yazım talimatı (${toolName})`,
      'Henüz hiçbir şey yazılmadı. Bu belgeyi sen yazacaksın: aşağıdaki talimat Tekrar\'ın kendi yazarına verilecek olanın aynısı — öğrencinin izlencedeki yeri, hata defteri, hocanın materyali ve türün kuralları.',
      `Yazdıktan sonra ${toolName} aracını AYNI argümanlarla, \`content\` alanını da doldurarak yeniden çağır (biçimi bu aracın girdi şemasında). Belgeyi sohbete yazma; Tekrar tuvalde açar.`,
      '',
      '## Kurallar',
      brief.system,
      '',
      '## Öğrenci ve kaynak',
      brief.user,
    ].join('\n'),
    label: `${toolName}: yazım talimatı hazırlandı`,
  };
}

/** Whether a document call carries its content: only then is anything shown in Tekrar. */
const drafted = (content: unknown): boolean => content !== undefined && content !== null;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
const getState = tool({
  name: 'get_state',
  description:
    "Read the student's study state in Tekrar: courses (D), exams and what they cover (S), the -10…+14 day CALENDAR " +
    '(daysAhead), each day\'s budget and free minutes, tasks near today (T), topics with their review loop (K), open ' +
    'mistakes (H), standing plan rules (P), notes by title (N), memory (M) and the library files pointed at (E). Every row ' +
    'is named by a short handle that stays the same for this whole conversation: copy them into the other tools. Call this ' +
    'first, and again after a change when you need the new numbers.',
  input: z.object({
    full: z
      .boolean()
      .default(true)
      .describe('true: everything listed above. false: only memory, standing rules and the topics `about` names (much shorter).'),
    about: z.string().max(2000).optional().describe('What the conversation is about, in the student\'s words: the topics it names are listed first.'),
  }),
  annotations: { title: 'Öğrencinin durumu', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, 'Durumunu okudu', args.about ?? ''),
  async run(scope, args) {
    const built = buildTurnPrompt({
      snapshot: scope.ctx.snapshot,
      handles: scope.ctx.handles,
      capabilities: capabilitiesOf(scope.deps.connection),
      unavailable: [],
      intent: 'chat',
      question: args.about ?? '',
      history: [],
      documents: scope.ctx.documents,
      imageCount: 0,
      fileSeen: new Map(),
      results: [],
      mcpTools: [],
      step: 1,
      maxSteps: 1,
      sendState: args.full,
      frame: 'outside',
    });
    const { context } = scope.ctx.snapshot;
    return {
      text: built.prompt,
      label: `Durumunu okudu: ${context.courses.length} ders, ${context.topics.length} konu, ${context.tasks.length} görev`,
    };
  },
});

const SEARCH_PREFIX: Record<string, 'N' | 'T' | 'K' | 'D' | 'S' | 'E'> = {
  note: 'N',
  task: 'T',
  topic: 'K',
  course: 'D',
  exam: 'S',
  file: 'E',
};

const search = tool({
  name: 'search',
  description:
    "Search everything the student keeps in Tekrar — notes and their text, tasks, topics, courses, exams, library files and the " +
    'text inside them — Turkish letters and case aside, titles first. Returns handles to use with the other tools.',
  input: z.object({ query: z.string().min(2).max(200).describe('Words to look for.') }),
  annotations: { title: 'Tekrar\'da ara', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `"${args.query}" arandı`, args.query),
  async run(scope, args) {
    const { data, error } = await scope.ctx.user.rpc('search_everything', { p_query: args.query });
    if (error) throw new HttpError('internal', 'Database error during search.', { cause: error });
    const found = (data ?? []).slice(0, 60);
    // The glass wall: a MAS project's notes and files are the project's, never the study side's.
    const ofKind = (kind: string) => found.filter((row) => row.kind === kind).map((row) => row.id);
    const [studyNotes, studyFiles] = await Promise.all([
      ofKind('note').length ? scope.ctx.user.from('notes').select('id').in('id', ofKind('note')).is('mas_project_id', null) : Promise.resolve({ data: [] as { id: string }[] }),
      ofKind('file').length ? scope.ctx.user.from('attachments').select('id').in('id', ofKind('file')).is('mas_project_id', null) : Promise.resolve({ data: [] as { id: string }[] }),
    ]);
    const kept = new Set([...(studyNotes.data ?? []), ...(studyFiles.data ?? [])].map((row) => row.id));
    const rows = found.filter((row) => (row.kind !== 'note' && row.kind !== 'file') || kept.has(row.id)).slice(0, 40);
    if (rows.length === 0) return { text: `"${args.query}" için bir şey bulunamadı.` };
    const lines = rows.map((row) => {
      const prefix = SEARCH_PREFIX[row.kind];
      const name = prefix ? `[${scope.ctx.handles.of(prefix, row.id)}]` : `(${row.kind})`;
      return `- ${name} ${row.title}${row.detail ? ` — ${row.detail}` : ''}${row.snippet ? ` · "${row.snippet.replace(/\s+/g, ' ').slice(0, 200)}"` : ''}`;
    });
    return { text: [`"${args.query}" için ${rows.length} sonuç:`, ...lines].join('\n') };
  },
});

const readNote = tool({
  name: 'read_note',
  description:
    "Read one of the student's own notes (N…) — Markdown with [[links]] to other notes and > [!type] callouts. A long note " +
    'comes cut at its headings and names the ones left out; ask for one heading to read only that section.',
  input: z.object({
    note: handle('Note handle (N…) from get_state or search.'),
    heading: z.string().max(200).optional().describe('One heading of the note to read only its section.'),
  }),
  annotations: { title: 'Not oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.note} notunu okudu`),
  async run(scope, args) {
    return { text: joined(await readNotes(scope.ctx, [{ noteId: args.note, heading: args.heading ?? null }])) };
  },
});

/** A library file's text this long goes back whole; a longer one is cut. */
const MAX_FILE_CHARS = 60_000;

const readFile = tool({
  name: 'read_file',
  description:
    "Read the text of a file in the student's library (E…): a PDF's text layer, or the transcript Tekrar kept of a scan or " +
    'handwriting. Files Tekrar has not scanned yet come back with a note on how to scan them.',
  input: z.object({ file: handle('Library file handle (E…) from get_state or search.') }),
  annotations: { title: 'Dosya oku', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.file} dosyasını okudu`),
  async run(scope, args) {
    const id = scope.ctx.handles.idOf(args.file, 'E');
    if (!id) return { text: `${args.file} bilinmiyor: get_state ya da search ile dosyanın tutamacını al.`, isError: true };
    const { service, user, userId, repo } = scope.ctx;
    const prepared = await readQuestionFiles({ service, user, userId, repo }, [], [id]);
    const document = prepared.documents[0];
    if (!document) {
      const why = prepared.toScan.length > 0
        ? 'Bu dosyanın basılı metni yok ya da el yazısı içeriyor ve henüz taranmadı. Öğrenci Tekrar\'da Dosyalar sayfasından "Şimdi tara" ile taratabilir.'
        : 'Bu dosyanın okunabilen bir metni yok (bir bağlantı ya da görsel olabilir).';
      return { text: [`[${args.file}]`, why, ...prepared.notes].join('\n') };
    }
    const text = document.text.length > MAX_FILE_CHARS ? `${document.text.slice(0, MAX_FILE_CHARS)}\n\n(… dosyanın kalanı sığmadı)` : document.text;
    return {
      text: [`<file handle="${args.file}" name="${document.filename}" read="${document.read === 'ocr' ? 'taranmış' : 'metin'}">`, text, '</file>'].join('\n'),
      label: `${document.filename} dosyasını okudu`,
    };
  },
});

const VIEW_LABEL: Record<z.infer<typeof TelemetryViewSchema>, string> = {
  overview: 'Genel durum',
  capacity: 'Kapasite ve çalışılan süre',
  estimates: 'Tahmin – gerçek süre',
  exam_pace: 'Sınav hızı',
  weak_spots: 'Zayıf konular',
  workload: 'İş yükü',
  course: 'Ders özeti',
  materials: 'Malzemeler',
  checkins: 'Değerlendirmeler',
  focus: 'Çalışma süreleri',
  cards: 'Kartlar',
};

const telemetryItem = step.telemetry.element;

const readTelemetry = tool({
  name: 'read_telemetry',
  description:
    "Measured facts about the student, computed by Tekrar (never estimate them yourself): ask before you judge progress, " +
    'capacity, pace, weak spots or workload. The result also appears as a card on the live canvas.',
  input: z.object({
    view: telemetryItem.shape.view,
    course: handle('Course handle (D…) to narrow to.').optional(),
    exam: handle('Exam handle (S…) for exam_pace or course.').optional(),
    topic: handle('Topic handle (K…) for materials or weak_spots.').optional(),
    task: handle('Task handle (T…) for materials or workload.').optional(),
    days: z.number().int().min(1).max(120).optional().describe('How far back to look ("son 2 hafta" = 14); default 14.'),
  }),
  annotations: { title: 'Telemetri', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(`📊 ${VIEW_LABEL[args.view]}`, `${VIEW_LABEL[args.view]} okundu`),
  async run(scope, args) {
    const blocks = await runTelemetry(scope.ctx, [
      { view: args.view, courseId: args.course ?? null, examId: args.exam ?? null, topicId: args.topic ?? null, taskId: args.task ?? null, days: args.days ?? null },
    ]);
    return { text: joined(blocks), summary: `${VIEW_LABEL[args.view]} — sonuç yukarıdaki kartta.` };
  },
});

// ---------------------------------------------------------------------------
// A question handed over from a Tekrar screen
// ---------------------------------------------------------------------------
const NEEDS_LINE = {
  write: 'Bu istek plan ya da görev değişikliği istiyor: preview_plan / change_tasks (önizleme ya da öneri, geri alınabilir).',
  files: 'Bu istek bir belge, sınav ya da kart istiyor: create_quiz, create_study_material ya da create_flashcards (önce content olmadan çağır, talimatı al).',
  web: 'Bu istek kaynak araması istiyor: kendi web aramanı kullan, sonucu publish_research_report ile tuvale koy.',
} as const;

/** Set by openHandoff's plan for its run: the hand-off it found. */
const handoffs = new WeakMap<CallPlan, { code: string; request: string; refs: ContextRef[]; needs: keyof typeof NEEDS_LINE | null }>();

const openHandoff = tool({
  name: 'open_handoff',
  description:
    'Open a question the student handed over from a Tekrar screen ("Dış yapay zekâyla çalış"). Their message carries a ' +
    'six-letter code ("Tekrar devri K7M2QX: …"); without a code, the newest hand-off of the last hour opens. Returns the ' +
    'whole question, the rows it points at (with their notes and files) and what it needs. Call it before anything else ' +
    'when the student\'s message names a Tekrar devri.',
  input: z.object({ code: z.string().max(12).optional().describe('The six letters after "Tekrar devri".') }),
  annotations: { title: 'Tekrar devrini aç', readOnlyHint: false, idempotentHint: true, openWorldHint: false },
  writes: false,
  async plan(args, deps) {
    const code = args.code ? normaliseHandoffCode(args.code) : null;
    if (args.code && !code) throw new HttpError('bad_request', `"${args.code}" bir Tekrar devir kodu değil (6 harf, ör. K7M2QX).`);
    const found = await deps.store.openHandoff(code, deps.session.id, deps.connection.id);
    if (!found) {
      throw new HttpError(
        'not_found',
        code ? `${code} kodlu bir devir yok ya da süresi doldu.` : 'Son bir saatte açılmamış bir devir yok. Öğrenci Tekrar\'daki "Dış yapay zekâ" düğmesinden başlatabilir.',
      );
    }
    const plan: CallPlan = {
      ...basePlan('Devir', `Devri açtı: ${found.request.slice(0, 120)}`, found.request),
      refs: found.refs,
      files: [],
      threadId: found.threadId,
      question: found.request,
    };
    handoffs.set(plan, { code: found.code, request: found.request, refs: found.refs, needs: found.needs });
    return plan;
  },
  async run(scope, _args, plan) {
    const found = handoffs.get(plan);
    if (!found) throw new HttpError('internal', 'Devir okunamadı.');
    const { ctx } = scope;
    const handleOf = (ref: Pick<ContextRef, 'kind' | 'id'>) =>
      ctx.handles.of(REF_TAG_PREFIX[ref.kind] as Parameters<ThreadHandles['of']>[0], ref.id);
    const question = replaceRefTags(found.request, found.refs, handleOf);
    const { service, user, userId, repo } = ctx;
    const attachments = found.refs.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id);
    const prepared = attachments.length > 0 ? await readQuestionFiles({ service, user, userId, repo }, [], attachments) : null;
    const state = buildTurnPrompt({
      snapshot: ctx.snapshot,
      handles: ctx.handles,
      capabilities: capabilitiesOf(scope.deps.connection),
      unavailable: [],
      intent: 'chat',
      question,
      history: [],
      documents: prepared?.documents ?? [],
      imageCount: 0,
      fileSeen: new Map(),
      results: [],
      mcpTools: [],
      step: 1,
      maxSteps: 1,
      sendState: false,
      frame: 'outside',
    });
    const link = liveUrl(scope.deps.env, scope.threadId);
    return {
      text: [
        `# Tekrar devri ${found.code}`,
        '',
        '## Öğrencinin isteği',
        question,
        '',
        ...(found.needs ? [NEEDS_LINE[found.needs], ''] : []),
        'Öğrenci bu isteği Tekrar\'dan gönderdi; açık Tekrar sekmesi bu sohbeti canlı gösteriyor' +
          (link ? ` (${link})` : '') +
          '. Planı, görevleri ya da sınavları gerekiyorsa önce get_state çağır.',
        '',
        '## İsteğin gösterdiği satırlar',
        state.prompt,
      ].join('\n'),
      summary: `🔌 ${scope.deps.connection.name} isteği açtı ve üzerinde çalışıyor.`,
    };
  },
});

// ---------------------------------------------------------------------------
// Plans and tasks — the assistant's own writes
// ---------------------------------------------------------------------------
const planItem = step.planPreviews.element;

const PLAN_KIND_LABEL = { week: 'Haftalık plan', day: 'Gün planı', exam_sprint: 'Sınav haftası planı', recovery: 'Telafi planı' } as const;

const previewPlan = tool({
  name: 'preview_plan',
  description:
    'A PREVIEW of a study plan made by Tekrar\'s own planner — nothing is written. It comes back as a diff (+ added, → ' +
    'moved, − removed) and as a card on the live canvas; the student taps Uygula there, or asks you and you call ' +
    'press_card_button with "apply" (add_on_top keeps what is planned and adds; undo takes an applied plan back). Within 7 ' +
    'days of an exam use kind exam_sprint for it. A plan chooses its own work: work the student names goes to change_tasks ' +
    'addWork. It never moves existing tasks: that is change_tasks too.',
  input: planItem,
  annotations: { title: 'Plan önizlemesi', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`${PLAN_KIND_LABEL[args.kind]}${args.request ? `: ${args.request}` : ''}`, `${PLAN_KIND_LABEL[args.kind]} önizlemesi`, args.request ?? ''),
  async run(scope, args) {
    const blocks = await previewPlans(scope.ctx, [args], new Set());
    return { text: joined(blocks), summary: `${PLAN_KIND_LABEL[args.kind]} önizlemesi hazır: kartta Uygula, Üstüne ekle ya da Vazgeç.` };
  },
});

const changeTasks = tool({
  name: 'change_tasks',
  description:
    "Change the student's tasks through Tekrar's check-in engine, with its rules: move (taskReschedules), remove, clear a " +
    'day and spread its work (dayClearances), lighten a crowded day (dayLoads), lift a day\'s limit (capacityWaivers), hold a ' +
    'course, split a task into steps (taskBreakdowns), spread late work (backlogActions), set priorities, and add work the ' +
    'student names (addWork: a review, concept note, Feynman, quiz, problems, a mixed set). A move takes the whole card; ' +
    'stepMoves moves one step of a card by itself. mode "apply" only when the ' +
    'student asked for exactly these changes in their message — every applied change can be undone from its card; ' +
    '"propose" when the idea or the choice is yours: a card the student applies with one tap. Write daysAhead from the ' +
    'CALENDAR of get_state.',
  input: z.object({
    mode: z.enum(['apply', 'propose']).describe('apply: now (undoable). propose: a card the student applies.'),
    label: z.string().min(2).max(120).describe('Short Turkish title for the change set ("Geciken 6 işi 7 güne dağıt").'),
    ...AssistantTaskChangesSchema.partial().shape,
    stepMoves: z
      .array(z.object({ taskId: handle('The step (T…) to move.'), dueInDays: z.number().int().describe('Its new day, as daysAhead in the CALENDAR.') }))
      .max(20)
      .optional()
      .describe('One step of a card moved alone ("yalnızca Feynman\'ı cumaya al"): the other steps stay and it remains part of the card.'),
  }),
  annotations: { title: 'Görevleri değiştir', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`${args.mode === 'apply' ? 'Değişiklik' : 'Öneri'}: ${args.label}`, args.label, args.label),
  async run(scope, args) {
    const { mode, label, stepMoves, ...changes } = args;
    const decided = completeAssistantStep({ ...EMPTY_TASK_CHANGES, ...changes, taskChangeMode: mode, taskChangeLabel: label });
    const outcome = await runTaskChanges(scope.ctx, decided, `🔌 ${scope.deps.connection.name}`, new Set(), stepMoves ?? []);
    if (outcome.blocks.length === 0) return { text: 'Bir değişiklik verilmedi: listelerden en az birini doldur.', isError: true };
    return {
      text: joined(outcome.blocks),
      summary: mode === 'apply' ? `${label} — uygulandı; kartta Geri al var.` : `${label} — öneri; kartta Uygula ile yapılır.`,
    };
  },
});

const setExamScope = tool({
  name: 'set_exam_scope',
  description:
    'Write which topics an exam covers, when the student says it ("vize ilk beş haftayı kapsıyor", "finalde Carnot da ' +
    'var"). Before planning for an exam that covers no topics yet, ask the student instead of guessing.',
  input: z.object({ scopes: step.examScopes }),
  annotations: { title: 'Sınav kapsamı', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan('Sınav kapsamı', `Sınav kapsamı yazıldı (${args.scopes.length})`),
  async run(scope, args) {
    return { text: joined(await setExamScopes(scope.ctx, args.scopes)), summary: 'Sınav kapsamı yazıldı; kartta Geri al var.' };
  },
});

const setTermWeek = tool({
  name: 'set_term_week',
  description: 'Set the teaching week it is now ("6. haftadayız"), when the student says it and get_state shows it unknown or wrong.',
  input: z.object({ entries: step.termWeeks }),
  annotations: { title: 'Dönem haftası', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: () => basePlan('Dönem haftası', 'Dönem haftası yazıldı'),
  async run(scope, args) {
    return { text: joined(await setTermWeeks(scope.ctx, args.entries)), summary: 'Dönem haftası güncellendi.' };
  },
});

const updateMistakeBook = tool({
  name: 'update_mistake_book',
  description:
    'The mistake book (Hata defteri): add CONCRETE mistakes the student says they made or confirms, in their own words — ' +
    'never a vague "X\'te zorlandım"; resolve entries (H…) they say are behind them; write "Doğrusu" next to entries.',
  input: z.object({
    add: step.mistakesToRecord.optional(),
    resolve: step.resolveMistakeIds.optional(),
    corrections: step.mistakeCorrections.optional(),
  }),
  annotations: { title: 'Hata defteri', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan('Hata defteri', `Hata defteri: ${args.add?.length ?? 0} yeni, ${args.resolve?.length ?? 0} çözüldü`),
  async run(scope, args) {
    const blocks = await manageMistakes(scope.ctx, args.add ?? [], args.resolve ?? [], args.corrections ?? []);
    if (blocks.length === 0) return { text: 'Hata defterine yazılacak bir şey verilmedi.', isError: true };
    return { text: joined(blocks), summary: 'Hata defteri güncellendi.' };
  },
});

/** The rule's name in the student's list; asking for it twice keeps one. */
export const EXAM_EVE_RULE = 'Sınavdan önceki gün o dersin yeni konusu planlanmaz.';

const updateStandingRules = tool({
  name: 'update_standing_rules',
  description:
    'Standing plan rules the weekly planner follows EVERY week ("her hafta cuma hafif olsun"); remove rules (P…). ' +
    'One-week wishes go in preview_plan\'s request instead. noNewTopicBeforeExam keeps a course\'s new topics off the day ' +
    'before its exam in every weekly and daily plan; change_tasks moves are not bound by it, so check those yourself.',
  input: z.object({
    add: step.standingDirectives.optional(),
    remove: step.removeDirectiveIds.optional(),
    noNewTopicBeforeExam: z.boolean().optional().describe('true: keep this rule (no model is asked). To drop it, remove its P… handle.'),
  }),
  annotations: { title: 'Kalıcı plan kuralları', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: () => basePlan('Kalıcı plan kuralları', 'Kalıcı plan kuralları güncellendi'),
  async run(scope, args) {
    const ready = args.noNewTopicBeforeExam ? [{ label: EXAM_EVE_RULE, directives: { ...EMPTY_DIRECTIVES, noNewTopicBeforeExam: true } }] : [];
    const blocks = await manageDirectives(scope.ctx, args.add ?? [], args.remove ?? [], ready);
    if (blocks.length === 0) return { text: 'Eklenecek ya da silinecek bir kural verilmedi.', isError: true };
    return { text: joined(blocks), summary: 'Kalıcı plan kuralları güncellendi.' };
  },
});

const updateMemories = tool({
  name: 'update_memories',
  description:
    'Lasting facts about how this student studies — said by them or plain from the conversation (never a schedule, never a ' +
    'mistake, never what memory already holds) — shared with Tekrar\'s own assistant; forget memories (M…) on request.',
  input: z.object({ save: step.memoriesToSave.optional(), forget: step.forgetMemoryIds.optional() }),
  annotations: { title: 'Asistan hafızası', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: () => basePlan('Hafıza', 'Hafıza güncellendi'),
  async run(scope, args) {
    const blocks = await manageMemories(scope.ctx, args.save ?? [], args.forget ?? []);
    if (blocks.length === 0) return { text: 'Kaydedilecek ya da unutulacak bir şey verilmedi.', isError: true };
    return { text: joined(blocks), summary: 'Hafıza güncellendi.' };
  },
});

const BUTTON_WORD: Record<CardOp, string> = { apply: 'Uygula', add_on_top: 'Üstüne ekle', undo: 'Geri al', dismiss: 'Vazgeç' };

const pressCardButton = tool({
  name: 'press_card_button',
  description:
    'Press a button on a card for the student — only when they ask you to ("uygula", "geri al"): apply a plan preview or a ' +
    'proposed change set, add_on_top (a weekly preview again, keeping what is planned), undo an applied plan, change set ' +
    'or exam scope, dismiss. Card references come with the results of the other tools.',
  input: z.object({
    card: z.string().min(10).max(90).describe('The card reference "<answer id>:<card id>" a tool result gave.'),
    button: CardOpSchema,
  }),
  annotations: { title: 'Kart düğmesi', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `Kart: ${BUTTON_WORD[args.button]}`),
  async run(scope, args) {
    const ref = parseCardRef(args.card);
    if (!ref) return { text: `"${args.card}" bir kart referansı değil ("<cevap id>:<kart id>").`, isError: true };
    const { deps, ctx, conversation, today } = scope;
    const result = await cardAction(
      { service: ctx.service, user: ctx.user, userId: ctx.userId, env: deps.env, log: deps.log, settings: deps.settings, conversation },
      { messageId: ref.messageId, cardId: ref.cardId, op: args.button, today },
    );
    for (const family of result.invalidate) ctx.invalidate.add(family);
    const pressed = result.cards.find((card) => card.id === ref.cardId);
    const added = result.cards.filter((card) => card.id !== ref.cardId && !card.id.startsWith('replies'));
    return {
      text: [
        `${BUTTON_WORD[args.button]} yapıldı.`,
        ...(pressed ? [renderCard(ref.messageId, pressed)] : []),
        ...(args.button === 'add_on_top' ? added.slice(-1).map((card) => renderCard(ref.messageId, card)) : []),
      ].join('\n\n'),
      label: `Kart: ${BUTTON_WORD[args.button]}`,
    };
  },
});

// ---------------------------------------------------------------------------
// Documents, quizzes, cards — the outside AI writes, Tekrar shows
// ---------------------------------------------------------------------------
const topicsField = z.array(handle('Topic handle (K…).')).min(1).max(4).describe('Topics (K…) it covers.');
const taskField = handle('The task (T…) it is for — a quiz task or a mixed set whose score it records.').optional();
const briefField = z
  .string()
  .max(1000)
  .describe('What to emphasise, one or two sentences: the student\'s request, their mistakes. Write "Türkçe hazırla" here for a Turkish document; otherwise it is English, like the courses.');
const filesField = z.array(handle('Library file (E…).')).max(4).optional().describe('Library files (E…) to base it on: their text goes into the brief.');

const MATERIAL_LABEL = { worksheet: 'Çalışma kâğıdı', formula_sheet: 'Formül kâğıdı', summary: 'Konu özeti', mock_exam: 'Deneme sınavı' } as const;

const createStudyMaterial = tool({
  name: 'create_study_material',
  description:
    'A printable study document opened on Tekrar\'s canvas: worksheet (summary, formulas, worked problems), formula_sheet, ' +
    'summary or mock_exam. Call it first WITHOUT content: you get the brief Tekrar\'s writer would get. Write the document ' +
    'from it and call again with the same arguments and content. The student saves it as a PDF next to the topic ' +
    '(save_document does it for them). Never paste the document into the chat.',
  input: z.object({
    kind: z.enum(['worksheet', 'formula_sheet', 'summary', 'mock_exam']),
    topics: topicsField,
    task: taskField,
    questionCount: z.number().int().min(1).max(20).optional().describe('Problems to write; default 10.'),
    brief: briefField,
    files: filesField,
    content: StudyMaterialDraftSchema.optional().describe('The document you wrote from the brief: a title and the whole Markdown, formulas in LaTeX.'),
  }),
  annotations: { title: 'Çalışma belgesi', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? `📄 ${MATERIAL_LABEL[args.kind]}` : null, `📄 ${MATERIAL_LABEL[args.kind]}`, args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['study_material', args.content]]) : new Map(),
  }),
  async run(scope, args) {
    const blocks = await runMaterials(
      scope.ctx,
      [{ kind: args.kind, topicIds: args.topics, taskId: args.task ?? null, questionCount: args.questionCount ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_study_material');
    if (brief) return brief;
    const opened = scope.ctx.answer.canvas;
    return {
      text: [joined(blocks), ...(opened && scope.answerId ? [`Belge kimliği (save_document için): ${scope.answerId}`] : [])].join('\n\n'),
      summary: opened ? `${MATERIAL_LABEL[args.kind]} tuvalde açıldı.` : `${MATERIAL_LABEL[args.kind]} yazılamadı; nedeni yukarıda.`,
      isError: opened === null,
    };
  },
});

const createQuiz = tool({
  name: 'create_quiz',
  description:
    'A quiz the student solves on Tekrar\'s live canvas, one question at a time, with its animations: quiz (one topic or ' +
    'more) or mixed_set (2–4 topics, interleaved A B C A B A by Tekrar). Tied to a quiz task or a mixed set (task), the ' +
    'score is recorded there, through the same rules as the task screen. Call it first WITHOUT content to get the brief, ' +
    'write the questions, call again with content. Then tell the student it is open in Tekrar; read the outcome with ' +
    'get_quiz_result. If they would rather answer here, ask the questions one by one and send their answers with ' +
    'submit_quiz_answers. Never give away an answer they have not given.',
  input: z.object({
    kind: z.enum(['quiz', 'mixed_set']),
    topics: topicsField,
    task: taskField,
    questionCount: z.number().int().min(3).max(24).optional().describe('Questions to write; default 10.'),
    brief: briefField,
    files: filesField,
    content: QuizDraftSchema.optional().describe('The questions you wrote from the brief, each on one listed topic (K…).'),
  }),
  annotations: { title: 'Canlı sınav', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? `📝 ${args.kind === 'mixed_set' ? 'Karışık set' : 'Mini sınav'}` : null, args.kind === 'mixed_set' ? '📝 Karışık set' : '📝 Mini sınav', args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['quiz', args.content]]) : new Map(),
  }),
  async run(scope, args) {
    const blocks = await runMaterials(
      scope.ctx,
      [{ kind: args.kind, topicIds: args.topics, taskId: args.task ?? null, questionCount: args.questionCount ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_quiz');
    if (brief) return brief;
    const quiz = scope.ctx.answer.canvas;
    if (quiz?.kind !== 'quiz' || !scope.answerId) return { text: joined(blocks), summary: 'Sınav yazılamadı; nedeni yukarıda.', isError: true };
    const handle = scope.ctx.handles.of('Z', scope.answerId);
    return {
      text: [joined(blocks), `Sınavın tutamacı: ${handle} (get_quiz_result / submit_quiz_answers / quiz_to_mistake_book için).`].join('\n\n'),
      summary: `${quiz.mode === 'mixed_set' ? 'Karışık set' : 'Mini sınav'} [${handle}] tuvalde: "${quiz.title}", ${quiz.questions.length} soru. Çözmeye başlayabilirsin.`,
      label: `📝 "${quiz.title}" tuvalde — çözmeye hazır`,
    };
  },
});

/** The quiz a Z handle names, as its answer row keeps it. */
async function loadQuiz(scope: CallScope, value: string) {
  const messageId = scope.ctx.handles.idOf(value, 'Z');
  if (!messageId) throw new HttpError('not_found', `${value} bilinmiyor: create_quiz'in verdiği Z… tutamacını kullan.`);
  const { data, error } = await scope.ctx.user.from('assistant_messages').select('id, thread_id, canvas_artifact').eq('id', messageId).maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load quiz.', { cause: error });
  const quiz = QuizArtifactSchema.safeParse(data?.canvas_artifact);
  if (!data || !quiz.success) throw new HttpError('not_found', 'Bu sınav bulunamadı.');
  return { messageId, threadId: data.thread_id, quiz: quiz.data };
}

const getQuizResult = tool({
  name: 'get_quiz_result',
  description:
    'How the student did on a canvas quiz (Z…): the score per topic, each wrong answer with what they chose and the key, ' +
    'and the notes they wrote on questions while solving. "Not finished yet" while they are still solving it.',
  input: z.object({ quiz: handle('Quiz handle (Z…) from create_quiz.') }),
  annotations: { title: 'Sınav sonucu', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(null, `${args.quiz} sonucu okundu`),
  async run(scope, args) {
    const { messageId, quiz } = await loadQuiz(scope, args.quiz);
    const { handles } = scope.ctx;
    const { data: notes } = await scope.ctx.user.from('quiz_notes').select('question_id, body').eq('message_id', messageId);
    const noted = quizNotesText(
      { messageId, quiz, notes: (notes ?? []).map((row) => ({ questionId: row.question_id, body: row.body })) },
      (topicId) => handles.of('K', topicId),
    );
    if (!quiz.result) {
      const answeredNote = (notes ?? []).length > 0 ? `\n\nÖğrencinin şimdiye kadarki notları:\n${noted}` : '';
      return { text: `"${quiz.title}" henüz bitirilmedi (${quiz.questions.length} soru). Öğrenci Tekrar'da çözüyor.${answeredNote}` };
    }
    const result = quiz.result;
    const wrong = result.answers.filter((answer) => !answer.correct);
    const lines = [
      `"${quiz.title}": ${result.correct}/${result.total} doğru · ${result.recorded === 'none' ? 'bir göreve işlenmedi' : result.recorded === 'mixed_set' ? 'karışık sete işlendi' : 'sınav görevine işlendi'}`,
      ...result.byTopic.map((topic) => `- [${handles.of('K', topic.topicId)}] ${topic.correct}/${topic.total}`),
    ];
    if (wrong.length > 0) {
      lines.push('', 'Yanlışlar:');
      for (const answer of wrong) {
        const question = quiz.questions.find((row) => row.id === answer.questionId);
        if (!question) continue;
        const chosen = answer.choiceIndex === null ? 'açık uçlu, kendi değerlendirmesi: yanlış' : question.choices[answer.choiceIndex] ?? '—';
        lines.push(
          `- ${question.id} [${handles.of('K', question.topicId)}]: ${question.prompt.replace(/\s+/g, ' ').slice(0, 300)}`,
          `  seçtiği: ${chosen} · doğrusu: ${question.answer.replace(/\s+/g, ' ').slice(0, 300)}`,
        );
      }
    }
    if ((notes ?? []).length > 0) lines.push('', 'Öğrencinin soru notları:', noted);
    return { text: lines.join('\n') };
  },
});

const submitQuizAnswers = tool({
  name: 'submit_quiz_answers',
  description:
    'The student answered a canvas quiz here in the chat instead: send their answers and Tekrar scores them itself (never ' +
    'score it yourself) and records the score on the quiz task or mixed set, exactly as the canvas would. choice is the ' +
    '0-based index of the option they picked; an open question gets selfCorrect — the student\'s own "doğru yaptım / ' +
    'yanlış yaptım" after seeing the answer.',
  input: z.object({
    quiz: handle('Quiz handle (Z…).'),
    answers: z
      .array(
        z.object({
          question: z.string().min(1).max(20).describe('Question id: q1, q2…'),
          choice: z.number().int().min(0).max(5).nullable().optional(),
          selfCorrect: z.boolean().nullable().optional(),
        }),
      )
      .min(1)
      .max(40),
  }),
  annotations: { title: 'Sınavı puanla', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `${args.quiz} puanlandı`),
  async run(scope, args) {
    const { messageId } = await loadQuiz(scope, args.quiz);
    const { ctx, deps, today } = scope;
    const answers = args.answers.map((answer) =>
      QuizAnswerSchema.parse({ questionId: answer.question, choiceIndex: answer.choice ?? null, selfCorrect: answer.selfCorrect ?? null }),
    );
    const response = await recordQuizResult(
      {
        service: ctx.service,
        user: ctx.user,
        userId: ctx.userId,
        model: `🔌 ${deps.connection.name}`,
        llm: () => createLlmProvider(deps.env, deps.settings.model, deps.settings.apiKey, deps.settings.effort),
      },
      { messageId, answers, today },
    );
    for (const family of response.invalidate) ctx.invalidate.add(family);
    const result = response.artifact.kind === 'quiz' ? response.artifact.result : null;
    return {
      text: [
        result ? `${result.correct}/${result.total} doğru.` : 'Puanlandı.',
        ...(response.note ? [response.note] : []),
        ...(response.cardsAdded > 0 ? [`${response.cardsAdded} yanlış Kartlar'a eklendi.`] : []),
        'Ayrıntı için get_quiz_result.',
      ].join(' '),
      label: result ? `${args.quiz}: ${result.correct}/${result.total} doğru` : `${args.quiz} puanlandı`,
    };
  },
});

const quizToMistakeBook = tool({
  name: 'quiz_to_mistake_book',
  description: 'Write a finished quiz\'s wrong answers into the mistake book, each with its key as "Doğrusu" — when the student wants it.',
  input: z.object({ quiz: handle('Quiz handle (Z…).') }),
  annotations: { title: 'Yanlışları hata defterine', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(null, `${args.quiz} yanlışları hata defterine`),
  async run(scope, args) {
    const { messageId } = await loadQuiz(scope, args.quiz);
    const { ctx } = scope;
    const response = await addQuizMistakes({ service: ctx.service, user: ctx.user, userId: ctx.userId }, messageId);
    for (const family of response.invalidate) ctx.invalidate.add(family);
    return { text: response.mistakesAdded > 0 ? `${response.mistakesAdded} yanlış hata defterine yazıldı.` : 'Yanlışların hepsi zaten hata defterinde.' };
  },
});

const createFlashcards = tool({
  name: 'create_flashcards',
  description:
    'Flashcards for Kartlar (spaced repetition), written as DRAFTS the student approves (on the card in Tekrar, or ' +
    'press_card_button apply when they ask). From the topics\' material and mistakes, from library files (files), or ' +
    'rewriting cards they keep forgetting (rewriteCards). Call it first WITHOUT content for the brief, then with content. ' +
    'Never write the cards into the chat.',
  input: z.object({
    topics: z.array(handle('Topic handle (K…).')).max(4).describe('Topics (K…) the cards are on.'),
    files: filesField,
    rewriteCards: z.array(handle('Card handle (C…).')).max(20).optional().describe('Cards (C…) to split or ask another way.'),
    count: z.number().int().min(1).max(40).optional().describe('Cards to write; default 12.'),
    brief: z.string().max(1000).describe('What the cards should cover: the student\'s request, their mistakes.'),
    content: FlashcardDraftSchema.optional().describe('The cards you wrote from the brief.'),
  }),
  annotations: { title: 'Kart taslakları', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => ({
    ...basePlan(drafted(args.content) ? '🃏 Kart taslakları' : null, '🃏 Kart taslakları', args.brief),
    files: args.files ?? [],
    drafts: drafted(args.content) ? new Map([['flashcards', args.content]]) : new Map(),
  }),
  async run(scope, args) {
    const source = (args.rewriteCards?.length ?? 0) > 0 ? 'cards' : (args.files?.length ?? 0) > 0 ? 'files' : 'topics';
    const blocks = await runFlashcards(
      scope.ctx,
      [{ topicIds: args.topics, cardIds: args.rewriteCards ?? [], source, count: args.count ?? null, brief: args.brief }],
      new Set(),
    );
    const brief = briefOf(scope, 'create_flashcards');
    if (brief) return brief;
    const made = scope.ctx.answer.cards.some((card) => card.type === 'card_drafts');
    return {
      text: joined(blocks),
      summary: made ? 'Kart taslakları hazır: kartta ya da Kartlar sayfasında onayla.' : 'Kartlar yazılamadı; nedeni yukarıda.',
      isError: !made,
    };
  },
});

const feynmanReview = tool({
  name: 'feynman_review',
  description:
    'The Feynman check: the student\'s own explanation of a topic, judged against its place in the syllabus and the ' +
    'lecturer\'s material. Opens on the canvas\'s Feynman tab — what it carried, what is missing, what is wrong — with ' +
    'mistake-book entries one tap away. Call it first WITHOUT content for the brief, then with content (Turkish).',
  input: z.object({
    topic: handle('Topic handle (K…) the explanation is about.'),
    task: handle('A Feynman task (T…) it was written for.').optional(),
    explanation: z.string().min(20).max(12_000).describe('The student\'s explanation, as they wrote it.'),
    files: filesField,
    content: FeynmanReviewDraftSchema.optional().describe('Your review, written from the brief.'),
  }),
  annotations: { title: 'Feynman kontrolü', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan(args) {
    return {
      ...basePlan(drafted(args.content) ? `🧠 Feynman kontrolü: ${args.topic}` : null, '🧠 Feynman kontrolü', args.explanation),
      files: args.files ?? [],
      drafts: drafted(args.content) ? new Map([['feynman_review', args.content]]) : new Map(),
      // The check finds its topic among the rows pointed at, as when the student tags it with @.
      pointAt: (handles) => refsOf(handles, [['topic', args.topic], ['task', args.task]]),
    };
  },
  async run(scope, args) {
    if (!scope.ctx.snapshot.pointed.some((row) => row.ref.kind === 'topic')) {
      return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
    }
    const blocks = await runFeynmanReview(scope.ctx, scope.ctx.documents);
    const brief = briefOf(scope, 'feynman_review');
    if (brief) return brief;
    const opened = scope.ctx.answer.canvas?.kind === 'feynman_review';
    return {
      text: joined(blocks),
      summary: opened ? 'Feynman kontrolü tuvalde: eksikleri tek dokunuşla hata defterine yazabilirsin.' : 'Feynman kontrolü yazılamadı; nedeni yukarıda.',
      isError: !opened,
    };
  },
});

const publishResearchReport = tool({
  name: 'publish_research_report',
  description:
    'Put a research report you wrote — from your own web search — on Tekrar\'s canvas, with its sources, so the student ' +
    'keeps it beside their topic. Cite sources inline as [W1], [W2] in the order of `sources`, and the student\'s rows by handle.',
  input: z.object({
    question: z.string().min(3).max(1000).describe('What the report answers, one Turkish sentence.'),
    topics: z.array(handle('Topic handle (K…).')).max(10).optional(),
    markdown: z.string().min(40).max(200_000).describe('The report in Markdown, formulas in LaTeX.'),
    sources: z
      .array(z.object({ title: z.string().min(1).max(300), url: z.url(), snippet: z.string().max(600).optional() }))
      .max(30)
      .describe('Sources in citation order: the first is [W1].'),
    language: z.enum(['tr', 'en']).default('tr'),
  }),
  annotations: { title: 'Araştırma raporu', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan('🔎 Araştırma raporu', `🔎 ${args.question}`, args.question),
  run(scope, args) {
    const { handles, answer } = scope.ctx;
    const topicIds = (args.topics ?? []).map((value) => handles.idOf(value, 'K')).filter((id): id is string => id !== null);
    const sources: WebSource[] = args.sources.map((source, index) => ({
      ref: `W${index + 1}`,
      title: source.title,
      url: source.url,
      site: new URL(source.url).hostname.replace(/^www\./, '').slice(0, 120),
      snippet: source.snippet ?? '',
    }));
    const artifact: ResearchReportArtifact = {
      kind: 'research_report',
      id: crypto.randomUUID(),
      question: args.question,
      markdown: args.markdown,
      sources,
      topicIds,
      language: args.language,
    };
    answer.setCanvas(artifact);
    return Promise.resolve({
      text: `Rapor tuvalde açıldı (${sources.length} kaynak). Belge kimliği: ${scope.answerId}`,
      summary: `Araştırma raporu tuvalde: ${args.question}`,
    });
  },
});

const saveDocument = tool({
  name: 'save_document',
  description:
    'Keep a canvas document (a study material or a quiz) as a PDF next to its topic — and its task — in the student\'s ' +
    'library, Turkish characters and formulas set properly. What "Eklere kaydet" does on the canvas.',
  input: z.object({
    document: z.string().min(2).max(40).describe('The document id a create_* result gave, or a quiz handle (Z…).'),
    topic: handle('Topic (K…) to keep it under; default its own first topic.').optional(),
    task: handle('Task (T…) to keep it on as well.').optional(),
  }),
  annotations: { title: 'PDF olarak kaydet', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: () => basePlan(null, 'Belge PDF olarak kaydedildi'),
  async run(scope, args) {
    const { handles, user, service, userId } = scope.ctx;
    const messageId = /^[0-9a-f-]{36}$/i.test(args.document) ? args.document.toLowerCase() : handles.idOf(args.document, 'Z');
    if (!messageId) return { text: `${args.document} bir belge kimliği değil.`, isError: true };
    const { data } = await user.from('assistant_messages').select('canvas_artifact').eq('id', messageId).maybeSingle();
    const artifact = CanvasArtifactSchema.safeParse(data?.canvas_artifact).data;
    if (!artifact || (artifact.kind !== 'material' && artifact.kind !== 'quiz')) return { text: 'Bu kimlikte kaydedilecek bir belge yok.', isError: true };
    let topicId = args.topic ? handles.idOf(args.topic, 'K') : null;
    let taskId = args.task ? handles.idOf(args.task, 'T') : null;
    if (!topicId) {
      const target = await examSaveTarget(user, artifact).catch(() => null);
      topicId = target?.topicId ?? null;
      taskId ??= target?.taskId ?? null;
    }
    if (!topicId) return { text: 'Belgenin bir konusu yok: topic ile hangi konuya kaydedileceğini söyle.', isError: true };
    const saved = await saveArtifact({ service, user, userId }, { messageId, topicId, taskId });
    scope.ctx.invalidate.add('attachments');
    return {
      text: `"${saved.title}" PDF olarak [${handles.of('K', topicId)}]${taskId ? ` ve [${handles.of('T', taskId)}]` : ''} eklerine kaydedildi.`,
      label: `"${saved.title}" PDF olarak kaydedildi`,
    };
  },
});

// ---------------------------------------------------------------------------
// Notes and the live canvas
// ---------------------------------------------------------------------------
const createNote = tool({
  name: 'create_note',
  description:
    'Keep something as a note in the student\'s notes (Not merkezi): Markdown, [[Başlık]] links to their other notes, ' +
    'formulas in LaTeX, placed under a topic or a course. Use it when the student asks to keep an explanation or a summary.',
  input: z.object({
    title: z.string().min(1).max(200),
    markdown: z.string().min(1).max(100_000),
    kind: z.enum(['general', 'lecture', 'concept', 'feynman']).default('general').describe('concept: a concept note · feynman: a Feynman sheet · lecture: lecture notes.'),
    topic: handle('Topic (K…) it belongs to.').optional(),
    course: handle('Course (D…) it belongs to, when no topic fits.').optional(),
    tags: z.array(z.string().min(1).max(40)).max(10).optional(),
  }),
  annotations: { title: 'Not oluştur', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`📝 Not: ${args.title}`, `Not oluşturuldu: ${args.title}`, args.title),
  async run(scope, args) {
    const { handles, user, userId } = scope.ctx;
    const topicId = args.topic ? handles.idOf(args.topic, 'K') : null;
    const courseId = !topicId && args.course ? handles.idOf(args.course, 'D') : null;
    const { data, error } = await user
      .from('notes')
      .insert({
        user_id: userId,
        title: args.title.trim(),
        body: args.markdown,
        topic_id: topicId,
        course_id: courseId,
        kind: args.kind,
        tags: args.tags ?? [],
        origin: 'assistant',
        source_message_id: scope.answerId,
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23514') throw new HttpError('conflict', error.message, { cause: error });
      throw new HttpError('internal', 'Database error during create note.', { cause: error });
    }
    const noteHandle = handles.of('N', data.id);
    return { text: `Not oluşturuldu: [${noteHandle}] "${args.title}".`, summary: `Not oluşturuldu: [${noteHandle}] ${args.title}` };
  },
});

const postMessage = tool({
  name: 'post_message',
  description:
    'Show something on the student\'s open Tekrar tab, in this conversation\'s live canvas: an explanation, a summary, the ' +
    'next steps — Markdown, formulas in LaTeX, rows cited by handle ([K4], [T12]) become links there. Use it when the ' +
    'student is following along in Tekrar or asks for it there; it does not replace your reply here.',
  input: z.object({
    markdown: z.string().min(1).max(40_000),
    title: z.string().max(100).optional().describe('A short line for the message in Tekrar.'),
  }),
  annotations: { title: 'Tekrar\'a yaz', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: false,
  plan: (args) => basePlan(args.title?.trim() || 'Not', args.title?.trim() || 'Tekrar\'a yazdı', args.markdown.slice(0, 500)),
  run: (_scope, args) => Promise.resolve({ text: 'Tekrar\'daki canlı sohbete yazıldı.', summary: args.markdown }),
});

export const TOOLS: readonly ToolDef[] = [
  getState,
  search,
  readNote,
  readFile,
  readTelemetry,
  openHandoff,
  previewPlan,
  changeTasks,
  setExamScope,
  setTermWeek,
  updateMistakeBook,
  updateStandingRules,
  updateMemories,
  pressCardButton,
  createStudyMaterial,
  createQuiz,
  getQuizResult,
  submitQuizAnswers,
  quizToMistakeBook,
  createFlashcards,
  feynmanReview,
  publishResearchReport,
  saveDocument,
  createNote,
  postMessage,
  ...LIBRARY_TOOLS,
  ...SCHOOL_TOOLS,
  ...STUDY_TIME_TOOLS,
  ...MAS_TOOLS,
] as ToolDef[];

export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((def) => def.name === name);

/** A tool as tools/list shows it: its arguments as JSON Schema, from the same zod schema the call is checked with. */
export function listedTool(def: ToolDef) {
  const schema = z.toJSONSchema(def.input as z.ZodType, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: def.name,
    title: def.annotations.title,
    description: def.description,
    inputSchema: { type: 'object', ...schema },
    annotations: def.annotations,
  };
}
