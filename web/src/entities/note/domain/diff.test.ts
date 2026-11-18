import { describe, expect, it } from 'vitest';
import { diffCounts, diffLines, withContext } from './diff';

const shape = (before: string, after: string) => diffLines(before, after).map((line) => `${line.kind === 'same' ? ' ' : line.kind === 'add' ? '+' : '-'}${line.text}`);

describe('diffLines', () => {
  it('marks the lines taken out and put in, keeping the rest', () => {
    expect(shape('a\nb\nc', 'a\nB\nc\nd')).toEqual([' a', '-b', '+B', ' c', '+d']);
    expect(shape('', 'x')).toEqual(['+x']);
    expect(shape('x', '')).toEqual(['-x']);
    expect(shape('same', 'same')).toEqual([' same']);
  });

  it('finds the shortest change in a long text', () => {
    const before = Array.from({ length: 400 }, (_, index) => `satır ${index}`).join('\n');
    const after = before.replace('satır 200', 'satır iki yüz');
    expect(diffCounts(diffLines(before, after))).toEqual({ added: 1, removed: 1 });
  });

  it('folds long runs of kept lines around the changes', () => {
    const lines = diffLines('1\n2\n3\n4\n5\n6\n7', '1\n2\n3\nX\n5\n6\n7');
    expect(withContext(lines, 1).map((row) => (row.kind === 'fold' ? `…${row.count}` : row.kind))).toEqual(['…2', 'same', 'remove', 'add', 'same', '…2']);
  });
});
