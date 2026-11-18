import type { IsoDate } from '@contracts/enums.contract';

/** What an IANA zone name looks like; the database checks it against its own list. */
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/;

/** The browser's IANA zone ("Europe/Istanbul"), or null where the runtime cannot say. */
export function deviceTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && ZONE_NAME.test(zone) ? zone : null;
  } catch {
    return null;
  }
}

/**
 * The calendar date in `timeZone` at `now` — the day the server calls
 * `user_today` for a profile in that zone. Null for a zone the runtime does
 * not know.
 */
export function todayInZone(timeZone: string, now: Date = new Date()): IsoDate | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
    return parts.year && parts.month && parts.day ? `${parts.year}-${parts.month}-${parts.day}` : null;
  } catch {
    return null;
  }
}

/** "GMT+3" — how far a zone is from UTC right now, for showing next to its name. */
export function zoneOffsetLabel(timeZone: string, now: Date = new Date()): string | null {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? null;
  } catch {
    return null;
  }
}
