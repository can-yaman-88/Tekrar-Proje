import { assert, assertEquals } from 'jsr:@std/assert@1';
import { cleanNoteTags, editedBody, overlapOf, searchWords } from './tools-library.ts';
import { describeSchoolRow, resolveSchoolCodes, schoolCode, type SchoolRow, schoolRowsFor } from './tools-school.ts';

Deno.test('a note edit: one way at a time, and a replacement must find its text exactly once', () => {
  assertEquals(editedBody('a b', { replace: [{ find: 'b', with: 'c' }] }), { body: 'a c' });
  assertEquals(editedBody('metin\n', { append: 'ek' }), { body: 'metin\n\nek' });
  assertEquals(editedBody('', { append: 'ek' }), { body: 'ek' });
  assertEquals(editedBody('eski', { markdown: 'yeni' }), { body: 'yeni' });
  assert('error' in editedBody('a a', { replace: [{ find: 'a', with: 'b' }] }));
  assert('error' in editedBody('a', { replace: [{ find: 'z', with: 'b' }] }));
  assert('error' in editedBody('a', { markdown: 'b', append: 'c' }));
  assert('error' in editedBody('a', { markdown: 'x'.repeat(100_001) }));
});

Deno.test('tags lose their # and repeats, Turkish case aside', () => {
  assertEquals(cleanNoteTags(['#Isı', ' ısı ', '', 'vize']), ['Isı', 'vize']);
});

Deno.test('search words cannot break out of a PostgREST filter', () => {
  assertEquals(searchWords('a,b.or(id.eq.1)%_'), 'a b.or id.eq.1');
});

Deno.test('a row named in two opposite lists is found', () => {
  assertEquals(overlapOf(['a', 'b'], ['b'], ['c']), ['b']);
  assertEquals(overlapOf(['a'], ['b']), []);
});

const ID_A = '1a2b3c4d-0000-4000-8000-000000000001';
const ID_B = '9f8e7d6c-0000-4000-8000-000000000002';
const row = (over: Partial<SchoolRow>): SchoolRow => ({
  id: ID_A,
  kind: 'assignment',
  title: 'Lab raporu',
  body: null,
  url: null,
  due_at: '2026-11-20T20:59:00Z',
  posted_at: null,
  status: 'pending',
  proposal: null,
  course: { name: 'Kimya' },
  daily_log: null,
  ...over,
});

Deno.test('school codes name one update, in any conversation', () => {
  assertEquals(schoolCode(ID_A), 'U1a2b3c4d');
  assertEquals(resolveSchoolCodes(['U1A2B3C4D', '[u9f8e7d6c]', 'U00000000', 'T12'], [ID_A, ID_B]), { ids: [ID_A, ID_B], unknown: ['U00000000', 'T12'] });
  const twin = '1a2b3c4d-1111-4000-8000-000000000003';
  assertEquals(resolveSchoolCodes(['U1a2b3c4d'], [ID_A, twin]).ids, []);
});

Deno.test('the views follow the Radar page: an undone update is back, attendance stays hidden', () => {
  const rows = [
    row({ id: ID_A, status: 'applied', daily_log: { reverted_at: '2026-11-10T00:00:00Z' } }),
    row({ id: ID_B, kind: 'event', title: 'Attendance', due_at: '2026-11-19T08:00:00Z' }),
  ];
  assertEquals(schoolRowsFor(rows, 'inbox', '2026-11-18', 'Europe/Istanbul', false).map((item) => item.id), [ID_A]);
  assertEquals(schoolRowsFor(rows, 'inbox', '2026-11-18', 'Europe/Istanbul', true).map((item) => item.id), [ID_B, ID_A]);
  assertEquals(schoolRowsFor(rows, 'applied', '2026-11-18', 'Europe/Istanbul', true), []);
  const old = row({ status: 'dismissed', due_at: '2026-11-01T08:00:00Z' });
  assertEquals(schoolRowsFor([old], 'dismissed', '2026-11-18', 'Europe/Istanbul', true), []);
});

Deno.test('an update reads with its code, its day on the student\'s clock and what is suggested', () => {
  const text = describeSchoolRow(
    row({
      due_at: '2026-11-18T21:30:00Z',
      proposal: {
        summary: 'Rapor teslimi.',
        lines: ['Ödev olarak ekle'],
        changes: { plannedWork: [], examChanges: [], examScopes: [], taskNotes: [] },
      },
    }),
    '2026-11-18',
    'Europe/Istanbul',
  );
  assert(text.includes('[U1a2b3c4d] Ödev · Kimya — Lab raporu'));
  assert(text.includes('son gün 2026-11-19 (daysAhead 1)'));
  assert(text.includes('Öneri: Ödev olarak ekle'));
  assert(describeSchoolRow(row({}), '2026-11-18', 'UTC').includes('yalnızca bilgi'));
});
