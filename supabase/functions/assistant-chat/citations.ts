// [K4], [T12], [H3], [W1] in an answer, as badges.
//
// Every handle the reply cites is looked up once, when the answer is written:
// the badge keeps the row's id, its name and where a tap lands, so an old
// answer still links to the right row however the thread's handles grow. A
// web source keeps its address. A bracket that names nothing this answer
// knows is left as text.
import {
  type AssistantCitation,
  HANDLE_PREFIX_KIND,
} from '../_shared/contracts/assistant.contract.ts';
import { clozePlain } from '../_shared/domain/cloze.ts';
import { dayName } from '../daily-checkin/format.ts';
import type { ThreadHandles } from './handles.ts';
import type { StudentSnapshot } from './snapshot.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { WebSourceBook } from './tools/web.ts';

const CITED = /\[([TKDSHFEPMQCNZ](?:[0-9a-f]{8}|[1-9][0-9]{0,4}))\]/g;
const CITED_WEB = /\[(W[1-9][0-9]{0,2})\]/g;

/** The web sources a reply cites, each once, in order. */
export function citedSources(reply: string): string[] {
  return [...new Set([...reply.matchAll(CITED_WEB)].map((match) => match[1]!))];
}
const MAX_CITATIONS = 80;

/** The handles a reply cites, each once, in the order they first appear. */
export function citedHandles(reply: string): string[] {
  return [...new Set([...reply.matchAll(CITED)].map((match) => match[1]!))];
}

