import { describe, expect, it } from 'vitest';
import { buildExport, exportFileName, mapLimited } from './export';

describe('buildExport', () => {
  it('boş tabloları dosyaya koymaz', () => {
    const result = buildExport('ali@ozu.edu.tr', new Date('2026-12-14T10:00:00Z'), [
      ['notes', [{ id: 1 }]],
      ['cards', []],
    ]);
    expect(result.tables).toEqual({ notes: [{ id: 1 }] });
    expect(result.exportedAt).toBe('2026-12-14T10:00:00.000Z');
    expect(result.email).toBe('ali@ozu.edu.tr');
  });
});

describe('mapLimited', () => {
  it('sırayı korur ve aynı anda en fazla sınır kadar iş yürütür', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapLimited([1, 2, 3, 4, 5], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return n * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('boş listede hemen döner', async () => {
    expect(await mapLimited([], 4, async () => 1)).toEqual([]);
  });
});

it('dosya adı günü taşır', () => {
  expect(exportFileName('2026-12-14')).toBe('rondelet-verilerim-2026-12-14.json');
});
