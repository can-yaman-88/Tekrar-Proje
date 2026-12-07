// Everything the assistant reads about the student before it answers.
//
// The lists come from the check-in's own readers (CheckinRepository): the
// same tasks, topics, exams, open mistakes, loop states and coming days a "/"
// command sees. A change the assistant asks for runs through the check-in
// engine, and the engine has to know every row the model was shown — so both
// read the student the same way. What is the assistant's own sits beside
// them: what it remembers, the standing plan rules, what the question points
// at, and the files dropped into the chat.
import { type ContextRef, type QuizArtifact, QuizArtifactSchema } from '../_shared/contracts/assistant.contract.ts';
import { ExamFormatSchema, ExamPointTableEntrySchema } from '../_shared/contracts/daily-checkin.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { CandidateMistake, CandidateTask, CandidateTopic, CommandState } from '../daily-checkin/planner.ts';
import { type CheckinContext, CheckinRepository } from '../daily-checkin/repository.ts';

/** The private bucket the app uploads dropped files to. */
export const CHAT_FILE_BUCKET = 'assistant-files';
const MAX_MEMORIES = 200;
const MAX_DIRECTIVES = 20;
/** Notes listed in NOTES at most: the newest, archived ones left out. */
const MAX_NOTE_INDEX = 150;

const TASK_COLUMNS =
  'id, topic_id, title, type, status, due_date, target_count, completed_count, estimated_minutes, instructions, source, parent_task_id, origin_exam_id, is_priority, pinned, is_extra, score_passed';
const TOPIC_COLUMNS =
  'id, course_id, title, week_number, position, ease_factor, interval_days, repetitions, next_review_on, last_reviewed_at, is_general, chapter, not_covered, course:courses!topics_course_fk(name)';

export interface MemoryRow {
  id: string;
  kind: string;
  body: string;
}

export interface DirectiveRow {
  id: string;
  label: string;
}

export interface ChatFile {
  id: string;
  filename: string;
  mimeType: string;
  storagePath: string;
  sizeBytes: number;
  /** The question that carried it. */
  messageId: string | null;
  /** The student marked the PDF "el yazısı yok": its text layer is read, it is never scanned. */
  noHandwriting: boolean;
}

export interface AttachmentRow {
  id: string;
  title: string;
  kind: 'file' | 'link';
  /** Null for a course-wide or a general file of the library. */
  topicId: string | null;
  courseId: string | null;
  taskId: string | null;
  mimeType: string | null;
  url: string | null;
  category: string;
}

/** A past exam question the student picked on Sınav analizi (Q). */
export interface PastQuestionRow {
  id: string;
  attachmentId: string;
  /** "2023 Vize 1", else the file's name. */
  paper: string;
  number: string;
  body: string;
  points: number | null;
  kind: string;
  topicId: string | null;
  courseId: string | null;
}

/** A flashcard the question points at (C): "bunu aklımda tutamıyorum". */
export interface PointedCardRow {
  id: string;
  topicId: string | null;
  kind: string;
  front: string;
  back: string;
  extra: string | null;
  clozeIndex: number | null;
  reps: number;
  lapses: number;
}

/** A note the question points at (N): an assistant answer the student kept, or their own. */
export interface PointedNoteRow {
  id: string;
  title: string;
  /** Markdown, whole: a note is read, never scanned. */
  body: string;
  origin: 'own' | 'assistant' | 'quiz';
  topicId: string | null;
  courseId: string | null;
  taskId: string | null;
  updatedAt: string;
}

/** One line of the notes index (NOTES): what a note is and where — never its text, which noteReads fetches. */
export interface NoteIndexRow {
  id: string;
  title: string;
  kind: string;
  topicId: string | null;
  courseId: string | null;
  tags: string[];
  updatedAt: string;
}

/** A canvas quiz the question points at (Z), with the notes the student wrote on its questions while solving it. */
export interface PointedQuizRow {
  /** The answer whose canvas holds the quiz: the id the ref names. */
  messageId: string;
  quiz: QuizArtifact;
  notes: { questionId: string; body: string }[];
}

