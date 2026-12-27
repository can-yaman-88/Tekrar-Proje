import { describe, expect, it } from 'vitest';
import { buildLabel } from './build-label';

describe('buildLabel', () => {
  it('names the version, the commit and when it was built, in Istanbul time', () => {
    expect(buildLabel('0.1.0', 'fe7edeb', '2026-12-16T08:16:00Z')).toBe('0.1.0 · fe7edeb · 16 Aralık 2026 11:16');
  });

  it('leaves out what it does not know', () => {
    expect(buildLabel('0.1.0', '', 'yok')).toBe('0.1.0');
  });
});
