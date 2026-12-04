import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { parseWikiLinks } from '../_shared/domain/note-links.ts';
import { McpToolError } from './errors.ts';
import {
  codeOf,
  collectHandleArgs,
  idRange,
  isLegacySequentialHandle,
  isMasCode,
  isSchoolCode,
  parsePermanentCode,
  PERMANENT_CODE_SPECS,
  PermanentHandles,
  type PermanentCodePrefix,
  type PermanentCodeResolver,
} from './permanent-handles.ts';

function mockResolver(
  rows: Partial<Record<PermanentCodePrefix, { id: string; label: string }[]>>,
  tombstones: Partial<Record<PermanentCodePrefix, string[]>> = {},
): PermanentCodeResolver {
  return {
    findRows(prefix, hex8List) {
      const list = rows[prefix] ?? [];
      const set = new Set(hex8List.map((h) => h.toLowerCase()));
      return Promise.resolve(list.filter((r) => set.has(r.id.replace(/-/g, '').slice(0, 8).toLowerCase())));
    },
    findTombstones(prefix, hex8List) {
      const dead = new Set((tombstones[prefix] ?? []).map((h) => h.toLowerCase()));
      return Promise.resolve(new Set(hex8List.map((h) => h.toLowerCase()).filter((h) => dead.has(h))));
    },
  };
}

Deno.test('PermanentHandles generates identical <LETTER><8hex> codes across separate sessions', () => {
  const taskId = 'b3f91a2c-4444-4000-8000-000000000001';
  const topicId = '0011aa22-5555-4000-8000-000000000002';

  const sessionA = new PermanentHandles();
  const sessionB = new PermanentHandles();

  assertEquals(codeOf('T', taskId), 'Tb3f91a2c');
  assertEquals(sessionA.of('T', taskId), 'Tb3f91a2c');
  assertEquals(sessionB.of('T', taskId), 'Tb3f91a2c');
  assertEquals(sessionA.of('K', topicId), 'K0011aa22');
  assertEquals(sessionA.changed, false);

  const range = idRange('b3f91a2c');
  assertEquals(range.from, 'b3f91a2c-0000-0000-0000-000000000000');
  assertEquals(range.to, 'b3f91a2c-ffff-ffff-ffff-ffffffffffff');
});

Deno.test('PermanentHandles resolves valid codes in arguments and supports clone() without mutating parent', async () => {
  const taskId = 'b3f91a2c-1111-4000-8000-000000000001';
  const topicId = 'a1b2c3d4-2222-4000-8000-000000000002';
  const handles = new PermanentHandles();
  const resolver = mockResolver({
    T: [{ id: taskId, label: 'Carnot quiz' }],
    K: [{ id: topicId, label: 'Carnot Çevrimi' }],
  });

  await handles.resolveArguments(
    {
      task: 'Tb3f91a2c',
      topics: ['Ka1b2c3d4'],
      pointTable: [{ label: 'Q1', points: 40, topic: 'Ka1b2c3d4' }],
      answers: [{ question: 'q1', choice: 0 }],
    },
    resolver,
  );

  assertEquals(handles.idOf('Tb3f91a2c', 'T'), taskId);
  assertEquals(handles.idOf('[TB3F91A2C]', 'T'), taskId);
  assertEquals(handles.idOf('Tb3f91a2c', 'K'), null);
  assertEquals(handles.idOf('Ka1b2c3d4', 'K'), topicId);
  assertEquals(handles.resolve({ taskId: 'Tb3f91a2c', topicIds: ['Ka1b2c3d4'] }), {
    taskId,
    topicIds: [topicId],
  });

  const cloned = handles.clone();
  const extraId = 'deadbeef-9999-4000-8000-000000000009';
  assertEquals(cloned.of('T', extraId), 'Tdeadbeef');
  assertEquals(handles.idOf('Tdeadbeef', 'T'), null);
});

Deno.test('PermanentHandles rejects legacy sequential handles (T12) with upgrade message', async () => {
  const handles = new PermanentHandles();
  const err = await assertRejects(
    () => handles.resolveArguments({ task: 'T12' }, mockResolver({})),
    McpToolError,
  );
  assertEquals(err.code, 'INVALID_PARAMS');
  assert(err.message.includes('kodlar artık kalıcı'), err.message);
  assert(err.message.includes('get_state'), err.message);
  assertEquals(isLegacySequentialHandle('T12'), true);
  assertEquals(isLegacySequentialHandle('Tb3f91a2c'), false);
});

