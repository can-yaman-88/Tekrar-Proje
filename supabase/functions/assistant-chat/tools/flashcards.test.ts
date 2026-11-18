import { assertEquals } from 'jsr:@std/assert@1';
import { cardCount, cleanCards } from './flashcards.ts';

const TOPIC_A = 'a0000000-0000-4000-8000-000000000001';
const TOPIC_B = 'a0000000-0000-4000-8000-000000000002';
const topicOf = (handle: string) => (handle === 'K1' ? TOPIC_A : handle === 'K2' ? TOPIC_B : null);

Deno.test('cleanCards: topics resolved, empty and repeated cards dropped', () => {
  const cards = cleanCards(
    [
      { topicId: 'K1', kind: 'basic', cardType: null, front: 'Gauss yasası hangi yüzey için yazılır?', back: 'Kapalı yüzey', extra: ' Açık yüzeyde akı q/ε₀ değildir. ' },
      { topicId: 'K9', kind: 'basic', cardType: null, front: 'Akının birimi?', back: 'N·m²/C', extra: null },
      { topicId: 'K1', kind: 'basic', cardType: null, front: 'gauss yasası  hangi yüzey için yazılır?', back: 'Tekrar', extra: null },
      { topicId: 'K2', kind: 'basic', cardType: null, front: 'Boş cevap', back: ' ', extra: null },
      { topicId: 'K2', kind: 'basic', cardType: null, front: 'Zaten var olan', back: 'x', extra: null },
    ],
    topicOf,
    [TOPIC_A, TOPIC_B],
    new Set(['zaten var olan']),
    20,
  );
  assertEquals(
    cards.map((card) => [card.topicId, card.front, card.extra]),
    [
      [TOPIC_A, 'Gauss yasası hangi yüzey için yazılır?', 'Açık yüzeyde akı q/ε₀ değildir.'],
      // An unknown topic among several is no topic.
      [null, 'Akının birimi?', null],
    ],
  );
});

Deno.test('cleanCards: a cloze text is one card per blank number, within the limit', () => {
  const cards = cleanCards(
    [
      { topicId: 'K1', kind: 'cloze', cardType: null, front: 'Gauss yasası {{c1::kapalı}} bir yüzeyden geçen {{c::akıyı}} verir.', back: '', extra: null },
      { topicId: 'K1', kind: 'cloze', cardType: null, front: 'Boşluksuz bir cümle', back: 'ama cevabı var', extra: null },
      { topicId: 'K1', kind: 'cloze', cardType: null, front: '{{c1::a}} {{c2::b}} {{c3::c}}', back: '', extra: null },
    ],
    topicOf,
    [TOPIC_A],
    new Set(),
    4,
  );
  assertEquals(cards.map((card) => [card.kind, card.clozeIndexes]), [
    ['cloze', [1, 2]],
    // A cloze without blanks but with an answer is a basic card.
    ['basic', []],
  ]);
  assertEquals(cards[0]!.front, 'Gauss yasası {{c1::kapalı}} bir yüzeyden geçen {{c2::akıyı}} verir.');
});

Deno.test('cardCount: 12 by default, 3–40', () => {
  assertEquals(cardCount(null), 12);
  assertEquals(cardCount(1), 3);
  assertEquals(cardCount(500), 40);
});

Deno.test('cleanCards: engineering types kept where they fit; options stripped; a blank cutting a formula dropped', () => {
  const cards = cleanCards(
    [
      { topicId: 'K1', kind: 'basic', cardType: 'first_step', front: '$\\int x e^x\\,dx$ — hangi yöntem, ilk adım?\nA) Kısmi\nB) Yerine koyma', back: '**Karar:** çarpım; **İlk adım:** $u = x$', extra: null },
      { topicId: 'K1', kind: 'cloze', cardType: 'cloze_boundary', front: '$\\Phi = {{c1::Q_{iç}/\\varepsilon_0}}$ yalnız kapalı yüzeyde', back: '**Sağlanmazsa:** akı q/ε₀ değildir.', extra: null },
      { topicId: 'K1', kind: 'cloze', cardType: null, front: 'Bozuk {{c1::$x}} + y$ boşluk', back: '', extra: null },
      // A boundary type on a plain card is no boundary: a plain card it stays.
      { topicId: 'K1', kind: 'basic', cardType: 'cloze_boundary', front: 'Akının birimi nedir?', back: 'N·m²/C', extra: null },
    ],
    topicOf,
    [TOPIC_A],
    new Set(),
    10,
  );
  assertEquals(cards.map((card) => [card.kind, card.cardType]), [
    ['basic', 'first_step'],
    ['cloze', 'cloze_boundary'],
    ['basic', null],
  ]);
  assertEquals(cards[0]!.front, '$\\int x e^x\\,dx$ — hangi yöntem, ilk adım?');
});
