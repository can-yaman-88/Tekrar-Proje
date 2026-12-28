import type { StudyEntry } from '@entities/study-time';
import { describe, expect, it } from 'vitest';
import {
  buildDailySeries,
  buildSessionsCsv,
  computeStreaks,
  computeSummary,
  escapeCsvCell,
  filterSessions,
  formatSubject,
  NO_COURSE_FILTER,
  rangeStartOf,
  studyAskText,
  summarizeActiveDays,
  summarizeBySource,
  summarizeByTimeOfDay,
  summarizeByWeekday,
  summarizeCoursesWithShare,
  timeOfDayBucketOf,
} from './stats';

const makeEntry = (over: Partial<StudyEntry> & { id: string }): StudyEntry => ({
  source: 'task',
  startedAt: '2026-10-15T10:00:00',
  endedAt: '2026-10-15T10:45:00',
  minutes: 45,
  courseId: 'me201',
  courseLabel: 'ME201',
  topicId: 't1',
  topicTitle: 'Kafesler',
  taskId: 'task-1',
  taskTitle: 'Konsept oku',
  ...over,
});

describe('computeSummary averages and calendar edges', () => {
  it('divides week and month totals by elapsed calendar days including empty days', () => {
    // 2026-10-15 is Thursday (Mon Oct 12 -> Thu Oct 15 = 4 days; Oct 1 -> Oct 15 = 15 days).
    const all = [
      makeEntry({ id: '1', startedAt: '2026-10-15T09:00:00', minutes: 60 }),
      makeEntry({ id: '2', startedAt: '2026-10-12T14:00:00', minutes: 100 }), // Monday
      makeEntry({ id: '3', startedAt: '2026-10-03T18:00:00', minutes: 140 }), // Earlier in October
      makeEntry({ id: '4', startedAt: '2026-09-30T11:00:00', minutes: 120 }), // Previous month
    ];
    const rangeEntries = [all[0]!, all[1]!];

    const summary = computeSummary(all, rangeEntries, '2026-10-15');

    expect(summary.todayMinutes).toBe(60);
    expect(summary.weekMinutes).toBe(160);
    expect(summary.weekDaysElapsed).toBe(4);
    expect(summary.weekDailyAverage).toBe(40); // 160 / 4 (Tue & Wed empty count)
    expect(summary.monthMinutes).toBe(300);
    expect(summary.monthDaysElapsed).toBe(15);
    expect(summary.monthDailyAverage).toBe(20); // 300 / 15
    expect(summary.sessionCount).toBe(2);
    expect(summary.averageSessionMinutes).toBe(80);
  });

  it('handles Monday edge (week divisor = 1) and 1st-of-month edge (month divisor = 1)', () => {
    // 2026-06-01 is a Monday AND the 1st of June.
    const entries = [
      makeEntry({ id: '1', startedAt: '2026-06-01T08:00:00', minutes: 75 }),
      makeEntry({ id: '2', startedAt: '2026-05-31T20:00:00', minutes: 120 }), // Previous week & month
    ];

    const summary = computeSummary(entries, [entries[0]!], '2026-06-01');

    expect(summary.weekDaysElapsed).toBe(1);
    expect(summary.weekMinutes).toBe(75);
    expect(summary.weekDailyAverage).toBe(75);
    expect(summary.monthDaysElapsed).toBe(1);
    expect(summary.monthMinutes).toBe(75);
    expect(summary.monthDailyAverage).toBe(75);
  });
});

