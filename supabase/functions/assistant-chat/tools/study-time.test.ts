import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays } from '../../_shared/domain/dates.ts';
import { formatStudyTime, localHourIn, type StudyTimeSession, summarizeStudyTime } from './study-time.ts';

const TZ = 'Europe/Istanbul'; // UTC+3 year-round

Deno.test('boş geçmiş hata vermez, tek satırlık temiz mesaj döner', () => {
  const summary = summarizeStudyTime({ sessions: [], timeZone: TZ, today: '2026-12-04', days: 14 });
  assertEquals(summary.windowMinutes, 0);
  assertEquals(summary.windowSessions, 0);
  assertEquals(summary.zeroDays, 14);
  assertEquals(summary.longestStreak, 0);
  assertEquals(summary.currentStreak, 0);
  assertEquals(summary.bestDay, null);
  const lines = formatStudyTime(summary, (date) => date);
  assertEquals(lines, ['Son 14 günde çalışma kaydı yok.']);
});

Deno.test('toplamlar ve takvim bölenleri: hafta Pzt→bugün, ay 1→bugün, pencere boş günleri de böler', () => {
  // 2026-12-10 Perşembe: bu hafta Pzt 7..Per 10 (4 gün), bu ay 1..10 (10 gün).
  const sessions: StudyTimeSession[] = [
    // Ayın 2'si (7 günlük pencerenin dışında, ama bu ayın içinde)
    { startedAt: '2026-12-02T07:00:00Z', minutes: 100, source: 'timer', course: 'TERMO', topic: 'Carnot' },
    // Bu hafta Pzt (7) — yerel 10:00
    { startedAt: '2026-12-07T07:00:00Z', minutes: 60, source: 'stopwatch', course: 'TERMO', topic: 'Carnot' },
    // Bu hafta Per (10, bugün) — yerel 14:00 ve 20:00
    { startedAt: '2026-12-10T11:00:00Z', minutes: 40, source: 'entry', course: 'TERMO', topic: null },
    { startedAt: '2026-12-10T17:00:00Z', minutes: 20, source: 'timer', course: null, topic: null },
  ];
  const summary = summarizeStudyTime({ sessions, timeZone: TZ, today: '2026-12-10', days: 7 });
  assertEquals(summary.todayMinutes, 60);
  assertEquals(summary.weekStart, '2026-12-07');
  assertEquals(summary.weekElapsedDays, 4);
  assertEquals(summary.weekMinutes, 120);
  assertEquals(summary.weekDailyAverage, 30); // 120 / 4
  assertEquals(summary.monthStart, '2026-12-01');
  assertEquals(summary.monthElapsedDays, 10);
  assertEquals(summary.monthMinutes, 220);
  assertEquals(summary.monthDailyAverage, 22); // 220 / 10
  // 7 günlük pencere: 2026-12-04 .. 2026-12-10
  assertEquals(summary.windowStart, '2026-12-04');
  assertEquals(summary.windowMinutes, 120);
  assertEquals(summary.windowSessions, 3);
  assertEquals(summary.windowDailyAverage, Math.round(120 / 7));
  assertEquals(summary.days.length, 2);
  assertEquals(summary.zeroDays, 5);
  assertEquals(summary.bySource, {
    stopwatch: { minutes: 60, sessions: 1 },
    timer: { minutes: 20, sessions: 1 },
    entry: { minutes: 40, sessions: 1 },
  });
  assertEquals(summary.noCourse, { minutes: 20, sessions: 1 });
  assertEquals(summary.courses[0]?.label, 'TERMO');
  assertEquals(summary.courses[0]?.generalMinutes, 40);
  assertEquals(summary.courses[0]?.topics, [{ title: 'Carnot', minutes: 60, sessions: 1 }]);
});

