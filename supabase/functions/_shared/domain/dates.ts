import type { IsoDate } from '../contracts/enums.contract.ts';

/** Calendar arithmetic on `YYYY-MM-DD` strings; UTC math avoids DST drift. */
export function addDays(date: IsoDate, days: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffInDays(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** ISO weekday: 1 = Monday … 7 = Sunday, the convention the whole app uses. */
export function isoWeekday(date: IsoDate): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return day === 0 ? 7 : day;
}

export const DEFAULT_TIMEZONE = 'Europe/Istanbul';

function safeTimeZone(timeZone: string | null | undefined): string {
  const candidate = timeZone?.trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const num = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const localAsUtc = Date.UTC(num('year'), num('month') - 1, num('day'), num('hour'), num('minute'), num('second'));
  return localAsUtc - utcMs;
}

function localMidnightUtcMs(day: IsoDate, timeZone: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y!, m! - 1, d!, 0, 0, 0);
  const first = guess - zoneOffsetMs(guess, timeZone);
  return guess - zoneOffsetMs(first, timeZone);
}

/** Half-open UTC interval `[startUtc, endUtc)` covering `day` in the student's timezone. */
export function localDayBoundsUtc(
  day: IsoDate,
  timeZone: string | null | undefined,
): { startUtc: string; endUtc: string } {
  const tz = safeTimeZone(timeZone);
  const startMs = localMidnightUtcMs(day, tz);
  const endMs = localMidnightUtcMs(addDays(day, 1), tz);
  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(endMs).toISOString(),
  };
}

/**
 * Picks a valid `started_at` timestamp for `log_study_time` on `day`.
 * `log_study_time` requires `started_at + minutes <= now + 10 min`:
 * - Today: ends now (`now - minutes`).
 * - Past day: local noon on `day` (clamped so it never exceeds `now - minutes`).
 * - Future day: returns null (cannot log future study time).
 */
export function studyLogStartedAt(
  day: IsoDate,
  today: IsoDate,
  minutes: number,
  timeZone: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (day > today) return null;
  const maxStartMs = nowMs - minutes * 60_000;
  if (day === today) {
    return new Date(maxStartMs).toISOString();
  }
  const { startUtc, endUtc } = localDayBoundsUtc(day, timeZone);
  const midpointMs = Math.floor((Date.parse(startUtc) + Date.parse(endUtc)) / 2);
  return new Date(Math.min(midpointMs, maxStartMs)).toISOString();
}
