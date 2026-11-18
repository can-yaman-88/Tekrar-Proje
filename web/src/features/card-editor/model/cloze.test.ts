import { describe, expect, it } from 'vitest';
import { wrapCloze } from './cloze';

describe('wrapCloze', () => {
  it('makes the selection the next blank, the caret after it', () => {
    expect(wrapCloze('Akı kapalı yüzeyden geçer', 4, 10)).toEqual({ text: 'Akı {{c1::kapalı}} yüzeyden geçer', caret: 18 });
    expect(wrapCloze('{{c1::a}} b', 10, 11).text).toBe('{{c1::a}} {{c2::b}}');
  });
  it('or the same number as the last one, asked together', () => {
    expect(wrapCloze('{{c1::a}} b', 10, 11, true).text).toBe('{{c1::a}} {{c1::b}}');
  });
  it('an empty selection leaves a blank to fill in', () => {
    expect(wrapCloze('x ', 2, 2).text).toBe('x {{c1::…}}');
  });
});
