import type { IsoDate } from '@contracts/enums.contract';
import type { DeadlineKind, FoundDeadline, FoundExam, SyllabusFindings } from '@contracts/syllabus.contract';
import type { ApprovedFindings } from '@entities/syllabus-upload';

/** Why a row needs a look before it is approved. */
export type RowNote = 'no-date' | 'past' | 'estimated' | null;

interface BaseRow {
  key: string;
  include: boolean;
  title: string;
  /** Empty until the student gives one: nothing is written without a day. */
  date: string;
  note: RowNote;
}
export interface ExamRow extends BaseRow {
  source: FoundExam;
}
export interface DeadlineRow extends BaseRow {
  source: FoundDeadline;
  minutes: string;
}
export interface ReviewDraft {
  exams: ExamRow[];
  deadlines: DeadlineRow[];
}

/** A first guess at the whole job, spread over the days before it is due. */
const DEFAULT_MINUTES: Record<DeadlineKind, number> = { homework: 120, project: 300, presentation: 180, other: 60 };

const noteOf = (date: IsoDate | null, estimated: boolean, today: IsoDate): RowNote =>
  date === null ? 'no-date' : date < today ? 'past' : estimated ? 'estimated' : null;

/** Everything found, ticked unless it has no day or its day is behind us; nearest first. */
export function draftFromFindings(findings: SyllabusFindings, today: IsoDate): ReviewDraft {
  const byDate = <T extends { date: IsoDate | null }>(a: T, b: T) => (a.date ?? '9999').localeCompare(b.date ?? '9999');
  return {
    exams: [...findings.exams].sort(byDate).map((source, index) => {
      const note = noteOf(source.date, source.estimated, today);
      return { key: `exam-${index}`, source, title: source.title, date: source.date ?? '', note, include: note !== 'no-date' && note !== 'past' };
    }),
    deadlines: [...findings.deadlines].sort(byDate).map((source, index) => {
      const note = noteOf(source.date, source.estimated, today);
      return {
        key: `deadline-${index}`,
        source,
        title: source.title,
        date: source.date ?? '',
        note,
        include: note !== 'no-date' && note !== 'past',
        minutes: String(DEFAULT_MINUTES[source.kind]),
      };
    }),
  };
}

const validMinutes = (value: string): boolean => /^\d{1,3}$/.test(value.trim()) && Number(value) >= 5 && Number(value) <= 600;

/** What stops a ticked row from being written; null when it is ready. */
export function rowProblem(row: ExamRow | DeadlineRow): string | null {
  if (!row.include) return null;
  if (row.title.trim().length === 0) return 'Bir ad yaz.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return 'Tarihini yaz ya da işaretini kaldır.';
  if ('minutes' in row && !validMinutes(row.minutes)) return 'Süre 5 ile 600 dakika arasında olmalı.';
  return null;
}

/** The ticked rows as they are written; null while one of them is not ready. */
export function approvedFrom(draft: ReviewDraft): ApprovedFindings | null {
  if ([...draft.exams, ...draft.deadlines].some((row) => rowProblem(row) !== null)) return null;
  return {
    exams: draft.exams
      .filter((row) => row.include)
      .map((row) => ({ kind: row.source.kind, title: row.title.trim(), date: row.date, weightPercent: row.source.weightPercent, topicWeeks: row.source.topicWeeks })),
    deadlines: draft.deadlines.filter((row) => row.include).map((row) => ({ title: row.title.trim(), date: row.date, minutes: Number(row.minutes) })),
  };
}

/** "3 teslim ve 2 sınav"; null when there are none of either. */
export function countLabel(exams: number, deadlines: number): string | null {
  const parts = [deadlines > 0 ? `${deadlines} teslim` : null, exams > 0 ? `${exams} sınav` : null].filter(Boolean);
  return parts.length === 0 ? null : parts.join(' ve ');
}
