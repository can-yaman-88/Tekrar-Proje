import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { paletteCss } from './paletteCss';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../../..');

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const files = sources(src).map((path) => ({ path: relative(src, path), text: readFileSync(path, 'utf8') }));

/** Every place a pattern is found: "features/x.tsx: text-[11px]". */
const found = (pattern: RegExp, skip: RegExp = /^$/): string[] =>
  files.filter(({ path }) => !skip.test(path)).flatMap(({ path, text }) => [...text.matchAll(pattern)].map((match) => `${path}: ${match[0]}`));

describe('görünüm kuralları (docs: _shared/domain/palette.ts)', () => {
  it('renkler.css, renk dosyasından yazılmıştır: değiştiyse `npm run renkler`', () => {
    expect(readFileSync(join(here, 'renkler.css'), 'utf8')).toBe(paletteCss());
  });

  it('yazı yalnız beş boydadır, 13’ün altı yoktur', () => {
    expect(found(/text-\[[0-9.]+(?:px|rem)\]/g)).toEqual([]);
    expect(found(/(?<![\w-])text-(?:base|3xl|4xl|5xl|6xl)(?![\w-])/g)).toEqual([]);
    expect(found(/text-\[0\.(?:[0-7]\d?|8[0-5]?)em\]/g)).toEqual([]);
    // The timer's instruments and the graph draw their own text on a canvas that zooms.
    expect(found(/fontSize(?:=\{|: '?)(?:\d|1[0-2])(?:\.\d+)?(?:px)?['}]/g)).toEqual([]);
  });

  it('soluk üçüncü yazı rengi yoktur', () => {
    expect(found(/fg-subtle/g)).toEqual([]);
  });

  it('boşluklar 4’ün katıdır', () => {
    expect(found(/(?<![\w.])-?(?:p[xytblr]?|m[xytblr]?|gap(?:-[xy])?|space-[xy])-(?:1\.5|2\.5|3\.5)(?![\w.])/g)).toEqual([]);
  });

  it('ders rengi yazıya ve büyük dolguya verilmez', () => {
    expect(found(/(?<![A-Za-z])color: (?:[a-z]+\.)?accent\b/g)).toEqual([]);
    expect(found(/\$\{(?:[a-z]+\.)?accent\}[0-9a-f]{2}/g)).toEqual([]);
  });
});