Deno.test('saat dilimi yerel güne ve sabah/öğle/akşam/gece dilimlerine doğru böler', () => {
  // 2026-12-03T22:30:00Z → İstanbul'da 2026-12-04 01:30 (gece 22–05)
  assertEquals(localHourIn('2026-12-03T22:30:00Z', TZ), 1);
  assertEquals(localHourIn('2026-12-04T02:00:00Z', TZ), 5); // 05:00 → sabah
  assertEquals(localHourIn('2026-12-04T09:00:00Z', TZ), 12); // 12:00 → öğle
  assertEquals(localHourIn('2026-12-04T14:00:00Z', TZ), 17); // 17:00 → akşam
  assertEquals(localHourIn('2026-12-04T19:00:00Z', TZ), 22); // 22:00 → gece

  const sessions: StudyTimeSession[] = [
    { startedAt: '2026-12-03T22:30:00Z', minutes: 15, source: 'timer', course: 'FIZ', topic: 'Optik' }, // 12-04 01:30 gece
    { startedAt: '2026-12-04T02:00:00Z', minutes: 30, source: 'timer', course: 'FIZ', topic: 'Optik' }, // 12-04 05:00 sabah
    { startedAt: '2026-12-04T09:00:00Z', minutes: 45, source: 'stopwatch', course: 'FIZ', topic: 'Dalgalar' }, // 12-04 12:00 öğle
    { startedAt: '2026-12-04T14:00:00Z', minutes: 50, source: 'entry', course: '?', topic: null }, // 12-04 17:00 akşam
  ];
  const summary = summarizeStudyTime({ sessions, timeZone: TZ, today: '2026-12-04', days: 7 });
  assertEquals(summary.todayMinutes, 140);
  assertEquals(summary.timeOfDay, { sabah: 30, ogle: 45, aksam: 50, gece: 15 });
  assertEquals(summary.courses.map((c) => c.label), ['FIZ', '?']);
  const lines = formatStudyTime(summary, (date) => date);
  assert(lines.some((line) => line.includes('- ?: 50 dk (1 oturum)')));
  assert(!lines.some((line) => line.includes('- ?: 50 dk (1 oturum) — Konu geneli')));
});

Deno.test('seri, en iyi gün, oturum uzunlukları ve haftanın günü ortalamaları', () => {
  // 14 gün: 2026-11-21 (Cmt) .. 2026-12-04 (Cum) — her haftanın günü tam 2 kez geçer.
  const at = (day: string, minutes: number): StudyTimeSession => ({
    startedAt: `${day}T09:00:00Z`,
    minutes,
    source: 'stopwatch',
    course: 'MAT',
    topic: 'Türev',
  });
  const sessions: StudyTimeSession[] = [
    // İlk seri: 4 gün (21, 22, 23, 24)
    at('2026-11-21', 30),
    at('2026-11-22', 40),
    at('2026-11-23', 80), // Pazartesi 1
    at('2026-11-24', 20),
    // Boşluk: 25..1
    // Mevcut seri (düne kadar): 2 gün (2, 3), bugün (4) henüz boş
    at('2026-12-02', 50),
    at('2026-12-02', 70), // en iyi gün: 120 dk
    at('2026-12-03', 35),
  ];
  const summary = summarizeStudyTime({ sessions, timeZone: TZ, today: '2026-12-04', days: 14 });
  assertEquals(summary.longestStreak, 4);
  assertEquals(summary.currentStreak, 2);
  assertEquals(summary.bestDay, { date: '2026-12-02', minutes: 120 });
  assertEquals(summary.longestSessionMinutes, 80);
  assertEquals(summary.averageSessionMinutes, Math.round(325 / 7));
  // Pazartesi 2 kez geçti (11-23: 80 dk, 11-30: 0 dk) → ortalama 40 dk.
  const monday = summary.weekdayAverages.find((row) => row.weekday === 1);
  assertEquals(monday, { weekday: 1, occurrences: 2, totalMinutes: 80, averageMinutes: 40 });
  const lines = formatStudyTime(summary, (date) => date);
  assert(lines.some((line) => line.includes('mevcut 2 gün (bugün henüz yok), en uzun 4 gün')));
});

Deno.test('uzun pencere ve çok derste çıktı 40 satırı aşmaz, günler en yeniden eskiye kesilir', () => {
  const today = '2026-12-04';
  const sessions: StudyTimeSession[] = [];
  for (let i = 0; i < 60; i++) {
    const day = addDays(today, -i);
    sessions.push({
      startedAt: `${day}T10:00:00Z`,
      minutes: 30 + (i % 20),
      source: i % 3 === 0 ? 'stopwatch' : i % 3 === 1 ? 'timer' : 'entry',
      course: `DERS${(i % 14) + 1}`,
      topic: `Konu ${(i % 8) + 1}`,
    });
  }
  sessions.push({ startedAt: `${today}T12:00:00Z`, minutes: 25, source: 'timer', course: null, topic: null });
  const summary = summarizeStudyTime({ sessions, timeZone: TZ, today, days: 60 });
  const lines = formatStudyTime(summary, (date) => date);
  assert(lines.length <= 40, `satır sayısı ${lines.length}, 40'ı aşmamalı`);
  assert(lines.some((line) => line.includes('Konu dışı')));
  assert(lines.some((line) => line.includes('önceki gün daha var')));
  const dayStart = lines.indexOf('Günler (en yeniden eskiye):');
  assert(dayStart >= 0);
  assert(lines[dayStart + 1]!.startsWith(`${today} |`), 'en yeni gün ilk sırada');
});
