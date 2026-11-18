import { describe, expect, it } from 'vitest';
import { SessionFormSchema } from './session.schema';

describe('SessionFormSchema', () => {
  const valid = {
    courseId: '123e4567-e89b-12d3-a456-426614174000',
    weekday: 1,
    startTime: '09:00',
    endTime: '10:50',
    isLab: false,
    location: '',
  };

  it('accepts a lab slot without a location', () => {
    const result = SessionFormSchema.safeParse({ ...valid, isLab: true });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.location).toBeNull();
  });

  it('refuses an end before the start', () => {
    const result = SessionFormSchema.safeParse({ ...valid, startTime: '10:50', endTime: '09:00' });
    expect(result.success).toBe(false);
  });

  it('refuses a malformed clock time', () => {
    const result = SessionFormSchema.safeParse({ ...valid, startTime: '9:00' });
    expect(result.success).toBe(false);
  });

  it('refuses a location past 80 chars', () => {
    const result = SessionFormSchema.safeParse({ ...valid, location: 'x'.repeat(81) });
    expect(result.success).toBe(false);
  });

  it('accepts weekdays 1-7 and refuses 0 and 8', () => {
    expect(SessionFormSchema.safeParse({ ...valid, weekday: 7 }).success).toBe(true);
    expect(SessionFormSchema.safeParse({ ...valid, weekday: 0 }).success).toBe(false);
    expect(SessionFormSchema.safeParse({ ...valid, weekday: 8 }).success).toBe(false);
  });
});
