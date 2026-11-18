import { describe, expect, it } from 'vitest';
import { monthGrid, shiftMonth } from './calendar';

describe('monthGrid', () => {
  it('lays a month out in Monday-first weeks', () => {
    const days = monthGrid('2026-11');
    expect(days).toHaveLength(42);
    expect(days[0]).toBe('2026-10-26');
    expect(days[6]).toBe('2026-11-01');
    expect(days.at(-1)).toBe('2026-12-06');
  });
  it('moves by months across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
