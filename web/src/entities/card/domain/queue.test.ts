import { describe, expect, it } from 'vitest';
import type { Card, CardReview, CardSchedule } from './card';
import { newSchedule } from './fsrs';
import { buildQueue, introducedOn, queueMinutes } from './queue';

const NOW = new Date('2026-10-19T10:00:00');
const TODAY = '2026-10-19';
const TOPIC_A = 'a0000000-0000-4000-8000-000000000001';
const TOPIC_B = 'a0000000-0000-4000-8000-000000000002';

let made = 0;
function card(over: Omit<Partial<Card>, 'schedule'> & { schedule?: Partial<CardSchedule> } = {}): Card {
  made++;
  const { schedule, ...rest } = over;
  return {
    id: `c${made}`,
    topicId: TOPIC_A,
    courseId: null,
    kind: 'basic',
    cardType: null,
    studentNote: null,
    front: `Soru ${made}`,
    back: 'Cevap',
    extra: null,
    clozeIndex: null,
    groupId: null,
    imagePath: null,
    imageMasks: null,
    maskIndex: null,
    source: 'manual',
    mistakeId: null,
    attachmentId: null,
    messageId: null,
    status: 'active',
    schedule: { ...newSchedule(new Date('2026-10-01T00:00:00')), ...schedule },
    createdAt: `2026-10-01T00:00:${String(made).padStart(2, '0')}Z`,
    topicTitle: null,
    topicWeek: null,
    courseLabel: null,
    ...rest,
  };
}

/** A learned card last seen `daysAgo` days ago, due `dueIn` days from now. */
const learned = (daysAgo: number, dueIn: number, over: Omit<Partial<Card>, 'schedule'> = {}) =>
  card({
    ...over,
    schedule: {
      state: 2,
      stability: Math.max(1, daysAgo + dueIn),
      difficulty: 5,
      reps: 4,
      lastReview: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
      due: new Date(NOW.getTime() + dueIn * 86_400_000).toISOString(),
      scheduledDays: daysAgo + dueIn,
    },
  });

describe('buildQueue', () => {
  it('learning first, then three reviews to one new card, within the allowance', () => {
    const learning = card({ schedule: { state: 1, reps: 1, due: new Date(NOW.getTime() - 60_000).toISOString(), lastReview: NOW.toISOString() } });
    const reviews = [learned(5, -1), learned(3, 0), learned(10, -2), learned(4, -1)];
    const fresh = [card(), card(), card()];
    const later = learned(1, 5);
    const queue = buildQueue({ cards: [...fresh, later, ...reviews, learning], now: NOW, today: TODAY, newPerDay: 5, introducedToday: 3, boosts: [] });
    expect(queue.items[0]?.card.id).toBe(learning.id);
    expect(queue.items.map((item) => item.reason)).toEqual(['learning', 'review', 'review', 'review', 'new', 'review', 'new']);
    expect(queue.counts).toEqual({ learning: 1, review: 4, exam: 0, new: 2 });
    expect(queue.newWaiting).toBe(1);
    expect(queue.items.some((item) => item.card.id === later.id)).toBe(false);
  });

  it('drafts and suspended cards are never asked', () => {
    const queue = buildQueue({
      cards: [card({ status: 'draft' }), card({ status: 'suspended' }), learned(3, -1, { status: 'suspended' })],
      now: NOW,
      today: TODAY,
      newPerDay: 10,
      introducedToday: 0,
      boosts: [],
    });
    expect(queue.items).toEqual([]);
  });

  it('an exam within a week brings its fading cards forward, and only its topics', () => {
    const exam = { examId: 'e1', title: 'Vize 1', examDate: '2026-10-23', topicIds: [TOPIC_A] };
    // Due after the exam, but with little stability: by the exam day it will have faded.
    const fading = card({
      topicId: TOPIC_A,
      schedule: { state: 2, stability: 2, difficulty: 7, reps: 3, lastReview: new Date(NOW.getTime() - 86_400_000).toISOString(), due: new Date(NOW.getTime() + 10 * 86_400_000).toISOString() },
    });
    const solid = card({
      topicId: TOPIC_A,
      schedule: { state: 2, stability: 400, difficulty: 3, reps: 8, lastReview: NOW.toISOString(), due: new Date(NOW.getTime() + 300 * 86_400_000).toISOString() },
    });
    const otherTopic = card({ ...fading, id: 'other', topicId: TOPIC_B });
    const queue = buildQueue({ cards: [fading, solid, otherTopic], now: NOW, today: TODAY, newPerDay: 0, introducedToday: 0, boosts: [exam] });
    expect(queue.items.map((item) => [item.card.id, item.reason, item.exam?.examId ?? null])).toEqual([[fading.id, 'exam', 'e1']]);
  });

  it('filters by topic, course or exam', () => {
    const a = learned(3, -1, { topicId: TOPIC_A, courseId: 'k1' });
    const b = learned(3, -1, { topicId: TOPIC_B, courseId: 'k2' });
    const base = { cards: [a, b], now: NOW, today: TODAY, newPerDay: 0, introducedToday: 0 };
    expect(buildQueue({ ...base, boosts: [], filter: { topicId: TOPIC_B } }).items.map((item) => item.card.id)).toEqual([b.id]);
    expect(buildQueue({ ...base, boosts: [], filter: { courseId: 'k1' } }).items.map((item) => item.card.id)).toEqual([a.id]);
    const far = { examId: 'e9', title: 'Final', examDate: '2026-12-20', topicIds: [TOPIC_B] };
    expect(buildQueue({ ...base, boosts: [far], filter: { examId: 'e9' } }).items.map((item) => item.card.id)).toEqual([b.id]);
  });
});

