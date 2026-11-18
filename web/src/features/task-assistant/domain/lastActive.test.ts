import { describe, expect, it } from 'vitest';
import { lastActiveLabel } from './lastActive';

describe('lastActiveLabel', () => {
  const today = '2026-10-19';
  it('says today, yesterday and a few days ago in words', () => {
    expect(lastActiveLabel('2026-10-19T08:00:00', today)).toBe('bugün');
    expect(lastActiveLabel('2026-10-18T08:00:00', today)).toBe('dün');
    expect(lastActiveLabel('2026-10-15T08:00:00', today)).toBe('4 gün önce');
  });

  it('gives the date for anything older than a week', () => {
    expect(lastActiveLabel('2026-10-01T08:00:00', today)).toBe('1 Eki');
  });
});
