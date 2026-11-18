import { assertEquals } from 'jsr:@std/assert@1';
import {
  clozeAnswer,
  clozeNumbers,
  clozeParts,
  clozePlain,
  clozeSplitsMath,
  collapseCloze,
  isolateCloze,
  isCloze,
  normalizeCloze,
  renderCloze,
} from './cloze.ts';

const TEXT = 'Gauss yasası {{c1::kapalı::ne tür yüzey?}} bir yüzeyden geçen {{c2::elektrik akısını}} verir: $\\Phi = {{c3::q/\\varepsilon_0}}$.';

Deno.test('clozeParts and clozeNumbers: every blank, each number once', () => {
  assertEquals(clozeParts(TEXT).map((part) => [part.index, part.answer, part.hint]), [
    [1, 'kapalı', 'ne tür yüzey?'],
    [2, 'elektrik akısını', null],
    [3, 'q/\\varepsilon_0', null],
  ]);
  assertEquals(clozeNumbers('{{c2::a}} {{c1::b}} {{c2::c}} {{c30::d}}'), [1, 2]);
  assertEquals(isCloze('düz bir cümle'), false);
});

Deno.test('renderCloze: the asked blank hidden (or its hint), the others as words', () => {
  assertEquals(
    renderCloze(TEXT, 2, false),
    'Gauss yasası kapalı bir yüzeyden geçen […] verir: $\\Phi = q/\\varepsilon_0$.',
  );
  assertEquals(renderCloze(TEXT, 1, false).startsWith('Gauss yasası [ne tür yüzey?] bir'), true);
  assertEquals(renderCloze(TEXT, 2, true).includes('**elektrik akısını**'), true);
  assertEquals(renderCloze('{{c1::a}} ve {{c1::b}}', 1, false), '[…] ve […]');
});

Deno.test('clozeAnswer and clozePlain', () => {
  assertEquals(clozeAnswer('{{c1::a}} ve {{c1::b}}, {{c2::c}}', 1), 'a · b');
  // asMath: an answer cut from inside a formula comes back as one, the rest as they were.
  assertEquals(clozeAnswer('$\\Phi = {{c1::Q/\\varepsilon_0}}$ ve {{c1::kapalı}}', 1), 'Q/\\varepsilon_0 · kapalı');
  assertEquals(clozeAnswer('$\\Phi = {{c1::Q/\\varepsilon_0}}$ ve {{c1::kapalı}}', 1, { asMath: true }), '$Q/\\varepsilon_0$ · kapalı');
  assertEquals(clozeAnswer('Küme: {{c1::$\\{1, 2\\}$}}', 1, { asMath: true }), '$\\{1, 2\\}$');
  assertEquals(clozePlain(TEXT), 'Gauss yasası kapalı bir yüzeyden geçen elektrik akısını verir: $\\Phi = q/\\varepsilon_0$.');
});

Deno.test('normalizeCloze: loose shapes mended, missing numbers given', () => {
  assertEquals(normalizeCloze('{{ c1 :: a }} ve {{c::b}} ve {{::c}}'), '{{c1::a}} ve {{c2::b}} ve {{c3::c}}');
  assertEquals(clozeNumbers(normalizeCloze('{{c::x}} {{c::y}}')), [1, 2]);
});

Deno.test('a blank holding LaTeX ends at its own "}}", not at the first one the formula has', () => {
  const gauss = 'Gauss yasası: $\\oint \\vec E\\cdot d\\vec A$ = {{c1::$\\frac{Q_{iç}}{\\varepsilon_0}$}}';
  assertEquals(clozeParts(gauss), [{ index: 1, answer: '$\\frac{Q_{iç}}{\\varepsilon_0}$', hint: null }]);
  assertEquals(renderCloze(gauss, 1, false), 'Gauss yasası: $\\oint \\vec E\\cdot d\\vec A$ = […]');
  assertEquals(renderCloze(gauss, 1, true).endsWith('**$\\frac{Q_{iç}}{\\varepsilon_0}$**'), true);
  // "}}}" — the term's own brace, then the blank's end.
  assertEquals(clozeAnswer('{{c1::x^{2}}} ve {{c2::y}}', 1), 'x^{2}');
  assertEquals(clozeNumbers('{{c1::x^{2}}} ve {{c2::y}}'), [1, 2]);
  // An escaped brace is a character, not a group.
  assertEquals(clozeAnswer('Küme: {{c1::$\\{1, 2\\}$}}', 1), '$\\{1, 2\\}$');
  // Never closed: not a blank.
  assertEquals(isCloze('{{c1::$\\frac{a}{b}$'), false);
});

Deno.test('a blank inside a formula is a box KaTeX can draw; outside one it is […]', () => {
  const inside = '$\\Phi = {{c1::Q/\\varepsilon_0}}$';
  assertEquals(renderCloze(inside, 1, false), '$\\Phi = \\boxed{\\,\\ldots\\,}$');
  assertEquals(renderCloze(inside, 1, true), '$\\Phi = \\boxed{Q/\\varepsilon_0}$');
  assertEquals(renderCloze('$$F = {{c1::ma::kütle × ?}}$$', 1, false), '$$F = \\boxed{\\text{kütle × ?}}$$');
  assertEquals(renderCloze('Koşul: {{c1::sürtünmesiz}}', 1, false, { markBlank: true }), 'Koşul: **[…]**');
  // An escaped dollar opens no formula.
  assertEquals(renderCloze('Fiyat \\$5, {{c1::kâr}}', 1, false), 'Fiyat \\$5, […]');
});

Deno.test('clozeSplitsMath: a blank that cuts a formula in two is caught', () => {
  assertEquals(clozeSplitsMath('{{c1::$x}} + y$'), true);
  assertEquals(clozeSplitsMath('$a + {{c1::b$}} c'), true);
  assertEquals(clozeSplitsMath('{{c1::$x + y$}} ve $z$'), false);
  assertEquals(clozeSplitsMath('$\\Phi = {{c1::Q/\\varepsilon_0}}$'), false);
});

Deno.test('collapseCloze: every blank asked together as c1', () => {
  assertEquals(collapseCloze('{{c1::a}} ve {{c2::b::ipucu}}'), '{{c1::a}} ve {{c1::b::ipucu}}');
  assertEquals(clozeNumbers(collapseCloze('{{c3::$x^{2}$}} {{c2::y}}')), [1]);
});

Deno.test('isolateCloze: one card of a note, its blank as c1, the others as words', () => {
  assertEquals(isolateCloze('{{c1::a}} ve {{c2::b::ipucu}} ve {{c2::c}}', 2), 'a ve {{c1::b::ipucu}} ve {{c1::c}}');
});