describe('the day', () => {
  const review = (over: Partial<CardReview>): CardReview => ({
    cardId: 'c',
    topicId: null,
    rating: 3,
    reviewedOn: TODAY,
    reviewedAt: NOW.toISOString(),
    durationMs: null,
    stateBefore: 2,
    ...over,
  });

  it('counts each new card introduced today once', () => {
    expect(
      introducedOn(
        [review({ cardId: 'a', stateBefore: 0 }), review({ cardId: 'a', stateBefore: 1 }), review({ cardId: 'b', stateBefore: 0 }), review({ cardId: 'c', stateBefore: 0, reviewedOn: '2026-10-18' })],
        TODAY,
      ),
    ).toBe(2);
  });

  it('times a queue by rule: 35 s for a method or a twin, 20 s for the rest, whole minutes up', () => {
    const items = (types: (Card['cardType'])[]) => types.map((cardType) => ({ card: card({ cardType }) }));
    expect(queueMinutes([])).toBe(0);
    expect(queueMinutes(items([null]))).toBe(1);
    expect(queueMinutes(items(['first_step', 'quiz_variant', 'trap_correction', 'sanity_check', 'cloze_boundary']))).toBe(3);
    expect(queueMinutes(items(Array.from({ length: 24 }, () => null)))).toBe(8);
  });

  it('a topic resting today keeps its due and new cards for tomorrow, but not its learning steps', () => {
    const due = card({ schedule: { state: 2, due: '2026-10-19T08:00:00', stability: 5, lastReview: '2026-10-14T08:00:00' } });
    const fresh = card({});
    const stepping = card({ schedule: { state: 1, due: '2026-10-19T09:59:00', stability: 0.5, lastReview: '2026-10-19T09:50:00' } });
    const other = card({ topicId: TOPIC_B, schedule: { state: 2, due: '2026-10-19T08:00:00', stability: 5, lastReview: '2026-10-14T08:00:00' } });
    const input = { cards: [due, fresh, stepping, other], now: NOW, today: TODAY, newPerDay: 10, introducedToday: 0, boosts: [] };
    const queue = buildQueue({ ...input, rested: new Set([TOPIC_A]) });
    expect(queue.items.map((item) => item.card.id)).toEqual([stepping.id, other.id]);
    expect(queue.rested).toEqual({ cards: 2, topicIds: [TOPIC_A] });
    // The topic's own session asks them all.
    const own = buildQueue({ ...input, rested: new Set([TOPIC_A]), filter: { topicId: TOPIC_A } });
    expect(own.items.map((item) => item.card.id).sort()).toEqual([due.id, fresh.id, stepping.id].sort());
    expect(own.rested.cards).toBe(0);
  });
});
