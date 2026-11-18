import { describe, expect, it } from 'vitest';
import { guessTopic } from './guessTopic';

const places = {
  courses: [
    { id: 'c1', name: 'Fizik II', code: 'PHYS102', color: null },
    { id: 'c2', name: 'Termodinamik', code: null, color: null },
  ],
  topics: [
    { id: 't1', courseId: 'c1', title: 'Gauss Yasası', week: 3, position: 0 },
    { id: 't2', courseId: 'c2', title: 'Carnot Çevrimi', week: 4, position: 0 },
    { id: 't3', courseId: 'c2', title: 'Entropi', week: 5, position: 1 },
  ],
};

describe('guessTopic', () => {
  it('takes the topic whose title the line names, Turkish letters and endings aside', () => {
    expect(guessTopic('carnot cevrimi özeti', places, null)).toBe('t2');
    expect(guessTopic('Gauss yasasından 3 soru', places, null)).toBe('t1');
  });
  it('falls back to the note’s topic, else none', () => {
    expect(guessTopic('alışveriş listesi', places, 't3')).toBe('t3');
    expect(guessTopic('alışveriş listesi', places, null)).toBeNull();
  });
});
