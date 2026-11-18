import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { noteForPrompt, noteSections, sectionOf } from './notes.ts';

const NOTE = [
  'Giriş satırı [[topic:d1c00000-0000-4000-8000-000000000001|Gauss Yasası]] ile.',
  '',
  '# Verim',
  'Verim $\\eta = 1 - T_C/T_H$.',
  '## Örnek',
  'Bir örnek.',
  '# Entropi',
  'Entropi artar.',
].join('\n');

Deno.test('a note cut at its headings; a heading section runs to the next one as high', () => {
  assertEquals(noteSections(NOTE).map((section) => section.heading), [null, 'Verim', 'Örnek', 'Entropi']);
  assertEquals(sectionOf(NOTE, 'verim'), '# Verim\nVerim $\\eta = 1 - T_C/T_H$.\n## Örnek\nBir örnek.');
  assertEquals(sectionOf(NOTE, 'Yok'), null);
});

Deno.test('the model reads row links as names, one section when asked', () => {
  const whole = noteForPrompt(NOTE, { max: 10_000 });
  assert(whole.text.includes('Giriş satırı Gauss Yasası ile.'));
  assertFalse(whole.text.includes('d1c00000'));
  const one = noteForPrompt(NOTE, { heading: 'Entropi', max: 10_000 });
  assertEquals(one.text, '# Entropi\nEntropi artar.');
  const missing = noteForPrompt(NOTE, { heading: 'Yok', max: 10_000 });
  assert(missing.missingHeading);
});

Deno.test('a long note keeps whole sections in order and names the ones left out', () => {
  const long = ['# Bir', 'a'.repeat(600), '# İki', 'b'.repeat(600), '# Üç', 'c'.repeat(600)].join('\n');
  const { text } = noteForPrompt(long, { max: 1_700 });
  assert(text.startsWith('# Bir'));
  assert(text.includes('# İki'));
  assertFalse(text.includes('ccc'));
  assert(text.includes('okunmayan bölümler: "Üç"'));
});