describe('computeStreaks', () => {
  it('counts current and longest streaks across a gap', () => {
    const entries = [
      makeEntry({ id: '1', startedAt: '2026-10-08T10:00:00', minutes: 30 }),
      makeEntry({ id: '2', startedAt: '2026-10-09T10:00:00', minutes: 30 }),
      makeEntry({ id: '3', startedAt: '2026-10-10T10:00:00', minutes: 30 }),
      makeEntry({ id: '4', startedAt: '2026-10-11T10:00:00', minutes: 30 }),
      // Oct 12 & 13: gap
      makeEntry({ id: '5', startedAt: '2026-10-14T10:00:00', minutes: 15 }),
      makeEntry({ id: '6', startedAt: '2026-10-15T10:00:00', minutes: 20 }),
    ];

    expect(computeStreaks(entries, '2026-10-15')).toEqual({ current: 2, longest: 4 });
  });

  it('keeps the ongoing streak alive when today is empty but yesterday was active', () => {
    const entries = [
      makeEntry({ id: '1', startedAt: '2026-10-12T10:00:00', minutes: 20 }),
      makeEntry({ id: '2', startedAt: '2026-10-13T10:00:00', minutes: 25 }),
      makeEntry({ id: '3', startedAt: '2026-10-14T10:00:00', minutes: 10 }),
    ];

    expect(computeStreaks(entries, '2026-10-15')).toEqual({ current: 3, longest: 3 });
  });

  it('resets current streak to zero when both today and yesterday are empty', () => {
    const entries = [
      makeEntry({ id: '1', startedAt: '2026-10-12T10:00:00', minutes: 20 }),
      makeEntry({ id: '2', startedAt: '2026-10-13T10:00:00', minutes: 25 }),
    ];

    expect(computeStreaks(entries, '2026-10-15')).toEqual({ current: 0, longest: 2 });
  });

  it('ignores zero-minute stretches', () => {
    const entries = [makeEntry({ id: '1', startedAt: '2026-10-15T10:00:00', minutes: 0 })];
    expect(computeStreaks(entries, '2026-10-15')).toEqual({ current: 0, longest: 0 });
  });
});

describe('buildDailySeries', () => {
  it('fills zero days and stacks totals by source', () => {
    const entries = [
      makeEntry({ id: '1', source: 'task', startedAt: '2026-10-13T09:00:00', minutes: 30 }),
      makeEntry({ id: '2', source: 'timer', startedAt: '2026-10-13T15:00:00', minutes: 45 }),
      makeEntry({ id: '3', source: 'entry', startedAt: '2026-10-15T20:00:00', minutes: 15 }),
    ];

    const series = buildDailySeries(entries, '2026-10-13', '2026-10-15');

    expect(series.days.map((d) => [d.date, d.total, d.bySource])).toEqual([
      ['2026-10-13', 75, { task: 30, timer: 45, entry: 0 }],
      ['2026-10-14', 0, { task: 0, timer: 0, entry: 0 }],
      ['2026-10-15', 15, { task: 0, timer: 0, entry: 15 }],
    ]);
    expect(series.totalMinutes).toBe(90);
    expect(series.dailyAverage).toBe(30); // 90 / 3
    expect(series.maxDayMinutes).toBe(75);
  });
});

describe('weekday and time-of-day buckets', () => {
  it('computes weekday averages over exact occurrences in the calendar range', () => {
    // 2026-10-05 (Mon) to 2026-10-18 (Sun): 2 occurrences of every weekday.
    const entries = [
      makeEntry({ id: '1', startedAt: '2026-10-05T09:00:00', minutes: 60 }), // Mon #1
      makeEntry({ id: '2', startedAt: '2026-10-12T09:00:00', minutes: 100 }), // Mon #2
      makeEntry({ id: '3', startedAt: '2026-10-11T14:00:00', minutes: 80 }), // Sun #1 (Sun #2 = 0)
    ];

    const rows = summarizeByWeekday(entries, '2026-10-05', '2026-10-18');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ weekday: 1, label: 'Pzt', totalMinutes: 160, occurrences: 2, averageMinutes: 80 });
    expect(rows[1]).toMatchObject({ weekday: 2, label: 'Sal', totalMinutes: 0, occurrences: 2, averageMinutes: 0 });
    expect(rows[6]).toMatchObject({ weekday: 7, label: 'Paz', totalMinutes: 80, occurrences: 2, averageMinutes: 40 });
  });

  it('buckets hours into sabah 05–12, öğle 12–17, akşam 17–22 and gece 22–05 wrapping midnight', () => {
    expect(timeOfDayBucketOf(4)).toBe('night');
    expect(timeOfDayBucketOf(5)).toBe('morning');
    expect(timeOfDayBucketOf(11)).toBe('morning');
    expect(timeOfDayBucketOf(12)).toBe('afternoon');
    expect(timeOfDayBucketOf(16)).toBe('afternoon');
    expect(timeOfDayBucketOf(17)).toBe('evening');
    expect(timeOfDayBucketOf(21)).toBe('evening');
    expect(timeOfDayBucketOf(22)).toBe('night');
    expect(timeOfDayBucketOf(23)).toBe('night');
    expect(timeOfDayBucketOf(0)).toBe('night');

    const entries = [
      makeEntry({ id: 'm', startedAt: '2026-10-15T06:30:00', minutes: 40 }),
      makeEntry({ id: 'a', startedAt: '2026-10-15T13:00:00', minutes: 60 }),
      makeEntry({ id: 'e', startedAt: '2026-10-15T19:15:00', minutes: 50 }),
      makeEntry({ id: 'n1', startedAt: '2026-10-15T23:30:00', minutes: 30 }),
      makeEntry({ id: 'n2', startedAt: '2026-10-15T01:45:00', minutes: 20 }),
    ];

    const rows = summarizeByTimeOfDay(entries, 5);
    expect(rows.map((r) => [r.bucket, r.totalMinutes, r.averageMinutes, r.sessions])).toEqual([
      ['morning', 40, 8, 1],
      ['afternoon', 60, 12, 1],
      ['evening', 50, 10, 1],
      ['night', 50, 10, 2],
    ]);
    expect(rows.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1, 5);
  });
});

