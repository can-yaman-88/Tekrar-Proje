import { describe, expect, it } from 'vitest';
import { timeAgo } from './timeAgo';

describe('timeAgo', () => {
  const now = new Date(2026, 10, 1, 15, 0).getTime();
  it('reads minutes, hours and days the way a list says them', () => {
    expect(timeAgo(new Date(now - 20_000).toISOString(), now)).toBe('az önce');
    expect(timeAgo(new Date(now - 12 * 60_000).toISOString(), now)).toBe('12 dk önce');
    expect(timeAgo(new Date(now - 2 * 3_600_000).toISOString(), now)).toBe('2 saat önce');
    expect(timeAgo(new Date(2026, 10, 1, 9, 5).toISOString(), now)).toBe('bugün 09:05');
    expect(timeAgo(new Date(2026, 9, 31, 14, 20).toISOString(), now)).toBe('dün 14:20');
    expect(timeAgo(new Date(2026, 9, 28, 9, 5).toISOString(), now)).toMatch(/^28 Eki 09:05$/);
  });
});
