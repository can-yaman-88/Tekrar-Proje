import type { NoteReviewItem } from '@contracts/note-coach.contract';
import { describe, expect, it } from 'vitest';
import { applyReview } from './review';

const BODY = '# Carnot\n\nVerim $T_C/T_H$.\n\nKelvin kullanılır.';
const item = (id: string, index: number, text: string, verdict: NoteReviewItem['verdict'], suggestion: string | null): NoteReviewItem => ({
  id,
  verdict,
  comment: 'neden',
  block: { index, text },
  suggestion,
});

describe('applyReview', () => {
  it('rewrites a block, adds the missing text after one, and leaves a changed block alone', () => {
    const result = applyReview(BODY, [
      item('r1', 1, 'Verim $T_C/T_H$.', 'wrong', 'Verim $1 - T_C/T_H$.'),
      item('r2', 2, 'Kelvin kullanılır.', 'missing', 'Celsius yanlış sonuç verir.'),
      item('r3', 0, '# Carnot çevrimi', 'unclear', '# Carnot Çevrimi'),
      item('r4', 2, 'Kelvin kullanılır.', 'unclear', null),
    ]);
    expect(result.body).toBe('# Carnot\n\nVerim $1 - T_C/T_H$.\n\nKelvin kullanılır.\n\nCelsius yanlış sonuç verir.');
    expect(result.applied).toEqual(['r1', 'r2']);
    expect(result.skipped).toEqual(['r3']);
  });

  it('two remarks on one block apply one after another', () => {
    const result = applyReview(BODY, [
      item('r1', 2, 'Kelvin kullanılır.', 'unclear', 'Sıcaklıklar Kelvin cinsinden yazılır.'),
      item('r2', 2, 'Kelvin kullanılır.', 'missing', 'Celsius yanlış sonuç verir.'),
    ]);
    expect(result.body.endsWith('Sıcaklıklar Kelvin cinsinden yazılır.\n\nCelsius yanlış sonuç verir.')).toBe(true);
    expect(result.applied).toEqual(['r1', 'r2']);
  });
});
