import { assertEquals } from 'jsr:@std/assert@1';
import { clozeMarks, toCardCloze } from './note-cloze.ts';

Deno.test('blanks are read outside code and formulas; a blank may hold a formula', () => {
  const text = 'Verim {{$1 - T_C/T_H$}} olur, `{{kod}}` ve $x^{{2}}$ değil; {{c3::Kelvin::birim}} kullanılır.';
  assertEquals(
    clozeMarks(text).map((mark) => [mark.answer, mark.number]),
    [
      ['$1 - T_C/T_H$', null],
      ['Kelvin', 3],
    ],
  );
  assertEquals(clozeMarks('{{ }} {{}}'), []);
});

Deno.test('a block with blanks becomes a cloze card, numbers kept where written', () => {
  assertEquals(toCardCloze('{{Carnot}} çevriminde {{c1::verim}} ve {{sıcaklık::ipucu}}'), '{{c2::Carnot}} çevriminde {{c1::verim}} ve {{c3::sıcaklık::ipucu}}');
  assertEquals(toCardCloze('boşluksuz'), 'boşluksuz');
});
