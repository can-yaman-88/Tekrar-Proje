import { describe, expect, it } from 'vitest';
import { isUploadVisible } from './syllabus-upload';

const upload = (status: 'pending' | 'processing' | 'succeeded' | 'failed', createdAt: string) => ({
  status,
  createdAt,
});

describe('isUploadVisible', () => {
  it('always shows work in progress', () => {
    const now = Date.parse('2026-10-15T12:00:00Z');
    expect(isUploadVisible(upload('pending', '2026-10-01T00:00:00Z'), now)).toBe(true);
    expect(isUploadVisible(upload('processing', '2026-10-01T00:00:00Z'), now)).toBe(true);
  });

  it('hides a success after ten minutes', () => {
    expect(isUploadVisible(upload('succeeded', '2026-10-15T11:55:00Z'), Date.parse('2026-10-15T12:00:00Z'))).toBe(true);
    expect(isUploadVisible(upload('succeeded', '2026-10-15T11:40:00Z'), Date.parse('2026-10-15T12:00:00Z'))).toBe(false);
  });

  it('keeps a failure for a day', () => {
    expect(isUploadVisible(upload('failed', '2026-10-14T13:00:00Z'), Date.parse('2026-10-15T12:00:00Z'))).toBe(true);
    expect(isUploadVisible(upload('failed', '2026-10-14T11:00:00Z'), Date.parse('2026-10-15T12:00:00Z'))).toBe(false);
  });
});
