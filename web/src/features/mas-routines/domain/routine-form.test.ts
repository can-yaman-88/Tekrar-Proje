import { describe, expect, it } from 'vitest';
import { emptyRoutineForm, toggleWeekday, toNewRoutine, validateRoutineForm, withRoutineProject } from './routine-form';

describe('routine form', () => {
  it('starts every day, today, as an everyday routine that takes no study time', () => {
    const form = emptyRoutineForm('2026-11-20');
    expect(form.weekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(form.startsOn).toBe('2026-11-20');
    expect(form.consumesCapacity).toBe(false);
    expect(withRoutineProject(form, 'p1').consumesCapacity).toBe(true);
  });

  it('keeps one day at least', () => {
    expect(toggleWeekday([3], 3)).toEqual([3]);
    expect(toggleWeekday([5, 1], 3)).toEqual([1, 3, 5]);
  });

  it('says what is wrong, and writes a clean routine', () => {
    const form = { ...emptyRoutineForm('2026-11-20'), title: '  Koşu ', startTime: '7.30', checklist: [{ id: 'a', text: ' Isın ', done: true }] };
    expect(validateRoutineForm({ ...form, startTime: '25:00' })).toMatch(/Saat/);
    expect(validateRoutineForm({ ...form, endsOn: '2026-11-01' })).toMatch(/Bitiş/);
    expect(validateRoutineForm(form)).toBeNull();
    const routine = toNewRoutine(form, 'r1');
    expect(routine).toMatchObject({ id: 'r1', title: 'Koşu', startTime: '07:30', checklist: [{ id: 'a', text: 'Isın', done: false }] });
  });
});
