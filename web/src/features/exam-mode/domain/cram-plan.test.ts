import { describe, expect, it } from 'vitest';
import { allocateProblems, buildCramPlan, interleave, type CramTopic } from './cram-plan';

const DONE = ['concept_note', 'quiz', 'feynman'] as const;

const topic = (over: Partial<CramTopic> & { id: string; title: string }): CramTopic => ({
  weekNumber: 1,
  position: 0,
  easeFactor: 2.5,
  repetitions: 1,
  nextReviewOn: null,
  completedSteps: [],
  recentFailures: 0,
  lastAccuracy: null,
  openMistakes: 0,
  ...over,
});

describe('buildCramPlan', () => {
  it('kalan adımları öğrencinin çalışma düzenine göre çıkarır', () => {
    const steps = (studyStyle: 'standard' | 'feynman' | 'simple') =>
      buildCramPlan({
        today: '2026-09-20',
        examDate: '2026-09-30',
        topics: [topic({ id: 'a', title: 'Yük', completedSteps: ['concept_note'] })],
        studyStyle,
      });
    const items = (plan: ReturnType<typeof steps>) => plan.days.flatMap((day) => day.items.map((item) => item.type));
    expect(items(steps('standard'))).toEqual(['quiz']);
    expect(items(steps('feynman'))).toEqual(['feynman', 'quiz']);
    // Studied is finished: what is left is one short review, not questions.
    const simple = steps('simple');
    expect(simple.readiness[0]?.isReview).toBe(true);
    expect(simple.days.flatMap((day) => day.items.map((item) => [item.type, item.targetCount]))).toEqual([['spaced_review', null]]);
  });

  it('eşit riskte izlence sırasına uyar, alfabeye değil', () => {
    const plan = buildCramPlan({
      today: '2026-09-25',
      examDate: '2026-09-30',
      topics: [
        topic({ id: 'late', title: 'Akı', weekNumber: 6 }),
        topic({ id: 'early', title: 'Yük', weekNumber: 2 }),
      ],
    });

    expect(plan.readiness.map((row) => row.id)).toEqual(['early', 'late']);
  });

  it('sıralamayı en zayıf konudan başlatır', () => {
    const plan = buildCramPlan({
      today: '2026-09-25',
      examDate: '2026-09-30',
      topics: [
        topic({ id: 'solid', title: 'Sağlam', completedSteps: [...DONE], easeFactor: 2.8 }),
        topic({ id: 'weak', title: 'Zayıf', easeFactor: 1.8, recentFailures: 2 }),
      ],
    });

    expect(plan.readiness.map((row) => row.id)).toEqual(['weak', 'solid']);
    expect(plan.readiness[0]?.mastery).toBe('weak');
    expect(plan.readiness[1]?.mastery).toBe('solid');
  });

  it('Aralıklı tekrar kapalıyken bitmiş konuya kısa tekrar koymaz, karışık sette tutar', () => {
    const input = {
      today: '2026-09-24',
      examDate: '2026-09-30',
      topics: [
        topic({ id: 'a', title: 'A', completedSteps: [...DONE] }),
        topic({ id: 'b', title: 'B', completedSteps: [...DONE] }),
      ],
    };
    const open = buildCramPlan(input);
    expect(open.days.flatMap((day) => day.items).map((item) => item.type)).toEqual(['spaced_review', 'spaced_review']);
    const closed = buildCramPlan({ ...input, reviewsOpen: false });
    expect(closed.days.flatMap((day) => day.items)).toEqual([]);
    expect(closed.mixedSets.length).toBeGreaterThan(0);
    expect(closed.notes.join(' ')).toContain('Aralıklı tekrar kapalı: 2 bitmiş konuya kısa tekrar konmadı, onlar yalnızca karışık setlerde.');
    // The day before the exam has no mixed set: the note does not claim one.
    const eve = buildCramPlan({ ...input, today: '2026-09-29', reviewsOpen: false });
    expect(eve.mixedSets).toEqual([]);
    expect(eve.notes).toContain('Aralıklı tekrar kapalı: 2 bitmiş konuya kısa tekrar konmadı.');
  });

  it('yarım kalan döngüyü sırasıyla tamamlatır', () => {
    const plan = buildCramPlan({
      today: '2026-09-25',
      examDate: '2026-09-30',
      topics: [topic({ id: 't', title: 'Entropi', completedSteps: ['concept_note'] })],
    });

    const steps = plan.days.flatMap((day) => day.items.map((item) => item.step));
    expect(steps).toEqual(['feynman', 'quiz']);
    const dates = plan.days.flatMap((day) => day.items.map((item) => item.dueDate));
    expect((dates[0] ?? '') <= (dates[1] ?? '')).toBe(true);
  });

  it('döngüsü biten konuya tek tür tekrar koyar: 5 soru', () => {
    const plan = buildCramPlan({
      today: '2026-09-25',
      examDate: '2026-09-29',
      topics: [
        topic({
          id: 't',
          title: 'Kafesler',
          completedSteps: [...DONE],
          easeFactor: 2.9,
          repetitions: 3,
        }),
      ],
    });

    const items = plan.days.flatMap((day) => day.items);
    expect(items.map((item) => [item.type, item.targetCount, item.estimatedMinutes])).toEqual([
      ['spaced_review', 5, 15],
    ]);
    expect(items[0]?.title).toBe('Tekrar: Kafesler — 5 soru');
    expect(plan.readiness[0]?.isReview).toBe(true);
  });
});

describe('soru dağılımı ve sıra', () => {
  it('her konuya en az iki soru verir, kalanı zayıflığa göre böler', () => {
    expect(allocateProblems([3, 2, 1], 12)).toEqual([5, 4, 3]);
    expect(allocateProblems([1, 1], 7)).toEqual([4, 3]);
    expect(allocateProblems([3, 3, 3, 3], 8)).toEqual([2, 2, 2, 2]);
  });

  it('aynı konuyu art arda vermez ve hep aynı sırayı üretir', () => {
    const order = interleave([5, 4, 3]);
    expect(order).toHaveLength(12);
    expect(order.some((topicIndex, i) => i > 0 && topicIndex === order[i - 1])).toBe(false);
    expect([0, 1, 2].map((t) => order.filter((x) => x === t).length)).toEqual([5, 4, 3]);
    expect(interleave([5, 4, 3])).toEqual(order);
  });
});
