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

  it('accepts a course-less training block when title is provided and rejects without title', () => {
    const ok = SessionFormSchema.safeParse({
      courseId: '',
      title: 'Spor salonu',
      kind: 'training',
      weekday: 3,
      startTime: '18:00',
      endTime: '19:30',
      attend: true,
      location: '',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.courseId).toBeNull();
      expect(ok.data.kind).toBe('training');
      expect(ok.data.attend).toBe(true);
    }

    const missing = SessionFormSchema.safeParse({
      courseId: '',
      title: '',
      kind: 'work',
      weekday: 3,
      startTime: '18:00',
      endTime: '19:30',
      location: '',
    });
    expect(missing.success).toBe(false);
  });

  it('accepts attend:false and checks validFrom <= validUntil', () => {
    const ok = SessionFormSchema.safeParse({
      ...valid,
      attend: false,
      validFrom: '2026-09-14',
      validUntil: '2026-12-25',
    });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.attend).toBe(false);

    const bad = SessionFormSchema.safeParse({
      ...valid,
      validFrom: '2026-12-25',
      validUntil: '2026-09-14',
    });
    expect(bad.success).toBe(false);
  });
});