describe('per-source, per-course, active days and filtering', () => {
  it('summarizes sources and courses including Konu geneli and final Konu dışı', () => {
    const entries = [
      makeEntry({ id: '1', source: 'task', minutes: 50 }),
      makeEntry({ id: '2', source: 'timer', minutes: 30, topicId: null, topicTitle: null, taskId: null, taskTitle: null }),
      makeEntry({
        id: '3',
        source: 'entry',
        minutes: 120,
        courseId: null,
        courseLabel: null,
        topicId: null,
        topicTitle: null,
        taskId: null,
        taskTitle: null,
      }),
    ];

    const sources = summarizeBySource(entries);
    expect(sources.map((s) => [s.source, s.label, s.minutes, s.share])).toEqual([
      ['task', 'Rondelet kronometresi', 50, 0.25],
      ['timer', 'Focus Timer', 30, 0.15],
      ['entry', 'Elle girilen', 120, 0.6],
    ]);

    const courses = summarizeCoursesWithShare(entries);
    expect(courses.map((c) => [c.courseId, c.label, c.minutes, c.sessions, c.share])).toEqual([
      ['me201', 'ME201', 80, 2, 0.4],
      [null, 'Konu dışı', 120, 1, 0.6],
    ]);
    expect(courses[0]?.topics.map((t) => t.title)).toEqual(['Kafesler', 'Konu geneli']);
    expect(courses[1]?.topics).toEqual([]);

    expect(formatSubject(entries[0]!)).toBe('ME201 › Kafesler › Konsept oku');
    expect(formatSubject(entries[1]!)).toBe('ME201 › Konu geneli');
    expect(formatSubject(entries[2]!)).toBe('Konu dışı');

    expect(filterSessions(entries, 'entry', NO_COURSE_FILTER).map((e) => e.id)).toEqual(['3']);
    expect(summarizeActiveDays(entries)).toHaveLength(1);
  });
});

describe('CSV export and helpers', () => {
  it('escapes commas, quotes and newlines and prepends UTF-8 BOM', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('-3+2')).toBe("'-3+2");
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');

    const csv = buildSessionsCsv([
      makeEntry({
        id: '1',
        source: 'task',
        startedAt: '2026-10-15T09:05:00',
        endedAt: '2026-10-15T09:50:00',
        minutes: 45,
        courseLabel: 'ME,201',
        topicTitle: 'Kafes "A"',
        taskTitle: 'Soru 1\nSoru 2',
      }),
      makeEntry({
        id: '2',
        source: 'timer',
        startedAt: '2026-10-15T11:00:00',
        endedAt: null,
        minutes: 30,
        courseId: null,
        courseLabel: null,
        topicId: null,
        topicTitle: null,
        taskId: null,
        taskTitle: null,
      }),
    ]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    const body = csv.slice(1);
    expect(body).toContain('tarih,başlangıç,bitiş,dakika,kaynak,ders,konu,görev');
    expect(body).toContain('2026-10-15,09:05,09:50,45,Rondelet kronometresi,"ME,201","Kafes ""A""","Soru 1\nSoru 2"');
    expect(body).toContain('2026-10-15,11:00,,30,Focus Timer,Konu dışı,,');
  });

  it('builds range starts and assistant prompt text', () => {
    expect(rangeStartOf('2026-10-15', '7d')).toBe('2026-10-09');
    expect(studyAskText('30d')).toBe(
      'Son 30 günkü çalışma sürelerimi incele: günlük ortalamam, en verimli günlerim ve saatlerim, derslere dağılım ve düzenim. Neyi değiştirmeliyim?',
    );
    expect(studyAskText('all')).toBe(
      'Tüm çalışma sürelerimi incele: günlük ortalamam, en verimli günlerim ve saatlerim, derslere dağılım ve düzenim. Neyi değiştirmeliyim?',
    );
  });
});
