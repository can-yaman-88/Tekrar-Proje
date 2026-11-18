import { describe, expect, it } from 'vitest';
import { letterOf, scoreHint } from './mixed-set';

describe('karışık set', () => {
  it('konunun harfini yönergeden okur', () => {
    expect(letterOf({ instructions: 'Karışık setin B konusu: 2, 5, 7. sorular.' })).toBe('B');
    expect(letterOf({ instructions: 'Eski biçimde yazılmış bir yönerge' })).toBeNull();
    expect(letterOf({ instructions: null })).toBeNull();
  });

  it('puanın konuya ne yapacağını söyler', () => {
    expect(scoreHint(null, 3)).toEqual({ text: 'Kaç doğru yaptın?', tone: 'muted' });
    expect(scoreHint(1, 3).tone).toBe('danger');
    expect(scoreHint(2, 3).tone).toBe('muted');
    expect(scoreHint(3, 3).tone).toBe('success');
  });
});
