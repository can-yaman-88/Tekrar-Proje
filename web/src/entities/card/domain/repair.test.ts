import { describe, expect, it } from 'vitest';
import type { Card } from './card';
import { newSchedule } from './fsrs';
import { repairedCard } from './repair';

const base: Card = {
  id: 'old',
  topicId: 't',
  courseId: 'c',
  kind: 'cloze',
  cardType: null,
  studentNote: 'benim notum',
  front: '{{c1::a}} {{c2::b}}',
  back: '',
  extra: null,
  clozeIndex: 2,
  groupId: 'g',
  imagePath: null,
  imageMasks: null,
  maskIndex: null,
  source: 'quiz',
  mistakeId: null,
  attachmentId: null,
  messageId: 'm',
  status: 'suspended',
  schedule: { ...newSchedule(new Date('2026-10-01T00:00:00Z')), state: 2, reps: 9, lapses: 4 },
  createdAt: '2026-10-01T00:00:00Z',
  topicTitle: 'Konu',
  topicWeek: 3,
  courseLabel: 'FİZ',
};

describe('repairedCard', () => {
  it('takes the new words on the old place, with a fresh schedule, back in the queue', () => {
    const card = repairedCard(base, { cardType: 'quiz_variant', kind: 'basic', front: 'Soru?', back: 'Cevap', extra: null }, 'old', new Date('2026-10-20T10:00:00Z'));
    expect(card).toMatchObject({ id: 'old', kind: 'basic', cardType: 'quiz_variant', clozeIndex: null, groupId: null, status: 'active', source: 'quiz', topicTitle: 'Konu', studentNote: 'benim notum' });
    expect(card.schedule).toMatchObject({ state: 0, reps: 0, lapses: 0 });
  });

  it('a boundary card is a cloze of its own', () => {
    const card = repairedCard(base, { cardType: 'cloze_boundary', kind: 'cloze', front: '{{c1::x}} koşulu', back: '', extra: null }, 'new', new Date());
    expect([card.id, card.clozeIndex, card.groupId]).toEqual(['new', 1, null]);
  });
});
