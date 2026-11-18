import type { ContextRefKind } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';

/** Everything a question can point at with @ and #, read once and filtered as the student types. */
export interface Mentionables {
  courses: { id: string; name: string; code: string | null }[];
  topics: { id: string; title: string; week: number | null; position: number; courseId: string }[];
  exams: { id: string; title: string; date: IsoDate; courseId: string }[];
  tasks: { id: string; title: string; dueDate: IsoDate; topicId: string; status: string; type: string }[];
  /** topicId null: a course-wide file (courseId) or a general one. */
  attachments: {
    id: string;
    title: string;
    kind: 'file' | 'link';
    topicId: string | null;
    courseId: string | null;
    taskId: string | null;
    mimeType: string | null;
  }[];
  mistakes: { id: string; body: string; topicId: string; resolved: boolean }[];
  /** Notes of the library: answers kept, the student's own (empty before the notes tables exist). */
  notes: { id: string; title: string; topicId: string | null; courseId: string | null; fromAssistant: boolean }[];
}

/** One row of the @ / # menu. */
export interface MentionOption {
  kind: ContextRefKind;
  id: string;
  /** What the chip and the question say: "Carnot Çevrimi". */
  label: string;
  /** Where it sits: "Termodinamik · 3. hafta". */
  detail: string;
  /** The group heading in the menu. */
  group: string;
  /**
   * The short tag the question's text uses for it ("T1"), given when it is
   * picked; the chip shows it beside the label.
   */
  tag?: string;
}

const fold = (text: string): string =>
  text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i');

const MAX_PER_GROUP = 6;

/**
 * @: courses, topics (syllabus order), exams, tasks and notes. #:
 * attachments, notes and mistake-book entries. Matches every word typed, accents and
 * dotless i folded, so "carnot cev" finds "Carnot Çevrimi".
 */
export function mentionOptions(source: Mentionables, trigger: '@' | '#', query: string, perGroup = MAX_PER_GROUP): MentionOption[] {
  const courseName = new Map(source.courses.map((course) => [course.id, course.name]));
  const topicById = new Map(source.topics.map((topic) => [topic.id, topic]));
  const words = fold(query).split(/\s+/).filter(Boolean);
  const matches = (text: string) => {
    const folded = fold(text);
    return words.every((word) => folded.includes(word));
  };
  const take = <T,>(rows: T[], text: (row: T) => string) => rows.filter((row) => matches(text(row))).slice(0, perGroup);
  const topicLine = (topicId: string) => {
    const topic = topicById.get(topicId);
    return topic ? `${courseName.get(topic.courseId) ?? ''} › ${topic.title}` : '';
  };
  const placeLine = (row: { topicId: string | null; courseId: string | null }) =>
    row.topicId ? topicLine(row.topicId) : row.courseId ? `${courseName.get(row.courseId) ?? ''} › dersin geneli` : 'genel';

  if (trigger === '@') {
    const topics = [...source.topics].sort(
      (a, b) =>
        (courseName.get(a.courseId) ?? '').localeCompare(courseName.get(b.courseId) ?? '', 'tr') ||
        (a.week ?? 99) - (b.week ?? 99) ||
        a.position - b.position,
    );
    return [
      ...take(source.courses, (row) => `${row.name} ${row.code ?? ''}`).map((row) => ({
        kind: 'course' as const,
        id: row.id,
        label: row.name,
        detail: row.code ?? 'ders',
        group: 'Dersler',
      })),
      ...take(topics, (row) => `${row.title} ${courseName.get(row.courseId) ?? ''}`).map((row) => ({
        kind: 'topic' as const,
        id: row.id,
        label: row.title,
        detail: `${courseName.get(row.courseId) ?? ''}${row.week === null ? '' : ` · ${row.week}. hafta`}`,
        group: 'Konular',
      })),
      ...take(source.exams, (row) => `${row.title} ${courseName.get(row.courseId) ?? ''}`).map((row) => ({
        kind: 'exam' as const,
        id: row.id,
        label: row.title,
        detail: `${courseName.get(row.courseId) ?? ''} · ${row.date}`,
        group: 'Sınavlar',
      })),
      ...take(
        source.tasks.filter((row) => row.status === 'pending' || row.status === 'in_progress'),
        (row) => `${row.title} ${topicLine(row.topicId)}`,
      ).map((row) => ({ kind: 'task' as const, id: row.id, label: row.title, detail: `${topicLine(row.topicId)} · ${row.dueDate}`, group: 'Görevler' })),
      // Notes answer to @ too: a concept note is as much "this topic" as the topic itself.
      ...take(source.notes, (row) => `${row.title} ${placeLine(row)}`).map((row) => noteOption(row, placeLine(row))),
    ];
  }
  return [
    ...take(source.attachments, (row) => `${row.title} ${placeLine(row)}`).map((row) => attachmentOption(row, placeLine(row))),
    ...take(source.notes, (row) => `${row.title} ${placeLine(row)}`).map((row) => noteOption(row, placeLine(row))),
    ...take(
      [...source.mistakes].sort((a, b) => Number(a.resolved) - Number(b.resolved)),
      (row) => `${row.body} ${topicLine(row.topicId)}`,
    ).map((row) => ({
      kind: 'mistake' as const,
      id: row.id,
      label: row.body.length > 80 ? `${row.body.slice(0, 79)}…` : row.body,
      detail: `${topicLine(row.topicId)}${row.resolved ? ' · çözüldü' : ''}`,
      group: 'Hata defteri',
    })),
  ];
}