/** A row the question points at with @ or #, checked to be the student's own. */
export interface PointedRow {
  ref: ContextRef;
  label: string;
  /** "kapandı" for a closed mistake, the topic of an attachment… */
  detail: string | null;
}

export interface StudentSnapshot {
  today: IsoDate;
  /** Tasks near today, topics, courses, exams and open mistakes, as the check-in reads them. */
  context: CheckinContext;
  /** Loop state of every topic, the coming days' room, teaching days, term weeks and exam scopes. */
  state: CommandState;
  courseCodes: ReadonlyMap<string, string | null>;
  /** Course-level instructor rubric Markdown (3.8), keyed by courseId (only courses with non-empty rubric). */
  courseRubrics?: ReadonlyMap<string, { markdown: string; updatedAt: string | null }>;
  memories: MemoryRow[];
  directives: DirectiveRow[];
  /** Mistakes the question points at that are no longer open. */
  closedMistakes: CandidateMistake[];
  attachments: AttachmentRow[];
  /** Past exam questions and cards the question points at. */
  pastQuestions: PastQuestionRow[];
  pointedCards: PointedCardRow[];
  /** Notes (N) and canvas quizzes with their notes (Z) the question points at. */
  notes: PointedNoteRow[];
  /**
   * The student's notes, newest first, without their text (Not merkezi): the
   * NOTES index the prompt lists while the state is sent; noteReads reads one.
   */
  noteIndex: NoteIndexRow[];
  quizzes: PointedQuizRow[];
  pointed: PointedRow[];
  /** Files this question carries, and files earlier questions of the branch carried. */
  files: ChatFile[];
  earlierFiles: ChatFile[];
}

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

type TaskRow = {
  id: string;
  topic_id: string;
  title: string;
  type: CandidateTask['type'];
  status: CandidateTask['status'];
  due_date: string;
  target_count: number | null;
  completed_count: number;
  estimated_minutes: number | null;
  instructions: string | null;
  source: CandidateTask['source'];
  parent_task_id: string | null;
  origin_exam_id: string | null;
  is_priority: boolean;
  pinned?: boolean;
  is_extra?: boolean;
  score_passed?: boolean | null;
};

export const toCandidateTask = (t: TaskRow): CandidateTask => ({
  id: t.id,
  topicId: t.topic_id,
  title: t.title,
  type: t.type,
  status: t.status,
  dueDate: t.due_date,
  targetCount: t.target_count,
  completedCount: t.completed_count,
  estimatedMinutes: t.estimated_minutes,
  instructions: t.instructions,
  source: t.source,
  parentTaskId: t.parent_task_id,
  originExamId: t.origin_exam_id,
  isPriority: t.is_priority,
  pinned: t.pinned ?? false,
  isExtra: t.is_extra ?? false,
  scorePassed: t.score_passed ?? null,
});

export class SnapshotRepository {
  readonly checkin: CheckinRepository;

  constructor(
    private readonly service: TypedClient,
    /** The caller's JWT: every read here is the student's own, under RLS. */
    private readonly user: TypedClient,
    private readonly userId: string,
  ) {
    this.checkin = new CheckinRepository(service, user, userId);
  }

