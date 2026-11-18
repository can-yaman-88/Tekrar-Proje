import { describe, expect, it } from 'vitest';
import { currentStudyDay } from './session-debrief';

describe('currentStudyDay', () => {
  it('04:00’ten önce hâlâ dünün çalışma günüdür', () => {
    expect(currentStudyDay(new Date(2026, 9, 22, 1, 30))).toBe('2026-10-21');
    expect(currentStudyDay(new Date(2026, 9, 22, 4, 0))).toBe('2026-10-22');
    expect(currentStudyDay(new Date(2026, 9, 22, 23, 59))).toBe('2026-10-22');
  });
});
