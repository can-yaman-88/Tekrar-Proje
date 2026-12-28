import { describe, expect, it } from 'vitest';
import type { StudyStyle } from '@domain/study-style';
import { cardGroupsOf, relabelTask, TASK_GROUPS, taskGroupLabel, taskLabelOf, workMinutes } from './task.rules';

const t = (id: string, estimatedMinutes: number | null, parentTaskId: string | null = null) => ({
  id,
  parentTaskId,
  estimatedMinutes,
});

describe('workMinutes', () => {
  it('kapsayıcıyı adımlarıyla bir kez sayar', () => {
    expect(workMinutes([t('l', 55), t('c', 25, 'l'), t('f', 30, 'l'), t('q', 30)])).toBe(85);
  });

  it('adımlarının süresi yoksa kapsayıcının süresini sayar', () => {
    expect(workMinutes([t('m', 40), t('a', null, 'm'), t('b', null, 'm')])).toBe(40);
  });

  it('kapsayıcısı listede olmayan adım kendi süresiyle sayılır', () => {
    expect(workMinutes([t('f', 30, 'l')])).toBe(30);
  });
});

describe('etiketler', () => {
  const homework = { type: 'derivation' as const, source: 'homework' as const };
  const feynman = { type: 'feynman' as const, source: 'ai_weekly_plan' as const };

  it('ödev kartı yalnızca Ödev çipinde bulunur, türü ne olursa olsun', () => {
    expect([...cardGroupsOf(homework, [homework])]).toEqual(['homework']);
  });

  it('bir adımı ödev olan konsept kartı Ödev çipine düşmez', () => {
    const card = { type: 'concept_note' as const, source: 'ai_weekly_plan' as const };
    const groups = cardGroupsOf(card, [{ type: 'concept_note', source: 'homework' }]);
    expect(groups.has('homework')).toBe(false);
    expect(groups.has('concepts')).toBe(true);
  });

  it('öğrenme kartı hâlâ adımlarının etiketlerini taşır', () => {
    const groups = cardGroupsOf({ type: 'learning', source: 'ai_weekly_plan' }, [
      { type: 'concept_note', source: 'ai_weekly_plan' },
      feynman,
    ]);
    expect([...groups].sort()).toEqual(['concepts', 'feynman']);
  });

  it('kart, görev sayfası ve konu aynı kelimeyi kullanır', () => {
    expect(taskLabelOf(homework)).toBe('Ödev');
    expect(taskLabelOf(feynman)).toBe('Feynman');
  });

  it('etiketler öğrencinin çalışma düzenindeki adları taşır', () => {
    const words = (style: StudyStyle) => TASK_GROUPS.map((group) => taskGroupLabel(group, style));
    expect(words('feynman')).toEqual(['Concepts', 'Sınav', 'Feynman', 'Ödev']);
    expect(words('standard')).toEqual(['Çalışma', 'Soru', 'Anlatım', 'Ödev']);
    expect(taskLabelOf({ type: 'advanced_problems', source: 'manual' }, 'standard')).toBe('Zor sorular');
    // A review is a review in every style; homework stays homework.
    expect(taskLabelOf({ type: 'spaced_review', source: 'spaced_repetition' }, 'simple')).toBe('Tekrar');
    expect(taskLabelOf(homework, 'simple')).toBe('Ödev');
  });

  it('Ödev seçmek türü korur, ödev işaretini koyar', () => {
    expect(relabelTask(feynman, 'homework')).toEqual({ type: 'feynman', source: 'homework' });
  });

  it('ödevde başka etiket seçmek ödev işaretini kaldırır', () => {
    expect(relabelTask(homework, 'feynman')).toEqual({ type: 'derivation', source: 'manual' });
    expect(relabelTask(homework, 'quiz')).toEqual({ type: 'quiz', source: 'manual' });
  });

  it('etiket değişmeden kaydetmek türe dokunmaz', () => {
    expect(relabelTask({ type: 'learning', source: 'ai_weekly_plan' }, 'concepts')).toEqual({
      type: 'learning',
      source: 'ai_weekly_plan',
    });
    expect(relabelTask(homework, 'homework')).toEqual(homework);
  });
});