  /**
   * The student as the model will see them. `question` decides which tasks
   * are listed when there are more than the prompt holds; `refs` are rows
   * the question points at, listed whatever else is cut.
   */
  async load(input: {
    today: IsoDate;
    question: string;
    refs: readonly ContextRef[];
    files: readonly ChatFile[];
    earlierFiles: readonly ChatFile[];
  }): Promise<StudentSnapshot> {
    const { today } = input;
    const context = await this.checkin.loadContext(today, input.question);
    const [state, codes, memories, directives, noteIndex] = await Promise.all([
      this.checkin.loadCommandState(
        today,
        context.topics,
        context.exams.map((exam) => exam.id),
      ),
      this.loadCourseMeta(),
      this.user
        .from('assistant_memories')
        .select('id, kind, body')
        .order('created_at', { ascending: true })
        .limit(MAX_MEMORIES),
      this.user
        .from('plan_standing_directives')
        .select('id, label')
        .order('created_at', { ascending: true })
        .limit(MAX_DIRECTIVES),
      this.loadNoteIndex(),
    ]);
    if (memories.error) throw dbError('load memories', memories.error);
    if (directives.error) throw dbError('load standing directives', directives.error);

    const snapshot: StudentSnapshot = {
      today,
      context,
      state,
      courseCodes: codes.courseCodes,
      courseRubrics: codes.courseRubrics,
      memories: memories.data,
      directives: directives.data,
      closedMistakes: [],
      attachments: [],
      pastQuestions: [],
      pointedCards: [],
      notes: [],
      noteIndex,
      quizzes: [],
      pointed: [],
      files: [...input.files],
      earlierFiles: [...input.earlierFiles],
    };
    await this.addPointed(snapshot, input.refs);
    return snapshot;
  }

  private async loadCourseMeta(): Promise<{
    courseCodes: Map<string, string | null>;
    courseRubrics: Map<string, { markdown: string; updatedAt: string | null }>;
  }> {
    const full = await this.user
      .from('courses')
      .select('id, code, rubric_md, rubric_updated_at')
      .is('archived_at', null);
    if (!full.error) {
      const courseCodes = new Map<string, string | null>();
      const courseRubrics = new Map<string, { markdown: string; updatedAt: string | null }>();
      for (const row of full.data) {
        courseCodes.set(row.id, row.code);
        if (row.rubric_md && row.rubric_md.trim()) {
          courseRubrics.set(row.id, { markdown: row.rubric_md, updatedAt: row.rubric_updated_at });
        }
      }
      return { courseCodes, courseRubrics };
    }
    if (full.error.code === '42703') {
      const plain = await this.user.from('courses').select('id, code').is('archived_at', null);
      if (plain.error) throw dbError('load course codes', plain.error);
      return {
        courseCodes: new Map(plain.data.map((row) => [row.id, row.code])),
        courseRubrics: new Map(),
      };
    }
    throw dbError('load course codes', full.error);
  }

  /**
   * NOTES: the student's notes without their text, newest first. A MAS
   * project's notes are the project's and stay out, as its files do (the
   * glass wall). A database without note projects (db push pending) lists
   * every note; one without Not merkezi's columns lists them without kind and
   * tags; one without notes at all lists none.
   */
  private async loadNoteIndex(): Promise<NoteIndexRow[]> {
    const read = (studyOnly: boolean) => {
      const query = this.user.from('notes').select('id, title, kind, topic_id, course_id, tags, updated_at').is('archived_at', null);
      return (studyOnly ? query.is('mas_project_id', null) : query).order('updated_at', { ascending: false }).limit(MAX_NOTE_INDEX);
    };
    let full = await read(true);
    if (full.error?.code === '42703') full = await read(false);
    if (!full.error) {
      return full.data.map((row) => ({
        id: row.id,
        title: row.title,
        kind: row.kind,
        topicId: row.topic_id,
        courseId: row.course_id,
        tags: row.tags ?? [],
        updatedAt: row.updated_at,
      }));
    }
    const plain = await this.user
      .from('notes')
      .select('id, title, topic_id, course_id, updated_at')
      .order('updated_at', { ascending: false })
      .limit(MAX_NOTE_INDEX);
    if (plain.error) {
      console.warn(JSON.stringify({ event: 'note_index_read_failed', message: plain.error.message }));
      return [];
    }
    return plain.data.map((row) => ({
      id: row.id,
      title: row.title,
      kind: 'general',
      topicId: row.topic_id,
      courseId: row.course_id,
      tags: [],
      updatedAt: row.updated_at,
    }));
  }

