import { describe, expect, it } from 'vitest';
import { buildReminderCalendar, reminderInstant } from './calendar';

describe('hatırlatma takvim dosyası', () => {
  const now = new Date(Date.UTC(2026, 9, 15, 18, 30, 0));

  it('her hatırlatmayı yerel saatinde, alarmıyla yazar', () => {
    const ics = buildReminderCalendar([{ uid: 'log-1-0@tekrar', date: '2026-10-16', time: '09:00', text: 'Fizik ödevi' }], now);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART:20261016T090000\r\n');
    expect(ics).toContain('DTSTAMP:20261015T183000Z\r\n');
    expect(ics).toContain('SUMMARY:Fizik ödevi\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('virgül, noktalı virgül ve satır sonunu kaçırır', () => {
    const ics = buildReminderCalendar([{ uid: 'u', date: '2026-10-16', time: '21:30', text: 'quiz; bölüm 3, 4\nkitap' }], now);
    expect(ics).toContain('SUMMARY:quiz\\; bölüm 3\\, 4\\nkitap');
  });

  it('uzun satırları 75 baytta, karakter bölmeden katlar', () => {
    const ics = buildReminderCalendar([{ uid: 'u', date: '2026-10-16', time: '09:00', text: 'ğ'.repeat(80) }], now);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics).toContain('\r\n ');
  });

  it('hatırlatmanın anını cihaz saatine çevirir', () => {
    const at = reminderInstant({ date: '2026-10-16', time: '09:05' });
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([2026, 9, 16, 9, 5]);
  });
});