function attachmentOption(row: Mentionables['attachments'][number], place: string): MentionOption {
  return {
    kind: 'attachment',
    id: row.id,
    label: row.title,
    detail: `${row.kind === 'link' ? 'bağlantı' : row.mimeType === 'application/pdf' ? 'PDF' : 'görsel'} · ${place}`,
    group: 'Ekler',
  };
}

function noteOption(row: Mentionables['notes'][number], place: string): MentionOption {
  return { kind: 'note', id: row.id, label: row.title, detail: `${row.fromAssistant ? 'asistanın cevabı' : 'not'} · ${place}`, group: 'Notlar' };
}

/** The rows a "/" template can ask the student to pick before it is sent. */
export function pickOptions(source: Mentionables, pick: 'exam' | 'course' | 'topic', today: IsoDate, query: string): MentionOption[] {
  if (pick === 'exam') {
    const upcoming = source.exams.filter((exam) => exam.date >= today);
    return mentionOptions({ ...source, courses: [], topics: [], tasks: [], exams: upcoming }, '@', query, 12);
  }
  if (pick === 'course') return mentionOptions({ ...source, topics: [], exams: [], tasks: [] }, '@', query, 12);
  return mentionOptions({ ...source, courses: [], exams: [], tasks: [] }, '@', query, 12);
}

/** A row named by kind and id, as a menu option — for a question that arrives already pointing at it. */
export function mentionFor(source: Mentionables, kind: string, id: string): MentionOption | null {
  const courseName = (courseId: string) => source.courses.find((course) => course.id === courseId)?.name ?? '';
  switch (kind) {
    case 'course': {
      const row = source.courses.find((course) => course.id === id);
      return row ? { kind: 'course', id, label: row.name, detail: row.code ?? 'ders', group: 'Dersler' } : null;
    }
    case 'topic': {
      const row = source.topics.find((topic) => topic.id === id);
      return row ? { kind: 'topic', id, label: row.title, detail: courseName(row.courseId), group: 'Konular' } : null;
    }
    case 'exam': {
      const row = source.exams.find((exam) => exam.id === id);
      return row ? { kind: 'exam', id, label: row.title, detail: `${courseName(row.courseId)} · ${row.date}`, group: 'Sınavlar' } : null;
    }
    case 'task': {
      const row = source.tasks.find((task) => task.id === id);
      return row ? { kind: 'task', id, label: row.title, detail: row.dueDate, group: 'Görevler' } : null;
    }
    case 'attachment': {
      const row = source.attachments.find((attachment) => attachment.id === id);
      return row ? attachmentOption(row, row.courseId ? courseName(row.courseId) : 'genel') : null;
    }
    case 'note': {
      const row = source.notes.find((note) => note.id === id);
      return row ? noteOption(row, row.courseId ? courseName(row.courseId) : 'genel') : null;
    }
    case 'mistake': {
      const row = source.mistakes.find((mistake) => mistake.id === id);
      if (!row) return null;
      const topic = source.topics.find((candidate) => candidate.id === row.topicId);
      return {
        kind: 'mistake',
        id,
        label: row.body.length > 80 ? `${row.body.slice(0, 79)}…` : row.body,
        detail: topic ? `${courseName(topic.courseId)} › ${topic.title}` : 'Hata defteri',
        group: 'Hata defteri',
      };
    }
    default:
      return null;
  }
}
