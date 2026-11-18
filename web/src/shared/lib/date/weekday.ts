import type { IsoDate } from '@contracts/enums.contract';
import { isoWeekday } from '@domain/dates';
import { APP_LOCALE } from './localDate';

export { isoWeekday };

/** "Pzt 13 Eki" — a day in a narrow column. */
export function formatDayShort(date: IsoDate, locale: string = APP_LOCALE): string {
  const day = new Date(`${date}T12:00:00`);
  const weekday = day.toLocaleDateString(locale, { weekday: 'short' });
  const rest = day.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return `${weekday} ${rest}`;
}