Deno.test('PermanentHandles returns AMBIGUOUS_CODE with both candidate names on 8-hex prefix collision', async () => {
  const handles = new PermanentHandles();
  const resolver = mockResolver({
    T: [
      { id: 'b3f91a2c-0000-4000-8000-000000000001', label: 'Carnot Quiz 1' },
      { id: 'b3f91a2c-0000-4000-8000-000000000002', label: 'Carnot Quiz 2' },
    ],
  });
  const err = await assertRejects(
    () => handles.resolveArguments({ task: 'Tb3f91a2c' }, resolver),
    McpToolError,
  );
  assertEquals(err.code, 'AMBIGUOUS_CODE');
  assert(err.message.includes('Carnot Quiz 1'), err.message);
  assert(err.message.includes('Carnot Quiz 2'), err.message);
  assertEquals(err.details?.candidates, ['Carnot Quiz 1', 'Carnot Quiz 2']);
});

Deno.test('PermanentHandles distinguishes tombstoned ("silinmiş.") from unknown ("bulunamadı.") codes', async () => {
  const handles = new PermanentHandles();
  const resolver = mockResolver({}, { T: ['b3f91a2c'] });

  const deletedErr = await assertRejects(
    () => handles.resolveArguments({ task: 'Tb3f91a2c' }, resolver),
    McpToolError,
  );
  assertEquals(deletedErr.code, 'NOT_FOUND');
  assertEquals(deletedErr.message, 'Tb3f91a2c silinmiş.');

  const missingErr = await assertRejects(
    () => handles.resolveArguments({ task: 'Tdeadbeef' }, resolver),
    McpToolError,
  );
  assertEquals(missingErr.code, 'NOT_FOUND');
  assertEquals(missingErr.message, 'Tdeadbeef bulunamadı.');
});

Deno.test('MAS codes (MP…, MG…) and Okul radarı codes (U…) never collide with permanent study handles', () => {
  for (const mas of ['MPb3f91a2c', 'MG12345678', 'MSdeadbeef', 'MAabcdef01']) {
    assertEquals(isMasCode(mas), true, mas);
    assertEquals(parsePermanentCode(mas), null, mas);
    assertEquals(isLegacySequentialHandle(mas), false, mas);
  }
  for (const school of ['U1a2b3c4d', 'Udeadbeef']) {
    assertEquals(isSchoolCode(school), true, school);
    assertEquals(parsePermanentCode(school), null, school);
    assertEquals(isLegacySequentialHandle(school), false, school);
  }

  // Extensible new prefixes A, O, B, Y are registered and parsed cleanly
  for (const prefix of ['A', 'O', 'B', 'Y'] as const) {
    assert(prefix in PERMANENT_CODE_SPECS, prefix);
    assertEquals(parsePermanentCode(`${prefix}1a2b3c4d`)?.prefix, prefix);
  }

  // Collector skips MAS, U, sentinel 'none', raw UUID in document, and free-text labels like Q1/q1/ENG 102
  const collected = collectHandleArgs({
    task: 'Tb3f91a2c',
    topic: 'none',
    document: '3f2c9a1e-7b4d-4c1a-9e8f-0a1b2c3d4e5f',
    restore: ['ENG 102'],
    pointTable: [{ label: 'Q1', points: 50 }],
    answers: [{ question: 'q1', choice: 1 }],
    files: ['MPb3f91a2c', 'U1a2b3c4d'],
  });
  assertEquals(collected.legacy, []);
  assertEquals(collected.codes.map((c) => c.normalized), ['Tb3f91a2c']);
});

Deno.test('Existing note wiki-links [[topic:<uuid>|Ad]] store UUIDs directly and need no migration', () => {
  const topicUuid = 'd1c00000-0000-4000-8000-000000000001';
  const taskUuid = 'b3f91a2c-0000-4000-8000-000000000002';
  const markdown = `Bak: [[topic:${topicUuid}|Carnot Çevrimi]] ve [[task:${taskUuid}|Carnot Quiz]].`;
  const links = parseWikiLinks(markdown);
  assertEquals(links.length, 2);
  assertEquals(links[0]?.kind, 'topic');
  assertEquals(links[0]?.target, topicUuid);
  assertEquals(links[0]?.alias, 'Carnot Çevrimi');
  assertEquals(links[1]?.kind, 'task');
  assertEquals(links[1]?.target, taskUuid);
  // Permanent handles derive cleanly from the exact UUIDs already kept in note links
  assertEquals(codeOf('K', links[0]!.target), 'Kd1c00000');
  assertEquals(codeOf('T', links[1]!.target), 'Tb3f91a2c');
});
