import { assertEquals } from 'jsr:@std/assert@1';
import { blockIdOf, newBlockId, noteBlocks, withoutBlockId } from './note-blocks.ts';

const NOTE = [
  '# Carnot',
  'Verim iki sıcaklığa bağlıdır.',
  'Kelvin kullanılır. ^verim',
  '',
  '- bir',
  '- iki',
  '',
  '```python',
  'x = 1',
  '',
  'y = 2',
  '```',
  '$$',
  '\\eta = 1 - \\frac{T_C}{T_H}',
  '$$',
  '> [!ipucu] Not',
  '> içerik',
  '| a | b |',
  '| - | - |',
  '$$x$$ satırda',
].join('\n');

Deno.test('a note parts into its blocks; code and formula blocks hold their blank lines', () => {
  const blocks = noteBlocks(NOTE);
  assertEquals(
    blocks.map((block) => `${block.kind}:${block.text.split('\n').length}`),
    ['heading:1', 'paragraph:2', 'list:2', 'code:5', 'math:3', 'quote:2', 'table:2', 'paragraph:1'],
  );
  assertEquals(blocks[1]?.id, 'verim');
  assertEquals(NOTE.slice(blocks[3]!.from, blocks[3]!.to), '```python\nx = 1\n\ny = 2\n```');
  assertEquals(blocks.map((block) => block.index), [0, 1, 2, 3, 4, 5, 6, 7]);
});

Deno.test('a block id is the last line’s ^mark, and reads without it', () => {
  assertEquals(blockIdOf('Bir cümle.\nSon satır ^abc-1'), 'abc-1');
  assertEquals(blockIdOf('a^b'), null);
  assertEquals(withoutBlockId('Bir cümle. ^abc'), 'Bir cümle.');
  let calls = 0;
  const id = newBlockId(new Set(['aaaaaa']), () => (calls++ < 6 ? 0 : 0.5));
  assertEquals(id.length, 6);
  assertEquals(id === 'aaaaaa', false);
});

Deno.test('a block is found by its id; ids are hidden from the reading text', async () => {
  const { blockById, hideBlockIds } = await import('./note-blocks.ts');
  const text = 'Bir.\nİki ^abc\n\n- madde ^m1\n\n```\nx ^kod\n```';
  assertEquals(blockById(text, '^abc'), 'Bir.\nİki');
  assertEquals(blockById(text, 'm1'), '- madde');
  assertEquals(blockById(text, 'yok'), null);
  assertEquals(hideBlockIds(text), 'Bir.\nİki\n\n- madde\n\n```\nx ^kod\n```');
});
