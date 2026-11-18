import { assertEquals } from 'jsr:@std/assert@1';
import type { EngineeringCardsDraft } from '../contracts/cards.contract.ts';
import { cleanEngineeringCard, draftsFor, mistakesPrompt, quizPrompt, repairPrompt, stripChoices } from './engineering.ts';

type Draft = EngineeringCardsDraft['cards'][number];
const draft = (over: Partial<Draft>): Draft => ({
  ref: 'H1',
  eligible: true,
  cardType: 'trap_correction',
  front: 'Bir kenarı 2 cm olan küpün hacmini m³ cinsinden yaz.',
  back: '**Doğru kural:** cm → m için 10⁻² ile çarp, küpte (10⁻²)³. **Neden:** birim de küplenir.',
  extra: null,
  ...over,
});

Deno.test('stripChoices: options go, the question and its parts stay', () => {
  assertEquals(stripChoices('Bir cisim 2 s düşer. Hızı nedir?\nA) 10 m/s\nB) 20 m/s\nC) 30 m/s\nD) 40 m/s'), 'Bir cisim 2 s düşer. Hızı nedir?');
  assertEquals(stripChoices('Hız nedir? A) 10 B) 20 C) 30'), 'Hız nedir?');
  assertEquals(stripChoices('Şıklar:\n(A) 1\n(B) 2\nSoru burada'), 'Soru burada');
  // A question's own parts are not options.
  assertEquals(stripChoices('a) hızı bul\nb) ivmeyi bul'), 'a) hızı bul\nb) ivmeyi bul');
});

Deno.test('a quiz twin never keeps its options, nor a question that needs them', () => {
  const twin = cleanEngineeringCard(
    draft({ ref: 'Q1', cardType: 'quiz_variant', front: '3 s serbest düşen cismin hızı?\nA) 10\nB) 30', back: '$v = gt = 30$ m/s' }),
    { allowed: ['quiz_variant', 'first_step'] },
  );
  assertEquals(twin?.front, '3 s serbest düşen cismin hızı?');
  assertEquals(twin?.kind, 'basic');
  assertEquals(
    cleanEngineeringCard(draft({ ref: 'Q1', cardType: 'quiz_variant', front: 'Aşağıdakilerden hangisi doğrudur?', back: 'B' }), {
      allowed: ['quiz_variant', 'first_step'],
    }),
    null,
  );
  // A type the quiz may not make becomes its twin.
  assertEquals(
    cleanEngineeringCard(draft({ ref: 'Q1', cardType: 'trap_correction' }), { allowed: ['quiz_variant', 'first_step'] })?.cardType,
    'quiz_variant',
  );
});

Deno.test('the student\'s complaint is never the question, a topic\'s name never the answer', () => {
  const rules = { allowed: ['trap_correction', 'cloze_boundary'] as const, studentSentence: 'İntegralde zorlandım ve sınırları unuttum', notAnswers: ['İntegral', 'Belirli integral'] };
  assertEquals(cleanEngineeringCard(draft({ front: 'İntegralde zorlandım ve sınırları unuttum.' }), { ...rules, allowed: [...rules.allowed] }), null);
  assertEquals(cleanEngineeringCard(draft({ back: 'İntegral' }), { ...rules, allowed: [...rules.allowed] }), null);
  assertEquals(cleanEngineeringCard(draft({}), { ...rules, allowed: [...rules.allowed] })?.cardType, 'trap_correction');
  // Judged vague: nothing.
  assertEquals(cleanEngineeringCard(draft({ eligible: false }), { allowed: ['trap_correction'] }), null);
});

Deno.test('a boundary card has one blank that does not cut a formula', () => {
  const rules = { allowed: ['trap_correction', 'cloze_boundary'] as ('trap_correction' | 'cloze_boundary')[] };
  const card = cleanEngineeringCard(
    draft({ cardType: 'cloze_boundary', front: '{{c1::Sürtünmesiz}} ortamda {{c2::mekanik enerji}} korunur.', back: '**Sağlanmazsa:** ısıya gider.' }),
    rules,
  );
  assertEquals(card?.kind, 'cloze');
  assertEquals(card?.front, '{{c1::Sürtünmesiz}} ortamda {{c1::mekanik enerji}} korunur.');
  assertEquals(cleanEngineeringCard(draft({ cardType: 'cloze_boundary', front: 'Gauss: {{c1::$\\oint E}} dA$ sabittir' }), rules), null);
  assertEquals(cleanEngineeringCard(draft({ cardType: 'cloze_boundary', front: 'Hiç boşluk yok ama uzun bir cümle' }), rules), null);
  // A blank where the writer said "trap": the boundary it is.
  assertEquals(cleanEngineeringCard(draft({ cardType: 'sanity_check', front: '{{c1::İzotermal}} süreçte $\\Delta U = 0$ olur.' }), rules)?.cardType, 'cloze_boundary');
});

Deno.test('the prompts carry every source by its handle', () => {
  const mistakes = mistakesPrompt([{ ref: 'H1', place: 'Fizik › Gauss', body: 'cos yerine sin aldım', concept: null, correction: null }]);
  assertEquals(mistakes.includes('H1 · Fizik › Gauss') && mistakes.includes('(yazılmamış)'), true);
  const quiz = quizPrompt([
    { ref: 'Q1', place: 'Fizik › Kinematik', prompt: 'Hız?', choices: ['10', '20'], rightAnswer: 'B) 20', studentAnswer: 'A) 10', explanation: '' },
  ]);
  assertEquals(quiz.includes('Şıklar: A) 10 · B) 20'), true);
  const repair = repairPrompt(
    { ref: 'C1', place: 'Fizik › Gauss', cardType: null, front: 'Uzun kart', back: 'Cevap', extra: null, studentNote: null, lapses: 3 },
    'split',
  );
  assertEquals(repair.includes('exactly TWO') && repair.includes('3 kez unutuldu'), true);
  assertEquals(draftsFor([draft({ ref: 'h1' }), draft({ ref: 'H2' })], 'H1').length, 1);
});
