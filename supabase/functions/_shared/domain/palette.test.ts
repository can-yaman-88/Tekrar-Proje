import { assert, assertEquals } from 'jsr:@std/assert@1';
import { COURSE_COLORS, courseColorIndex, PETROL, type SchemeColors } from './palette.ts';

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};
const atLeast = (minimum: number, words: string, on: string, what: string) =>
  assert(contrast(words, on) >= minimum, `${what}: ${words} on ${on} is ${contrast(words, on).toFixed(2)}, needs ${minimum}`);

const schemes = Object.entries(PETROL) as ['light' | 'dark', SchemeColors][];

Deno.test('the words are readable on every ground of their scheme (4.5:1)', () => {
  for (const [name, c] of schemes) {
    for (const ground of ['ground', 'card', 'cardMuted', 'cardHover'] as const) {
      for (const words of ['text', 'textSecondary', 'accent', 'warn'] as const) atLeast(4.5, c[words], c[ground], `${name} ${words}/${ground}`);
    }
    for (const words of ['text', 'textSecondary', 'accent'] as const) atLeast(4.5, c[words], c.accentMuted, `${name} ${words}/accentMuted`);
    for (const words of ['text', 'textSecondary', 'warn'] as const) atLeast(4.5, c[words], c.warnMuted, `${name} ${words}/warnMuted`);
    for (const fill of ['accent', 'accentHover', 'warn', 'warnHover'] as const) atLeast(4.5, c.onAccent, c[fill], `${name} onAccent/${fill}`);
    atLeast(3, c.lineStrong, c.card, `${name} control edge`);
  }
});

Deno.test('course colours: at least eight, each seen on every ground of both schemes (3:1)', () => {
  assert(COURSE_COLORS.length >= 8);
  assertEquals(new Set(COURSE_COLORS.flatMap((color) => [color.light, color.dark])).size, COURSE_COLORS.length * 2);
  for (const [name, c] of schemes) {
    for (const color of COURSE_COLORS) {
      for (const ground of ['ground', 'card', 'cardMuted'] as const) atLeast(3, color[name], c[ground], `${name} ${color.name}/${ground}`);
    }
  }
});

Deno.test('a stored course colour finds its place, earlier and unknown ones too', () => {
  const nameOf = (hex: string) => COURSE_COLORS[courseColorIndex(hex)]?.name;
  COURSE_COLORS.forEach((color, index) => assertEquals(courseColorIndex(color.light.toLowerCase()), index));
  assertEquals(['#3451D1', '#0F8B8D', '#C0582F', '#7B4FD6', '#2E8B3E', '#B8367A'].map(nameOf), ['Mavi', 'Gök', 'Kehribar', 'Mor', 'Yeşil', 'Fuşya']);
  assertEquals(['#0000FF', '#00AA00', '#808080', '#FF00AA', 'kırmızı'].map(nameOf), ['Çivit', 'Yeşil', 'Arduvaz', 'Fuşya', 'Mavi']);
});
