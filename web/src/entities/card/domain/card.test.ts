import { describe, expect, it } from 'vitest';
import { cardAnswer, cardQuestion, cardTypeLabel, intervalLabel, isLeech, lapsesAfter, percent } from './card';
import { fromFsrsCard, newSchedule, previewSchedule, retrievability, toFsrsCard } from './fsrs';
import { byDay, byTopic, recallOf, streak, tally } from './stats';

const NOW = new Date('2026-10-19T10:00:00Z');

describe('FSRS', () => {
  it('a new card: Tekrar comes back in minutes, Kolay goes out for days', () => {
    const preview = previewSchedule(newSchedule(NOW), NOW);
    expect(preview[1].state).toBe(1);
    expect(new Date(preview[1].due).getTime() - NOW.getTime()).toBeLessThanOrEqual(10 * 60_000);
    expect(preview[4].state).toBe(2);
    expect(new Date(preview[4].due).getTime() - NOW.getTime()).toBeGreaterThanOrEqual(86_400_000);
    for (const rating of [1, 2, 3, 4] as const) expect(preview[rating].reps).toBe(1);
  });

  it('a learned card forgotten counts a lapse; recalled, it goes further than before', () => {
    const known = { ...newSchedule(NOW), state: 2 as const, stability: 10, difficulty: 5, reps: 5, scheduledDays: 10, lastReview: new Date(NOW.getTime() - 10 * 86_400_000).toISOString(), due: NOW.toISOString() };
    const preview = previewSchedule(known, NOW);
    expect(preview[1].lapses).toBe(1);
    expect(preview[1].state).toBe(3);
    expect(preview[3].scheduledDays).toBeGreaterThan(10);
    expect(retrievability(known, NOW)).toBeGreaterThan(0.85);
    expect(retrievability(known, NOW)).toBeLessThan(0.95);
    expect(retrievability(newSchedule(NOW), NOW)).toBe(0);
  });

  it('a schedule survives the trip to ts-fsrs and back', () => {
    const schedule = { ...newSchedule(NOW), state: 2 as const, stability: 3.2, difficulty: 6.1, reps: 3, lapses: 1, scheduledDays: 4, lastReview: NOW.toISOString() };
    expect(fromFsrsCard(toFsrsCard(schedule))).toEqual(schedule);
  });
});

describe('card text', () => {
  const base = { front: '', back: '', clozeIndex: null, imageMasks: null, maskIndex: null };
  it('cloze: the asked blank hidden, its answer given', () => {
    const cloze = { ...base, kind: 'cloze' as const, front: 'Akı {{c1::kapalı}} yüzeyden {{c2::geçer}}.', clozeIndex: 2 };
    expect(cardQuestion(cloze)).toBe('Akı kapalı yüzeyden […].');
    expect(cardAnswer(cloze)).toBe('geçer');
  });
  it('cloze inside a formula: the box asked, the answer a formula of its own', () => {
    const cloze = { ...base, kind: 'cloze' as const, front: '$\\Phi = {{c1::Q/\\varepsilon_0}}$', clozeIndex: 1 };
    expect(cardQuestion(cloze)).toBe('$\\Phi = \\boxed{\\,\\ldots\\,}$');
    expect(cardAnswer(cloze)).toBe('$Q/\\varepsilon_0$');
  });
  it('photo: the part asked, by its name', () => {
    const photo = { ...base, kind: 'image' as const, imageMasks: [{ x: 0, y: 0, w: 0.1, h: 0.1, label: 'sol karıncık' }], maskIndex: 0 };
    expect(cardQuestion(photo)).toBe('Fotoğraf: sol karıncık');
    expect(cardAnswer(photo)).toBe('sol karıncık');
  });
  it('intervals as the buttons say them', () => {
    expect(intervalLabel(30_000)).toBe('1 dk');
    expect(intervalLabel(10 * 60_000)).toBe('10 dk');
    expect(intervalLabel(5 * 3_600_000)).toBe('5 sa');
    expect(intervalLabel(3 * 86_400_000)).toBe('3 gün');
    expect(intervalLabel(90 * 86_400_000)).toBe('3 ay');
    expect(percent(87, 100)).toBe('%87');
    expect(percent(1, 0)).toBe('—');
  });
  it('a card failed three times is a leech', () => {
    const schedule = newSchedule(NOW);
    expect(isLeech({ schedule: { ...schedule, lapses: 2 } })).toBe(false);
    expect(isLeech({ schedule: { ...schedule, lapses: 3 } })).toBe(true);
  });

  it('a lapse: "Tekrar" on a card already met, once a day — the server\'s rule, on screen', () => {
    const fresh = { schedule: newSchedule(NOW) };
    const met = { schedule: { ...newSchedule(NOW), state: 2 as const, lapses: 2 } };
    expect(lapsesAfter(fresh, 1, false)).toBe(0);
    expect(lapsesAfter(met, 1, false)).toBe(3);
    expect(lapsesAfter(met, 1, true)).toBe(2);
    expect(lapsesAfter(met, 3, false)).toBe(2);
  });

  it('an engineering card wears its type; a plain one nothing', () => {
    expect(cardTypeLabel({ cardType: 'first_step' })).toBe('İlk Adım');
    expect(cardTypeLabel({ cardType: null })).toBeNull();
  });
});

describe('stats', () => {
  const review = (over: Partial<Parameters<typeof tally>[0][number]>) => ({
    cardId: 'c',
    topicId: 't1' as string | null,
    rating: 3 as 1 | 2 | 3 | 4,
    reviewedOn: '2026-10-19',
    reviewedAt: NOW.toISOString(),
    durationMs: null,
    stateBefore: 2 as 0 | 1 | 2 | 3,
    ...over,
  });
  const history = [
    review({ rating: 1 }),
    review({ rating: 3 }),
    review({ rating: 2, topicId: 't2' }),
    review({ rating: 1, stateBefore: 0, reviewedOn: '2026-10-18' }),
    review({ rating: 4, stateBefore: 1, reviewedOn: '2026-10-17' }),
  ];
  it('recall counts learned cards only; Tekrar is the only miss', () => {
    const total = tally(history);
    expect(total).toEqual({ answers: 5, learned: 3, recalled: 2, introduced: 1 });
    expect(recallOf(total)).toBeCloseTo(2 / 3);
    expect(recallOf(tally([]))).toBeNull();
    expect(byTopic(history).get('t2')?.recalled).toBe(1);
  });
  it('days in a row, and the days without answers', () => {
    expect(streak(history, '2026-10-19')).toBe(3);
    expect(streak(history, '2026-10-20')).toBe(3);
    expect(streak(history, '2026-10-21')).toBe(0);
    expect(byDay(history, '2026-10-16', '2026-10-19').map((day) => day.tally.answers)).toEqual([0, 1, 1, 3]);
  });
});
