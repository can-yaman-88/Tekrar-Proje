import type { IsoDate } from '@contracts/enums.contract';
import type {
  DebriefBookOutcome,
  DebriefCause,
  DebriefTrigger,
} from '@contracts/session-coach.contract';
import { studyDayOf } from '@domain/session-coach';
import { todayLocal } from '@shared/lib/date';

/** A Yarış Mühendisi note: what the student said when the clock stopped. */
export interface SessionDebrief {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  topicId: string;
  topicTitle: string;
  courseLabel: string;
  /** The mistake-book entry it went into, or matched. */
  mistakeId: string | null;
  localDate: IsoDate;
  reason: DebriefTrigger;
  estimate: number | null;
  actual: number;
  cause: DebriefCause | null;
  /** Their own sentence, word for word. */
  body: string | null;
  /** 2–4 words a model added later; null until then. */
  label: string | null;
  book: DebriefBookOutcome;
  createdAt: string;
  /** Written in this tab and still on its way to the server (offline). */
  isPending: boolean;
}

/** What the note list says about where a sentence went. */
export const BOOK_OUTCOME_LABEL: Record<DebriefBookOutcome, string> = {
  added: 'Hata defterinde',
  duplicate: 'Defterde zaten vardı',
  topic_full: 'Not (konuda 3 açık madde var)',
  note_only: 'Not',
};

/** The study day it is now: before 04:00 still yesterday, like the check-in's report date. */
export function currentStudyDay(now: Date = new Date()): IsoDate {
  return studyDayOf(todayLocal(now), now.getHours());
}
