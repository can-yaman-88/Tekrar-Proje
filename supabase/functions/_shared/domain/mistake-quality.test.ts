import { assertEquals } from 'jsr:@std/assert@1';
import { isVagueMistakeText, mistakeCardGate } from './mistake-quality.ts';

Deno.test('a difficulty is vague, a mistake is concrete', () => {
  // Vague: what was hard, not what went wrong.
  assertEquals(isVagueMistakeText('İntegralde zorlandım'), true);
  assertEquals(isVagueMistakeText("Carnot'ta takıldım"), true);
  assertEquals(isVagueMistakeText('integral kısmında zorlandım', 'İntegral'), true);
  assertEquals(isVagueMistakeText('İntegral', 'İntegral'), true);
  assertEquals(isVagueMistakeText('İntegral'), true);
  assertEquals(isVagueMistakeText('Carnot seti: takıldım'), true);
  assertEquals(isVagueMistakeText('Kafes sistemi: isabet 4/10'), true);
  assertEquals(isVagueMistakeText('türev sorularında takıldım'), true);
  // Concrete: a concept, formula, direction, sign or operation that went wrong.
  assertEquals(isVagueMistakeText('birim çevirirken paydayı ters alıyorum'), false);
  assertEquals(isVagueMistakeText('Gauss yüzeyinde açıyı kosinüs yerine sinüs aldım'), false);
  assertEquals(isVagueMistakeText("kısmi integralde u'yu yanlış seçtim"), false);
  assertEquals(isVagueMistakeText('sınırları değiştirmeyi unuttum'), false);
  assertEquals(isVagueMistakeText('molde takıldım, birim çevirirken paydayı ters aldım', 'Mol'), false);
  assertEquals(isVagueMistakeText('akının işaretini tersine yazdım'), false);
  assertEquals(isVagueMistakeText('Q = mcΔT yazdım ama faz değişimi vardı'), false);
});

Deno.test('mistakeCardGate: a vague sentence needs its correction to make a card', () => {
  assertEquals(mistakeCardGate({ body: 'İntegralde zorlandım', concept: null, correction: null }), 'vague');
  assertEquals(mistakeCardGate({ body: 'İntegralde zorlandım', concept: null, correction: 'LIATE: u önce ln x' }), 'ok');
  assertEquals(mistakeCardGate({ body: 'paydayı ters aldım', concept: 'Birim', correction: null }), 'ok');
  assertEquals(mistakeCardGate({ body: 'İntegralde zorlandım', concept: null, correction: '  ' }), 'vague');
});