/** A card's question on one line, short enough for a badge. */
const oneLine = (text: string): string => {
  const flat = clozePlain(text).replace(/\s+/g, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 119)}…` : flat;
};

interface Row {
  label: string;
  topicId: string | null;
  detail: string | null;
}

/** Rows the snapshot does not hold — a task found by a telemetry view, say — read by id. */
async function readMissing(
  user: TypedClient,
  wanted: {
    tasks: string[];
    topics: string[];
    mistakes: string[];
    attachments: string[];
    questions: string[];
    cards: string[];
    notes: string[];
    quizzes: string[];
  },
): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>();
  const none = ['00000000-0000-0000-0000-000000000000'];
  const [tasks, topics, mistakes, attachments, questions, cards, notes, quizzes] = await Promise.all([
    user.from('tasks').select('id, title, topic_id, due_date').in('id', wanted.tasks.length ? wanted.tasks : none),
    user
      .from('topics')
      .select('id, title, week_number, course:courses!topics_course_fk(name)')
      .in('id', wanted.topics.length ? wanted.topics : none),
    user.from('topic_mistakes').select('id, body, topic_id').in('id', wanted.mistakes.length ? wanted.mistakes : none),
    user.from('attachments').select('id, title, topic_id').in('id', wanted.attachments.length ? wanted.attachments : none),
    user
      .from('past_exam_questions')
      .select('id, number, topic_id, paper:past_exam_papers!past_exam_questions_paper_fk(label, attachment:attachments!past_exam_papers_attachment_fk(title))')
      .in('id', wanted.questions.length ? wanted.questions : none),
    user.from('cards').select('id, front, topic_id').in('id', wanted.cards.length ? wanted.cards : none),
    user.from('notes').select('id, title, topic_id').in('id', wanted.notes.length ? wanted.notes : none),
    user.from('assistant_messages').select('id, canvas_artifact').in('id', wanted.quizzes.length ? wanted.quizzes : none),
  ]);
  for (const row of tasks.data ?? []) rows.set(row.id, { label: row.title, topicId: row.topic_id, detail: dayName(row.due_date) });
  for (const row of topics.data ?? []) {
    rows.set(row.id, {
      label: row.title,
      topicId: row.id,
      detail: `${row.course.name}${row.week_number === null ? '' : ` · ${row.week_number}. hafta`}`,
    });
  }
  for (const row of mistakes.data ?? []) rows.set(row.id, { label: row.body, topicId: row.topic_id, detail: 'hata defteri' });
  for (const row of attachments.data ?? []) rows.set(row.id, { label: row.title, topicId: row.topic_id, detail: 'ek' });
  for (const row of questions.data ?? []) {
    rows.set(row.id, {
      label: `${row.paper?.label ?? row.paper?.attachment?.title ?? 'Sınav'} · Soru ${row.number}`,
      topicId: row.topic_id,
      detail: 'çıkmış soru',
    });
  }
  for (const row of cards.data ?? []) rows.set(row.id, { label: oneLine(row.front), topicId: row.topic_id, detail: 'kart' });
  for (const row of notes.data ?? []) rows.set(row.id, { label: row.title, topicId: row.topic_id, detail: 'not' });
  for (const row of quizzes.data ?? []) {
    const canvas = row.canvas_artifact as { kind?: unknown; title?: unknown } | null;
    if (canvas?.kind === 'quiz' && typeof canvas.title === 'string') rows.set(row.id, { label: canvas.title, topicId: null, detail: 'sınav notları' });
  }
  return rows;
}

export async function buildCitations(
  user: TypedClient,
  handles: ThreadHandles,
  snapshot: StudentSnapshot,
  reply: string,
  web: WebSourceBook | null = null,
): Promise<AssistantCitation[]> {
  const { context } = snapshot;
  const topicById = new Map(context.topics.map((topic) => [topic.id, topic]));
  const known = new Map<string, Row>();
  for (const course of context.courses) {
    known.set(course.id, { label: course.name, topicId: null, detail: snapshot.courseCodes.get(course.id) ?? null });
  }
  for (const topic of context.topics) {
    known.set(topic.id, {
      label: topic.title,
      topicId: topic.id,
      detail: `${topic.courseName}${topic.weekNumber === null ? '' : ` · ${topic.weekNumber}. hafta`}`,
    });
  }
  for (const task of context.tasks) {
    const topic = topicById.get(task.topicId);
    known.set(task.id, {
      label: task.title,
      topicId: task.topicId,
      detail: `${topic ? `${topic.courseName} › ${topic.title} · ` : ''}${dayName(task.dueDate)}`,
    });
  }
  for (const exam of context.exams) {
    const course = context.courses.find((row) => row.id === exam.courseId);
    known.set(exam.id, { label: exam.title, topicId: null, detail: `${course?.name ?? ''} · ${dayName(exam.examDate)}` });
  }
  for (const mistake of [...context.openMistakes, ...snapshot.closedMistakes]) {
    known.set(mistake.id, { label: mistake.body, topicId: mistake.topicId, detail: topicById.get(mistake.topicId)?.title ?? 'hata defteri' });
  }
  for (const file of [...snapshot.files, ...snapshot.earlierFiles]) {
    known.set(file.id, { label: file.filename, topicId: null, detail: 'sohbete eklenen dosya' });
  }
  for (const attachment of snapshot.attachments) {
    known.set(attachment.id, {
      label: attachment.title,
      topicId: attachment.topicId,
      detail: (attachment.topicId ? topicById.get(attachment.topicId)?.title : null) ?? 'ek',
    });
  }
  for (const question of snapshot.pastQuestions) {
    known.set(question.id, {
      label: `${question.paper} · Soru ${question.number}`,
      topicId: question.topicId,
      detail: (question.topicId ? topicById.get(question.topicId)?.title : null) ?? 'çıkmış soru',
    });
  }
  for (const card of snapshot.pointedCards) {
    known.set(card.id, { label: oneLine(card.front), topicId: card.topicId, detail: (card.topicId ? topicById.get(card.topicId)?.title : null) ?? 'kart' });
  }
  for (const note of snapshot.notes) {
    known.set(note.id, { label: note.title, topicId: note.topicId, detail: (note.topicId ? topicById.get(note.topicId)?.title : null) ?? 'not' });
  }
  for (const row of snapshot.quizzes) {
    known.set(row.messageId, { label: row.quiz.title, topicId: row.quiz.questions[0]?.topicId ?? null, detail: `sınav notları · ${row.notes.length} not` });
  }
  for (const rule of snapshot.directives) known.set(rule.id, { label: rule.label, topicId: null, detail: 'kalıcı plan kuralı' });
  // MAS, read-only: a side project's task the answer pointed at.
  for (const task of snapshot.context.sideTasks) {
    known.set(task.id, {
      label: task.title,
      topicId: null,
      detail: `MAS · ${task.projectTitle ?? 'günlük iş'} · ${task.estimatedMinutes} dk${task.scheduledDate ? ` · ${task.scheduledDate}` : ''}`,
    });
  }
  for (const note of snapshot.memories) known.set(note.id, { label: note.body, topicId: null, detail: 'hafıza notu' });

  const cited = citedHandles(reply)
    .slice(0, MAX_CITATIONS)
    .flatMap((handle) => {
      const found = handles.kindOf(handle);
      return found ? [{ handle, ...found }] : [];
    });
  const missing = cited.filter((entry) => !known.has(entry.id));
  if (missing.length > 0) {
    const of = (prefix: string) => missing.filter((entry) => entry.prefix === prefix).map((entry) => entry.id);
    const read = await readMissing(user, {
      tasks: of('T'),
      topics: of('K'),
      mistakes: of('H'),
      attachments: of('E'),
      questions: of('Q'),
      cards: of('C'),
      notes: of('N'),
      quizzes: of('Z'),
    });
    for (const [id, row] of read) known.set(id, row);
  }

  const rows: AssistantCitation[] = cited.flatMap((entry) => {
    const row = known.get(entry.id);
    if (!row) return [];
    return [
      {
        ref: entry.handle,
        kind: HANDLE_PREFIX_KIND[entry.prefix],
        label: row.label.slice(0, 200),
        targetId: entry.id,
        topicId: row.topicId,
        url: null,
        detail: row.detail?.slice(0, 300) ?? null,
      },
    ];
  });
  const sources = web
    ? citedSources(reply).flatMap((ref) => {
        const source = web.get(ref);
        return source
          ? [{ ref, kind: 'web' as const, label: source.title.slice(0, 200), targetId: null, topicId: null, url: source.url, detail: source.site }]
          : [];
      })
    : [];
  return [...rows, ...sources].slice(0, MAX_CITATIONS);
}
