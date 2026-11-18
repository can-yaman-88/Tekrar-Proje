import { describe, expect, it } from 'vitest';
import { activeTrigger, replaceTrigger } from './trigger';

describe('activeTrigger', () => {
  it('reads @ and # after a space, with spaces in the query', () => {
    expect(activeTrigger('Bak @carnot cev', 15)).toEqual({ trigger: '@', query: 'carnot cev', start: 4 });
    expect(activeTrigger('#odev', 5)).toEqual({ trigger: '#', query: 'odev', start: 0 });
  });

  it('ignores an @ inside a word, a line break and a finished reference', () => {
    expect(activeTrigger('mail@okul.edu', 13)).toBeNull();
    expect(activeTrigger('@konu\nyeni satır', 15)).toBeNull();
    expect(activeTrigger('@konu  sonra', 12)).toBeNull();
  });

  it('reads / only as the first character', () => {
    expect(activeTrigger('/vize', 5)).toEqual({ trigger: '/', query: 'vize', start: 0 });
    expect(activeTrigger('a/b', 3)).toBeNull();
    expect(activeTrigger('/vize planı', 11)).toBeNull();
  });
});

describe('replaceTrigger', () => {
  it('puts the label where the reference was typed', () => {
    const text = 'Bana @car ile ilgili';
    const active = activeTrigger(text, 9)!;
    expect(replaceTrigger(text, active, 9, 'Carnot Çevrimi ')).toEqual({ text: 'Bana Carnot Çevrimi  ile ilgili', caret: 20 });
  });
});
