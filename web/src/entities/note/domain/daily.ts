import type { IsoDate } from '@contracts/enums.contract';
import { studyDayOf } from '@domain/session-coach';
import { APP_LOCALE, todayLocal } from '@shared/lib/date';
import type { Note } from './note';

/** The day a daily note opened now belongs to: before 04:00 it is still yesterday, as at the evening check-in. */
export function studyDay(now: Date = new Date()): IsoDate {
  return studyDayOf(todayLocal(now), now.getHours());
}

/** "1 Kasım 2026 Pazar": a daily note's day, as its page shows it. */
export function dailyLabel(date: IsoDate): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(APP_LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

/** A note's name in a list: a daily note by its day in words, the rest by title. */
export function noteDisplayTitle(note: Pick<Note, 'title' | 'kind' | 'dailyDate'>): string {
  return note.kind === 'daily' && note.dailyDate ? dailyLabel(note.dailyDate) : note.title;
}

/** The daily notes written before and after `date`: where "‹" and "›" go. */
export function neighbourDays(notes: readonly Pick<Note, 'id' | 'dailyDate'>[], date: IsoDate): { previous: string | null; next: string | null } {
  let previous: { id: string; date: IsoDate } | null = null;
  let next: { id: string; date: IsoDate } | null = null;
  for (const note of notes) {
    const day = note.dailyDate;
    if (!day) continue;
    if (day < date && (!previous || day > previous.date)) previous = { id: note.id, date: day };
    if (day > date && (!next || day < next.date)) next = { id: note.id, date: day };
  }
  return { previous: previous?.id ?? null, next: next?.id ?? null };
}
