import { describe, expect, it } from 'vitest';
import { eventDay, isShown, type LmsEvent, restorable } from './lms';

const event = (patch: Partial<LmsEvent>): LmsEvent => ({
  id: 'e1',
  kind: 'event',
  title: 'Midterm',
  body: '',
  url: null,
  courseId: 'c1',
  courseName: 'PHYSICS II',
  dueAt: null,
  postedAt: null,
  status: 'pending',
  revision: 1,
  summary: '',
  lines: [],
  files: [],
  dailyLogId: null,
  reverted: false,
  updatedAt: '2026-10-29T10:00:00Z',
  ...patch,
});

describe('isShown', () => {
  it('hides attendance sessions until the student turns them on', () => {
    const attendance = event({ title: 'Attendance' });
    expect(isShown(attendance, false)).toBe(false);
    expect(isShown(attendance, true)).toBe(true);
    expect(isShown(event({ title: 'Fizik yoklaması' }), false)).toBe(false);
  });

  it('keeps everything else, and only what still waits', () => {
    expect(isShown(event({}), false)).toBe(true);
    expect(isShown(event({ kind: 'announcement', title: 'Attendance policy' }), false)).toBe(true);
    expect(isShown(event({ status: 'dismissed' }), true)).toBe(false);
    expect(isShown(event({ status: 'applied' }), true)).toBe(false);
    expect(isShown(event({ status: 'applied', reverted: true }), true)).toBe(true);
  });
});

// Local wall-clock times, so the tests read the same in any time zone.
const at = (day: number, hour: number, minute = 0): string => new Date(2026, 10, day, hour, minute).toISOString();

describe('eventDay', () => {
  it('gives a deadline its last day and an event its date', () => {
    expect(eventDay({ kind: 'assignment', dueAt: at(10, 23, 59) })).toBe('2026-11-10');
    // Due at midnight: the work belongs to the day before.
    expect(eventDay({ kind: 'assignment', dueAt: at(11, 0) })).toBe('2026-11-10');
    expect(eventDay({ kind: 'event', dueAt: at(11, 0, 30) })).toBe('2026-11-11');
    expect(eventDay({ kind: 'announcement', dueAt: null })).toBeNull();
  });
});

describe('restorable', () => {
  it('brings back dismissed updates whose day is still to come, the nearest first', () => {
    const list = restorable(
      [
        event({ id: 'far', status: 'dismissed', kind: 'assignment', title: 'Project', dueAt: at(28, 23, 59) }),
        event({ id: 'past', status: 'dismissed', kind: 'assignment', title: 'HW 2', dueAt: at(1, 23, 59) }),
        event({ id: 'next-week', status: 'dismissed', kind: 'assignment', title: 'HW 4', dueAt: at(10, 23, 59) }),
        event({ id: 'midnight-today', status: 'dismissed', kind: 'assignment', title: 'Lab', dueAt: at(4, 0) }),
        event({ id: 'waiting', status: 'pending', kind: 'assignment', title: 'HW 5', dueAt: at(12, 23, 59) }),
        event({ id: 'news', status: 'dismissed', kind: 'announcement', title: 'Room change', updatedAt: '2026-11-02T08:00:00Z' }),
        event({ id: 'attendance', status: 'dismissed', title: 'Attendance', dueAt: at(5, 10) }),
      ],
      '2026-11-03',
      false,
    );
    expect(list.map((item) => item.id)).toEqual(['news', 'midnight-today', 'next-week', 'far']);
  });

  it('shows dismissed attendance sessions only when they are switched on', () => {
    const attendance = event({ status: 'dismissed', title: 'Attendance', dueAt: at(5, 10) });
    expect(restorable([attendance], '2026-11-03', false)).toEqual([]);
    expect(restorable([attendance], '2026-11-03', true)).toEqual([attendance]);
  });
});