  /** Rows the snapshot does not list yet are read and added, so the model can name them. */
  private async addPointed(snapshot: StudentSnapshot, refs: readonly ContextRef[]): Promise<void> {
    const { context } = snapshot;
    const want = (kind: ContextRef['kind']) => [...new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id))];

    const missingTasks = want('task').filter((id) => !context.tasks.some((task) => task.id === id));
    const missingTopics = want('topic').filter((id) => !context.topics.some((topic) => topic.id === id));
    const missingExams = want('exam').filter((id) => !context.exams.some((exam) => exam.id === id));
    const mistakeIds = want('mistake');
    const attachmentIds = want('attachment');
    const questionIds = want('question');
    const cardIds = want('card');
    const noteIds = want('note');
    const quizIds = want('quiz');
    const fileIds = want('file').filter(
      (id) => !snapshot.files.some((file) => file.id === id) && !snapshot.earlierFiles.some((file) => file.id === id),
    );

    await this.addTasks(snapshot, missingTasks);
    // A pointed task's topic is listed too: "bunu cumaya al" needs the task, "buna kaynak bul" its topic.
    const taskTopics = context.tasks
      .filter((task) => want('task').includes(task.id))
      .map((task) => task.topicId)
      .filter((id) => !context.topics.some((topic) => topic.id === id));
    await this.addTopics(snapshot, [...new Set([...missingTopics, ...taskTopics])]);

    const none = ['00000000-0000-0000-0000-000000000000'];
    const [exams, mistakes, attachments, files, questions, cards, notes, quizzes, quizNotes] = await Promise.all([
      this.user
        .from('exams')
        .select('id, course_id, title, exam_date, kind, start_time, weight_percent, duration_minutes, location, format, point_table')
        .in('id', missingExams.length > 0 ? missingExams : none),
      this.user
        .from('topic_mistakes')
        .select('id, topic_id, body, resolved_at')
        .in('id', mistakeIds.length > 0 ? mistakeIds : none),
      this.user
        .from('attachments')
        .select('id, title, kind, topic_id, course_id, task_id, mime_type, url, category')
        .in('id', attachmentIds.length > 0 ? attachmentIds : none),
      this.user
        .from('assistant_files')
        .select('id, original_filename, mime_type, storage_path, size_bytes, message_id, no_handwriting')
        .in('id', fileIds.length > 0 ? fileIds : none),
      this.user
        .from('past_exam_questions')
        .select(
          'id, attachment_id, position, number, body, points, kind, topic_id, paper:past_exam_papers!past_exam_questions_paper_fk(label, attachment:attachments!past_exam_papers_attachment_fk(title, course_id))',
        )
        .in('id', questionIds.length > 0 ? questionIds : none),
      this.user
        .from('cards')
        .select('id, topic_id, kind, front, back, extra, cloze_index, reps, lapses')
        .in('id', cardIds.length > 0 ? cardIds : none),
      this.user
        .from('notes')
        .select('id, title, body, origin, topic_id, course_id, task_id, updated_at')
        .in('id', noteIds.length > 0 ? noteIds : none),
      this.user
        .from('assistant_messages')
        .select('id, canvas_artifact')
        .in('id', quizIds.length > 0 ? quizIds : none),
      this.user
        .from('quiz_notes')
        .select('message_id, quiz_id, question_id, body')
        .in('message_id', quizIds.length > 0 ? quizIds : none),
    ]);
    if (exams.error) throw dbError('load pointed exams', exams.error);
    if (mistakes.error) throw dbError('load pointed mistakes', mistakes.error);
    if (attachments.error) throw dbError('load pointed attachments', attachments.error);
    if (files.error) throw dbError('load pointed files', files.error);
    if (questions.error) throw dbError('load pointed questions', questions.error);
    if (cards.error) throw dbError('load pointed cards', cards.error);
    // A server without the notes tables yet (db push pending) reads as no notes, not as a failed answer.
    if (notes.error) console.warn(JSON.stringify({ event: 'pointed_notes_read_failed', message: notes.error.message }));
    if (quizzes.error) throw dbError('load pointed quizzes', quizzes.error);
    if (quizNotes.error) console.warn(JSON.stringify({ event: 'quiz_notes_read_failed', message: quizNotes.error.message }));

    const noteOrder = new Map(noteIds.map((id, index) => [id, index]));
    snapshot.notes.push(
      ...[...(notes.data ?? [])]
        .sort((a, b) => (noteOrder.get(a.id) ?? 0) - (noteOrder.get(b.id) ?? 0))
        .map((row) => ({
          id: row.id,
          title: row.title,
          body: row.body,
          origin: row.origin === 'assistant' || row.origin === 'quiz' ? (row.origin as 'assistant' | 'quiz') : ('own' as const),
          topicId: row.topic_id,
          courseId: row.course_id,
          taskId: row.task_id,
          updatedAt: row.updated_at,
        })),
    );
    for (const row of quizzes.data) {
      const parsed = QuizArtifactSchema.safeParse(row.canvas_artifact);
      if (!parsed.success) continue;
      const quiz = parsed.data;
      const order = new Map(quiz.questions.map((question, index) => [question.id, index]));
      snapshot.quizzes.push({
        messageId: row.id,
        quiz,
        notes: (quizNotes.data ?? [])
          .filter((note) => note.message_id === row.id && note.quiz_id === quiz.id && order.has(note.question_id))
          .sort((a, b) => (order.get(a.question_id) ?? 0) - (order.get(b.question_id) ?? 0))
          .map((note) => ({ questionId: note.question_id, body: note.body })),
      });
    }

    // In the order the student picked them.
    const questionOrder = new Map(questionIds.map((id, index) => [id, index]));
    snapshot.pastQuestions.push(
      ...[...questions.data]
        .sort((a, b) => (questionOrder.get(a.id) ?? 0) - (questionOrder.get(b.id) ?? 0))
        .map((row) => ({
          id: row.id,
          attachmentId: row.attachment_id,
          paper: row.paper?.label ?? row.paper?.attachment?.title ?? 'Sınav',
          number: row.number,
          body: row.body,
          points: row.points === null ? null : Number(row.points),
          kind: row.kind,
          topicId: row.topic_id,
          courseId: row.paper?.attachment?.course_id ?? null,
        })),
    );
    snapshot.pointedCards.push(
      ...cards.data.map((row) => ({
        id: row.id,
        topicId: row.topic_id,
        kind: row.kind,
        front: row.front,
        back: row.back,
        extra: row.extra,
        clozeIndex: row.cloze_index,
        reps: row.reps,
        lapses: row.lapses,
      })),
    );

    for (const exam of exams.data) {
      const parsedFormat = exam.format ? ExamFormatSchema.safeParse(exam.format) : null;
      const parsedTable = Array.isArray(exam.point_table)
        ? exam.point_table
            .map((entry) => ExamPointTableEntrySchema.safeParse(entry))
            .filter((res) => res.success)
            .map((res) => res.data)
        : null;
      context.exams.push({
        id: exam.id,
        courseId: exam.course_id,
        title: exam.title,
        examDate: exam.exam_date,
        kind: exam.kind,
        startTime: exam.start_time,
        weightPercent: exam.weight_percent === null ? null : Number(exam.weight_percent),
        durationMinutes: exam.duration_minutes,
        location: exam.location,
        format: parsedFormat?.success ? parsedFormat.data : null,
        pointTable: parsedTable && parsedTable.length > 0 ? parsedTable : null,
      });
    }
    for (const mistake of mistakes.data) {
      if (mistake.resolved_at === null) {
        if (!context.openMistakes.some((open) => open.id === mistake.id)) {
          context.openMistakes.push({ id: mistake.id, topicId: mistake.topic_id, body: mistake.body });
        }
      } else {
        snapshot.closedMistakes.push({ id: mistake.id, topicId: mistake.topic_id, body: mistake.body });
      }
    }
    snapshot.attachments.push(
      ...attachments.data.map((row) => ({
        id: row.id,
        title: row.title,
        kind: row.kind,
        topicId: row.topic_id,
        courseId: row.course_id,
        taskId: row.task_id,
        mimeType: row.mime_type,
        url: row.url,
        category: row.category,
      })),
    );
    snapshot.earlierFiles.push(
      ...files.data.map((row) => ({
        id: row.id,
        filename: row.original_filename,
        mimeType: row.mime_type,
        storagePath: row.storage_path,
        sizeBytes: row.size_bytes,
        messageId: row.message_id,
        noHandwriting: row.no_handwriting,
      })),
    );
    // An attachment's, a question's and a card's topic are named with it.
    await this.addTopics(
      snapshot,
      [
        ...new Set(
          [
            ...snapshot.attachments,
            ...snapshot.pastQuestions,
            ...snapshot.pointedCards,
            ...snapshot.notes,
            ...snapshot.quizzes.flatMap((row) => row.quiz.questions),
          ].flatMap((row) => (row.topicId ? [row.topicId] : [])),
        ),
      ].filter((id) => !context.topics.some((topic) => topic.id === id)),
    );

    const topicTitle = new Map(context.topics.map((topic) => [topic.id, `${topic.courseName} › ${topic.title}`]));
    for (const ref of refs) {
      const row = this.describePointed(snapshot, ref, topicTitle);
      if (row && !snapshot.pointed.some((seen) => seen.ref.kind === ref.kind && seen.ref.id === ref.id)) {
        snapshot.pointed.push(row);
      }
    }
  }

  private describePointed(
    snapshot: StudentSnapshot,
    ref: ContextRef,
    topicTitle: ReadonlyMap<string, string>,
  ): PointedRow | null {
    const { context } = snapshot;
    switch (ref.kind) {
      case 'course': {
        const course = context.courses.find((row) => row.id === ref.id);
        return course ? { ref, label: course.name, detail: snapshot.courseCodes.get(course.id) ?? null } : null;
      }
      case 'topic': {
        const topic = context.topics.find((row) => row.id === ref.id);
        return topic ? { ref, label: topic.title, detail: topic.courseName } : null;
      }
      case 'exam': {
        const exam = context.exams.find((row) => row.id === ref.id);
        return exam ? { ref, label: exam.title, detail: exam.examDate } : null;
      }
      case 'task': {
        const task = context.tasks.find((row) => row.id === ref.id);
        return task ? { ref, label: task.title, detail: topicTitle.get(task.topicId) ?? null } : null;
      }
      case 'mistake': {
        const open = context.openMistakes.find((row) => row.id === ref.id);
        if (open) return { ref, label: open.body, detail: topicTitle.get(open.topicId) ?? null };
        const closed = snapshot.closedMistakes.find((row) => row.id === ref.id);
        return closed ? { ref, label: closed.body, detail: 'kapandı' } : null;
      }
      case 'attachment': {
        const attachment = snapshot.attachments.find((row) => row.id === ref.id);
        if (!attachment) return null;
        const course = context.courses.find((row) => row.id === attachment.courseId)?.name ?? null;
        const place = attachment.topicId ? (topicTitle.get(attachment.topicId) ?? null) : course ? `${course} (dersin genel dosyası)` : 'genel dosya';
        return { ref, label: attachment.title, detail: place };
      }
      case 'file': {
        const file = [...snapshot.files, ...snapshot.earlierFiles].find((row) => row.id === ref.id);
        return file ? { ref, label: file.filename, detail: null } : null;
      }
      case 'question': {
        const question = snapshot.pastQuestions.find((row) => row.id === ref.id);
        if (!question) return null;
        const course = context.courses.find((row) => row.id === question.courseId)?.name ?? null;
        return {
          ref,
          label: `${question.paper} · Soru ${question.number}`,
          detail: question.topicId ? (topicTitle.get(question.topicId) ?? course) : course,
        };
      }
      case 'card': {
        const card = snapshot.pointedCards.find((row) => row.id === ref.id);
        if (!card) return null;
        return {
          ref,
          label: card.front.length > 120 ? `${card.front.slice(0, 119)}…` : card.front,
          detail: card.topicId ? (topicTitle.get(card.topicId) ?? null) : null,
        };
      }
      case 'note': {
        const note = snapshot.notes.find((row) => row.id === ref.id);
        if (!note) return null;
        const course = context.courses.find((row) => row.id === note.courseId)?.name ?? null;
        const place = note.topicId ? (topicTitle.get(note.topicId) ?? course) : course ? `${course} (dersin geneli)` : 'genel';
        const from = note.origin === 'assistant' ? 'asistanın cevabından kaydedildi' : note.origin === 'quiz' ? 'bir sınavın notları' : 'öğrencinin kendi notu';
        return { ref, label: note.title, detail: `${from} · ${place}` };
      }
      case 'quiz': {
        const row = snapshot.quizzes.find((quiz) => quiz.messageId === ref.id);
        if (!row) return null;
        const { result } = row.quiz;
        return {
          ref,
          label: row.quiz.title,
          detail: `${row.quiz.questions.length} soru · ${row.notes.length} not · ${result ? `bitti: ${result.correct}/${result.total} doğru` : 'henüz bitirilmedi'}`,
        };
      }
    }
  }

  /** Tasks by id, added to the list with their cards' other halves. */
  async addTasks(snapshot: StudentSnapshot, ids: readonly string[]): Promise<CandidateTask[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.user.from('tasks').select(TASK_COLUMNS).in('id', [...ids]);
    if (error) throw dbError('load tasks by id', error);
    const added: CandidateTask[] = [];
    for (const row of data) {
      if (snapshot.context.tasks.some((task) => task.id === row.id)) continue;
      const task = toCandidateTask(row);
      snapshot.context.tasks.push(task);
      added.push(task);
    }
    await this.addTopics(
      snapshot,
      [...new Set(added.map((task) => task.topicId))].filter(
        (id) => !snapshot.context.topics.some((topic) => topic.id === id),
      ),
    );
    return added;
  }

  /** Topics by id — out of the study cycle too, when the student names one. */
  async addTopics(snapshot: StudentSnapshot, ids: readonly string[]): Promise<CandidateTopic[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.user.from('topics').select(TOPIC_COLUMNS).in('id', [...ids]);
    if (error) throw dbError('load topics by id', error);
    const added: CandidateTopic[] = [];
    for (const row of data) {
      if (snapshot.context.topics.some((topic) => topic.id === row.id)) continue;
      const topic: CandidateTopic = {
        id: row.id,
        courseId: row.course_id,
        title: row.title,
        courseName: row.course.name,
        weekNumber: row.week_number,
        position: row.position,
        srs: { easeFactor: Number(row.ease_factor), intervalDays: row.interval_days, repetitions: row.repetitions },
        nextReviewOn: row.next_review_on,
        lastReviewedOn: row.last_reviewed_at?.slice(0, 10) ?? null,
        loopSteps: [],
        isGeneral: row.is_general,
        chapter: row.chapter,
        notCovered: row.not_covered,
      };
      snapshot.context.topics.push(topic);
      added.push(topic);
    }
    return added;
  }

  /** The bytes of a dropped file; null when storage no longer has it. */
  async download(file: ChatFile): Promise<Uint8Array | null> {
    const { data, error } = await this.service.storage.from(CHAT_FILE_BUCKET).download(file.storagePath);
    if (error || !data) {
      console.error(JSON.stringify({ event: 'chat_file_download_failed', id: file.id, userId: this.userId }));
      return null;
    }
    return new Uint8Array(await data.arrayBuffer());
  }
}
