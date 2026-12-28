import type { CheckinReminder } from '@contracts/daily-checkin.contract';
import { APP_NAME } from '@domain/app-name';

/**
 * "Yarın 9'da hatırlat", as a calendar file.
 *
 * A browser cannot ring at nine tomorrow once its tab is closed; the
 * student's calendar can. The reminder goes in at the local time they meant
 * (a floating time, no zone), with an alert at the start.
 */
export interface CalendarReminder extends CheckinReminder {
  /** Stable across downloads, so opening the file twice updates one event. */
  uid: string;
}

const escapeText = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

const pad = (n: number) => String(n).padStart(2, '0');

const utcStamp = (date: Date): string =>
  `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(
    date.getUTCMinutes(),
  )}${pad(date.getUTCSeconds())}Z`;

/** Lines longer than 75 octets are folded, as the format requires — never inside a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** When a reminder is, on this device's clock. */
export const reminderInstant = (reminder: Pick<CheckinReminder, 'date' | 'time'>): Date =>
  new Date(`${reminder.date}T${reminder.time}:00`);

export function buildReminderCalendar(reminders: readonly CalendarReminder[], now: Date = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${APP_NAME}//Web//TR`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const reminder of reminders) {
    const start = `${reminder.date.replace(/-/g, '')}T${reminder.time.replace(':', '')}00`;
    const text = escapeText(reminder.text);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${reminder.uid}`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART:${start}`,
      'DURATION:PT15M',
      `SUMMARY:${text}`,
      `DESCRIPTION:${APP_NAME} değerlendirmesinden hatırlatma`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${text}`,
      'TRIGGER:PT0M',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
