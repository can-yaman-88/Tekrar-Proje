import { noteBlocks } from '@domain/note-blocks';
import { describe, expect, it } from 'vitest';
import { dropTarget, moveBlock } from './blockDrag';

/** The text after the changes, applied as CodeMirror would: against the original positions. */
function apply(text: string, changes: { from: number; to?: number; insert: string }[] | null): string {
  if (!changes) return text;
  let out = text;
  for (const change of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, change.from) + change.insert + out.slice(change.to ?? change.from);
  return out;
}

const TEXT = '# Başlık\n\nBir.\n\n- iki\n- üç\n\nDört.';

describe('moving blocks', () => {
  it('a block moves between blocks, one blank line kept around it', () => {
    const blocks = noteBlocks(TEXT);
    const list = blocks[2]!;
    expect(apply(TEXT, moveBlock(TEXT, list.from, list.to, dropTarget(blocks, blocks[1]!.from, true)))).toBe('# Başlık\n\n- iki\n- üç\n\nBir.\n\nDört.');
    const first = blocks[1]!;
    expect(apply(TEXT, moveBlock(TEXT, first.from, first.to, dropTarget(blocks, blocks[3]!.from + 1, false)))).toBe('# Başlık\n\n- iki\n- üç\n\nDört.\n\nBir.');
  });

  it('dropped where it stands, nothing moves', () => {
    const blocks = noteBlocks(TEXT);
    const first = blocks[1]!;
    expect(moveBlock(TEXT, first.from, first.to, first.to)).toBeNull();
    expect(moveBlock(TEXT, first.from, first.to, first.from)).toBeNull();
  });
});
