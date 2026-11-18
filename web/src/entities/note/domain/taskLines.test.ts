import { describe, expect, it } from 'vitest';
import { checkinTextOf, findTaskLines, linkTaskLines, readDay } from './taskLines';

// 2026-11-01 is a Sunday.
const BASE = '2026-11-01';

describe('readDay', () => {
  it('reads the days a student writes after @', () => {
    expect(readDay('bugün', BASE)).toBe('2026-11-01');
    expect(readDay('yarın', BASE)).toBe('2026-11-02');
    expect(readDay('Cuma', BASE)).toBe('2026-11-06');
    expect(readDay('pazar', BASE)).toBe('2026-11-01');
    expect(readDay('2026-11-20', BASE)).toBe('2026-11-20');
    expect(readDay('5.11', BASE)).toBe('2026-11-05');
    expect(readDay('5 Kasım', BASE)).toBe('2026-11-05');
    expect(readDay('3 Ocak', BASE)).toBe('2027-01-03');
    expect(readDay('sonra', BASE)).toBeNull();
  });
});

describe('findTaskLines', () => {
  const BODY = [
    '## Yarın için',
    '- [ ] Fizik ödevi 3. soru @yarın ~45dk',
    '  * [ ] Termo özet @5 Kasım (1,5 sa)',
    '- [x] Bitmiş iş @yarın',
    '- [ ] [[task:e1c00000-0000-4000-8000-000000000001|Zaten görev]]',
    '- [ ] Günsüz iş',
    '```',
    '- [ ] koddaki satır',
    '```',
    '- [ ] ',
  ].join('\n');

  it('finds the open to-do lines with their day and minutes', () => {
    const lines = findTaskLines(BODY, BASE);
    expect(lines.map((line) => [line.title, line.dueDate, line.minutes])).toEqual([
      ['Fizik ödevi 3. soru', '2026-11-02', 45],
      ['Termo özet', '2026-11-05', 90],
      ['Günsüz iş', null, null],
    ]);
    expect(lines[1]?.indent).toBe('  ');
    expect(lines[1]?.bullet).toBe('*');
  });

  it('writes each taken-out line as a link to its task', () => {
    const lines = findTaskLines(BODY, BASE);
    const next = linkTaskLines(BODY, [
      { line: lines[0]!, taskId: 'E1C00000-0000-4000-8000-000000000002', title: 'Fizik ödevi 3. soru' },
      { line: lines[1]!, taskId: 'e1c00000-0000-4000-8000-000000000003', title: 'Termo özet' },
    ]);
    expect(next.split('\n')[1]).toBe('- [ ] [[task:e1c00000-0000-4000-8000-000000000002|Fizik ödevi 3. soru]]');
    expect(next.split('\n')[2]).toBe('  * [ ] [[task:e1c00000-0000-4000-8000-000000000003|Termo özet]]');
    expect(findTaskLines(next, BASE).map((line) => line.title)).toEqual(['Günsüz iş']);
  });
});

describe('checkinTextOf', () => {
  it('sends the day as sentences: links as words, empty bullets and headings gone', () => {
    const body = '## Bugün ne yaptım?\n\n- [[topic:d1c00000-0000-4000-8000-000000000001|Gauss]] çalıştım\n\n## Öğrendiklerim\n\n## Takıldığım yerler\n\n- \n\n## Yarın için\n\n- [ ] ';
    expect(checkinTextOf(body, 4000)).toBe('## Bugün ne yaptım?\n\n- Gauss çalıştım');
    expect(checkinTextOf('a'.repeat(50), 10)).toHaveLength(10);
  });
});
