import { describe, expect, it } from 'vitest';
import { TaskEditSchema } from './task-edit.schema';

const base = {
  label: 'quiz' as const,
  instructions: '',
  dueDate: '2026-10-20',
  startsOn: '',
  targetCount: '',
  completedCount: '0',
  estimatedMinutes: '45',
};

describe('görev düzenleme şeması', () => {
  it('boş alanları "belirtilmemiş" olarak okur', () => {
    const parsed = TaskEditSchema.parse(base);
    expect(parsed).toMatchObject({ instructions: null, startsOn: null, targetCount: null, estimatedMinutes: 45 });
  });

  it('başlama günü teslimden sonra olamaz', () => {
    const result = TaskEditSchema.safeParse({ ...base, startsOn: '2026-10-21' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['startsOn']);
  });

  it('süre 600 dakikayı aşamaz', () => {
    expect(TaskEditSchema.safeParse({ ...base, estimatedMinutes: '601' }).success).toBe(false);
  });

  it('Ödev de seçilebilen bir etikettir', () => {
    expect(TaskEditSchema.parse({ ...base, label: 'homework' }).label).toBe('homework');
  });
});
