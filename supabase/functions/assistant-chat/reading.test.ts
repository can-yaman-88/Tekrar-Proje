// Which files a follow-up question is about.
import { assertEquals } from 'jsr:@std/assert@1';
import { carriedFiles, NO_CARRY } from './reading.ts';

const q = (id: string, attachments: string[] = []) => ({ id, contextRefs: attachments.map((a) => ({ kind: 'attachment', id: a })) });

Deno.test('a follow-up without files of its own is about the latest files asked about', () => {
  const earlier = [q('q1', ['e-old']), q('q2', ['e1']), q('q3')];
  assertEquals(carriedFiles(earlier, [], { fileIds: [], refs: [] }), { attachmentIds: ['e1'], fileIds: [] });
});

Deno.test('files dropped into an earlier question are carried too', () => {
  const earlier = [q('q1'), q('q2')];
  const files = [{ id: 'f1', messageId: 'q1' }, { id: 'f2', messageId: 'q1' }];
  assertEquals(carriedFiles(earlier, files, { fileIds: [], refs: [] }), { attachmentIds: [], fileIds: ['f1', 'f2'] });
});

Deno.test('a question with files of its own carries nothing', () => {
  const earlier = [q('q1', ['e1'])];
  assertEquals(carriedFiles(earlier, [], { fileIds: ['f9'], refs: [] }), NO_CARRY);
  assertEquals(carriedFiles(earlier, [], { fileIds: [], refs: [{ kind: 'attachment' }] }), NO_CARRY);
  // Pointing at a topic is not bringing a file: the earlier file still counts.
  assertEquals(carriedFiles(earlier, [], { fileIds: [], refs: [{ kind: 'topic' }] }), { attachmentIds: ['e1'], fileIds: [] });
});

Deno.test('files from long ago are not carried', () => {
  const earlier = [q('q0', ['e-ancient']), ...Array.from({ length: 6 }, (_, i) => q(`q${i + 1}`))];
  assertEquals(carriedFiles(earlier, [], { fileIds: [], refs: [] }), NO_CARRY);
});
