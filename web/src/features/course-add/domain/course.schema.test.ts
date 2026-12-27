import { describe, expect, it } from 'vitest';
import { CourseFormSchema, nextCourseColor } from './course.schema';

describe('CourseFormSchema', () => {
  it('boş kodu yok sayar, adı düzeltir', () => {
    expect(CourseFormSchema.parse({ name: '  Statik ', code: ' ', colorHex: '#0F8B8D' })).toEqual({ name: 'Statik', code: null, colorHex: '#0F8B8D' });
    expect(CourseFormSchema.parse({ name: 'Statik', code: 'ME  201', colorHex: '#0F8B8D' }).code).toBe('ME 201');
  });

  it('adsız dersi ve uzun kodu geçirmez', () => {
    expect(CourseFormSchema.safeParse({ name: ' ', code: '', colorHex: '#0F8B8D' }).success).toBe(false);
    expect(CourseFormSchema.safeParse({ name: 'Statik', code: 'x'.repeat(21), colorHex: '#0F8B8D' }).success).toBe(false);
  });
});

describe('nextCourseColor', () => {
  it('en az kullanılan rengi verir', () => {
    expect(nextCourseColor(['#111111', '#222222', '#333333'], [])).toBe('#111111');
    expect(nextCourseColor(['#111111', '#222222', '#333333'], ['#111111', '#222222'])).toBe('#333333');
    expect(nextCourseColor(['#AAAAAA', '#BBBBBB'], ['#aaaaaa', '#bbbbbb', '#bbbbbb'])).toBe('#AAAAAA');
  });
});
