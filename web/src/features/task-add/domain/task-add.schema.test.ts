import { describe, expect, it } from 'vitest';
import { TaskAddSchema } from './task-add.schema';

const values = { title: 'Ödev 3', courseId: 'c1', topicId: '', group: 'homework' as const, dueDate: '2026-12-30', minutes: '90' };

describe('TaskAddSchema', () => {
  it('konusuz görevi ve süresiz görevi kabul eder', () => {
    expect(TaskAddSchema.parse(values).minutes).toBe(90);
    expect(TaskAddSchema.parse({ ...values, minutes: ' ' }).minutes).toBeNull();
  });

  it.each([
    ['adsız', { title: ' ' }],
    ['derssiz', { courseId: '' }],
    ['günsüz', { dueDate: '' }],
    ['çok kısa', { minutes: '3' }],
    ['çok uzun', { minutes: '900' }],
    ['sayı olmayan süre', { minutes: 'bir saat' }],
  ])('%s görevi geri çevirir', (_name, change) => {
    expect(TaskAddSchema.safeParse({ ...values, ...change }).success).toBe(false);
  });
});
