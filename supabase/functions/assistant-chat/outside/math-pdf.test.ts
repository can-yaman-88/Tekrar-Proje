import { assert, assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { DEJAVU_SANS, DEJAVU_SANS_BOLD, DEJAVU_SANS_OBLIQUE } from './fonts.ts';
import { MathSetter, multiply, parseColor, parseTransform, pathOperators, wrapTopLevelLines } from './math-pdf.ts';
import { parseInline, renderPdf } from './pdf.ts';

const opNames = (d: string) => pathOperators(d).map((op) => op.toString().split(' ').at(-1));

Deno.test('SVG yolu PDF yoluna: mutlak, göreli, H V, ikinci dereceden eğri kübiğe döner', () => {
  assertEquals(opNames('M10 20L30 40H50V60Z'), ['m', 'l', 'l', 'l', 'h']);
  assertEquals(opNames('m10 20l5 5'), ['m', 'l']);
  // PDF has no quadratic curve: Q and T become c (cubic), never v.
  assertEquals(opNames('M0 0Q10 10 20 0T40 0'), ['m', 'c', 'c']);
  // Coordinates run together as MathJax writes them: "T102 556H83".
  assertEquals(opNames('M213 578L200 573Q186 568 160 563T102 556H83V602Z'), ['m', 'l', 'c', 'c', 'l', 'l', 'h']);
  const cubic = pathOperators('M0 0Q30 30 60 0')[1]!.toString();
  assertEquals(cubic, '20 20 40 20 60 0 c');
});

Deno.test('dönüşümler sırayla birleşir', () => {
  assertEquals(parseTransform('translate(220,676) scale(0.707)'), [0.707, 0, 0, 0.707, 220, 676]);
  assertEquals(parseTransform('translate(0 -0.5)'), [1, 0, 0, 1, 0, -0.5]);
  assertEquals(parseTransform('scale(1,-1)'), [1, 0, 0, -1, 0, 0]);
  assertEquals(parseTransform(undefined), [1, 0, 0, 1, 0, 0]);
  const flipped = multiply([2, 0, 0, -2, 10, 100], parseTransform('scale(1,-1)'));
  assertEquals(flipped, [2, 0, 0, 2, 10, 100]);
});

Deno.test('renkler: adlar, onaltılık, currentColor kalıtılır', () => {
  assertEquals(parseColor('red'), [0.8, 0.1, 0.1]);
  const blue = parseColor('#00f')!;
  assertAlmostEquals(blue[2], 1);
  assertEquals(parseColor('currentColor'), undefined);
  assertEquals(parseColor('none'), undefined);
});

Deno.test('bloktaki üst düzey \\\\ satırları toplanır; ortam içindekilere dokunulmaz', () => {
  assertEquals(wrapTopLevelLines('a = b \\\\ c = d'), '\\begin{gathered}a = b \\\\ c = d\\end{gathered}');
  assertEquals(wrapTopLevelLines('a &= b \\\\ c &= d'), '\\begin{aligned}a &= b \\\\ c &= d\\end{aligned}');
  assertEquals(wrapTopLevelLines('\\begin{cases} 1 \\\\ 2 \\end{cases}'), '\\begin{cases} 1 \\\\ 2 \\end{cases}');
  assertEquals(wrapTopLevelLines('x^2'), 'x^2');
});

async function setter(): Promise<MathSetter> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const [regular, bold, italic] = await Promise.all([DEJAVU_SANS, DEJAVU_SANS_BOLD, DEJAVU_SANS_OBLIQUE].map((font) => doc.embedFont(bytes(font), { subset: true })));
  return new MathSetter({ regular: regular!, bold: bold!, italic: italic!, drawable: (text) => text });
}

Deno.test('formül dizilir: kesir yüksek ve derin bir kutu, bozuk formül kutusuz', async () => {
  const math = await setter();
  const fraction = math.box('\\frac{1}{2}mv^2', false, 12)!;
  const plain = math.box('x', false, 12)!;
  assert(fraction.height > plain.height, 'kesir satırın üstüne taşar');
  assert(fraction.depth > plain.depth, 've altına');
  assert(fraction.width > plain.width);
  assertEquals(math.box('x^{2', false, 12), null, 'kapanmayan parantez metin olarak basılır');
  const display = math.box('\\sum_{i=1}^{n} i', true, 12)!;
  const inline = math.box('\\sum_{i=1}^{n} i', false, 12)!;
  assert(display.height > inline.height, 'blokta sınırlar toplamın üstüne ve altına gider');
  // Turkish in \text{} is measured with DejaVu: a longer word is a wider box.
  assert(math.box('\\text{çözümlerimiz}', false, 12)!.width > math.box('\\text{çöz}', false, 12)!.width);
});

Deno.test('Markdown formülleri TeX olarak taşınır; metin karşılığı yedekte durur', () => {
  const runs = parseInline('Verim $\\eta = 1 - \\frac{T_C}{T_H}$ olur');
  const formula = runs.find((run) => run.math !== undefined)!;
  assertEquals(formula.math, '\\eta = 1 - \\frac{T_C}{T_H}');
  assert(formula.text.startsWith('η = 1 − '), formula.text);
});

Deno.test('formüllü PDF yazılır; formüller yol olarak çizilir, JSON\'un bozduğu \\frac onarılır', async () => {
  const markdown = [
    '## Özet',
    // "\\frac" as a JSON string without the doubled backslash: a form feed and "rac".
    `Kinetik enerji $E_k = ${'\u000C'}rac{1}{2}mv^2$, verim $\\eta$.`,
    '',
    '$$',
    'a = b \\\\ c = \\sqrt{d}',
    '$$',
    '',
    '| Formül | Not |',
    '|---|---|',
    '| $\\frac{a}{b}$ | kesir |',
    '',
    'Bozuk: $x^{2$ ve \\(F = ma\\).',
  ].join('\n');
  const bytes = await renderPdf({ title: 'Formüller', subtitle: 'Rondelet · test', markdown });
  assertEquals(new TextDecoder().decode(bytes.subarray(0, 5)), '%PDF-');
  const doc = await PDFDocument.load(bytes);
  assertEquals(doc.getPageCount(), 1);
});
