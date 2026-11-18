import { assertEquals } from 'jsr:@std/assert@1';
import {
  escapeStrayBackslashes,
  normalizeMathDelimiters,
  prepareMathText,
  repairLatexEscapes,
  repairLatexInJson,
} from './math-text.ts';

/** What a model's "\frac{1}{2}" is after JSON.parse, when it forgot to double the backslash. */
const parsed = (json: string): string => JSON.parse(`"${json}"`);

Deno.test('JSON kaçışına düşen komutlar geri gelir: \\frac \\beta \\times \\theta \\rho', () => {
  assertEquals(repairLatexEscapes(parsed('$\\frac{1}{2}mv^2$')), '$\\frac{1}{2}mv^2$');
  assertEquals(repairLatexEscapes(parsed('$\\beta = 2$')), '$\\beta = 2$');
  assertEquals(repairLatexEscapes(parsed('$a \\times b$')), '$a \\times b$');
  assertEquals(repairLatexEscapes(parsed('$\\theta_1$')), '$\\theta_1$');
  assertEquals(repairLatexEscapes(parsed('$\\rho g h$')), '$\\rho g h$');
  assertEquals(repairLatexEscapes(parsed('$\\\\left( x \\right)$')), '$\\left( x \\right)$');
  assertEquals(repairLatexEscapes(parsed('$$\\text{hız} = \\frac{x}{t}$$')), '$$\\text{hız} = \\frac{x}{t}$$');
});

Deno.test('satır sonu yalnızca matematiğin içinde komuta döner', () => {
  assertEquals(repairLatexEscapes(parsed('$a \\neq b$ ve $\\nabla f$')), '$a \\neq b$ ve $\\nabla f$');
  // Outside math a line break is a line break, even before "ne".
  assertEquals(repairLatexEscapes('Birinci satır\nne zaman?'), 'Birinci satır\nne zaman?');
  assertEquals(repairLatexEscapes('Liste:\neq olarak değil'), 'Liste:\neq olarak değil');
  // Real line breaks inside a display block stay.
  assertEquals(repairLatexEscapes('$$\na = b\n$$'), '$$\na = b\n$$');
});

Deno.test('sekme ve kısa komutlar: metinde dokunulmaz, matematikte onarılır', () => {
  assertEquals(repairLatexEscapes('Ad\to yazdı'), 'Ad\to yazdı');
  assertEquals(repairLatexEscapes(parsed('$x \\to 0$')), '$x \\to 0$');
  assertEquals(repairLatexEscapes('a\tb'), 'a\tb');
  assertEquals(repairLatexEscapes('satır\r\nsonu'), 'satır\r\nsonu');
});

Deno.test('fazladan katlanmış ters bölü: matematikte \\\\frac → \\frac, satır sonu \\\\ kalır', () => {
  assertEquals(repairLatexEscapes('$\\\\frac{a}{b}$'), '$\\frac{a}{b}$');
  assertEquals(repairLatexEscapes('$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$'), '$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$');
  // Outside math nothing changes.
  assertEquals(repairLatexEscapes('yol C:\\\\frac'), 'yol C:\\\\frac');
});

Deno.test('kod içindeki matematiğe benzer metin değişmez', () => {
  const code = '```\nprintf("\\\\frac");\n```\n`$\\\\x$`';
  assertEquals(repairLatexEscapes(code), code);
});

Deno.test('\\( \\) ve \\[ \\] Markdown matematiğine çevrilir', () => {
  assertEquals(normalizeMathDelimiters('Hız \\(v = x/t\\) olur.'), 'Hız $v = x/t$ olur.');
  assertEquals(normalizeMathDelimiters('Formül:\n\\[\nE = mc^2\n\\]\nbitti'), 'Formül:\n$$\nE = mc^2\n$$\nbitti');
  assertEquals(normalizeMathDelimiters('satır içi \\[a+b\\] blok'), 'satır içi $$a+b$$ blok');
  assertEquals(normalizeMathDelimiters('`\\(kod\\)` kalır'), '`\\(kod\\)` kalır');
  assertEquals(normalizeMathDelimiters('kapanmayan \\( kalır'), 'kapanmayan \\( kalır');
});

Deno.test('prepareMathText ikisini birden yapar', () => {
  assertEquals(prepareMathText(parsed('\\\\(\\frac{1}{2}\\\\)')), '$\\frac{1}{2}$');
});

Deno.test('JSON içindeki her metin onarılır', () => {
  const value = JSON.parse('{"questions":[{"prompt":"$\\frac{a}{b}$","choices":["$\\theta$","2"],"n":3}]}');
  assertEquals(repairLatexInJson(value), { questions: [{ prompt: '$\\frac{a}{b}$', choices: ['$\\theta$', '2'], n: 3 }] });
});

Deno.test('JSON\'un kabul etmediği ters bölüler ikiye katlanır, geçerliler kalır', () => {
  const raw = '{"a":"\\(x\\) \\sqrt{2} \\underline{y} \\u00e7 \\n \\\\ \\"q\\""}';
  const fixed = escapeStrayBackslashes(raw);
  assertEquals(JSON.parse(fixed), { a: '\\(x\\) \\sqrt{2} \\underline{y} ç \n \\ "q"' });
});
