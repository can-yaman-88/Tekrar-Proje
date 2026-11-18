import { assertEquals } from 'jsr:@std/assert@1';
import { nextRefTag, removeRefTag, replaceRefTags } from './ref-tags.ts';

Deno.test('nextRefTag: one above the highest of its kind', () => {
  assertEquals(nextRefTag('task', []), 'T1');
  assertEquals(nextRefTag('task', ['T1', 'K3', 'T4', undefined]), 'T5');
  assertEquals(nextRefTag('mistake', ['T1']), 'H1');
  assertEquals(nextRefTag('attachment', ['E99']), 'E99');
});

Deno.test('replaceRefTags: every tag at once, words only', () => {
  const handles: Record<string, string> = { a: 'T4', b: 'T1', c: 'H2' };
  const refs = [
    { kind: 'task' as const, id: 'a', tag: 'T1' },
    { kind: 'task' as const, id: 'b', tag: 'T2' },
    { kind: 'mistake' as const, id: 'c', tag: 'H1' },
  ];
  const handleOf = (ref: { id: string }) => handles[ref.id] ?? null;
  assertEquals(replaceRefTags("T1'i T2'nin yerine koy", refs, handleOf), "T4'i T1'nin yerine koy");
  assertEquals(replaceRefTags('(H1) ATT1 T12 T1.', refs, handleOf), '(H2) ATT1 T12 T4.');
  // A ref without a tag, or a handle that cannot be given, changes nothing.
  assertEquals(replaceRefTags('T1 nerede', [{ kind: 'task', id: 'a' }], handleOf), 'T1 nerede');
  assertEquals(replaceRefTags('T1 nerede', refs, () => null), 'T1 nerede');
});

Deno.test('removeRefTag: the tag, its suffix and one space', () => {
  assertEquals(removeRefTag("T1'i ve T2'yi cumaya al", 'T1'), "ve T2'yi cumaya al");
  assertEquals(removeRefTag('bunu T1 için yap', 'T1'), 'bunu için yap');
  assertEquals(removeRefTag('T12 kalsın', 'T1'), 'T12 kalsın');
});
