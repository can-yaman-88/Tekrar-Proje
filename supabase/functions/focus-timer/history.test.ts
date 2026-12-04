import { assertEquals } from 'jsr:@std/assert@1';
import { HISTORY_MAX_DAYS } from '../_shared/contracts/focus-timer.contract.ts';
import {
  buildHistory,
  clampHistorySince,
  courseLabel,
  type EntryHistoryRow,
  type StopwatchHistoryRow,
} from './history.ts';

const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const TOPIC = 'd0000000-0000-4000-8000-00000000000a';
const TASK = 'e0000000-0000-4000-8000-00000000000a';

const stopwatchRow = (over: Partial<StopwatchHistoryRow> & { id: string }): StopwatchHistoryRow => ({
  task_id: TASK,
  started_at: '2026-12-04T08:00:00.000Z',
  ended_at: '2026-12-04T08:45:00.000Z',
  minutes: 45,
  task: {
    title: 'Feynman sayfası',
    topic_id: TOPIC,
    topic: {
      id: TOPIC,
      title: 'Kafes sistemler',
      course: { id: COURSE, name: 'Statik', code: 'ME 201' },
    },
  },
  ...over,
});

const entryRow = (over: Partial<EntryHistoryRow> & { client_id: string }): EntryHistoryRow => ({
  started_at: '2026-12-04T09:00:00.000Z',
  ended_at: '2026-12-04T09:30:00.000Z',
  minutes: 30,
  course_id: COURSE,
  topic_id: TOPIC,
  task_id: TASK,
  course: { name: 'Statik', code: 'ME 201' },
  topic: { title: 'Kafes sistemler' },
  task: { title: 'Feynman sayfası' },
  ...over,
});

Deno.test('courseLabel prefers a non-blank code and falls back to the course name', () => {
  assertEquals(courseLabel({ name: 'Statik', code: 'ME 201' }), 'ME 201');
  assertEquals(courseLabel({ name: 'Statik', code: '  ME 201  ' }), 'ME 201');
  assertEquals(courseLabel({ name: 'Statik', code: '' }), 'Statik');
  assertEquals(courseLabel({ name: 'Statik', code: '   ' }), 'Statik');
  assertEquals(courseLabel({ name: 'Statik', code: null }), 'Statik');
  assertEquals(courseLabel(null), null);
});

Deno.test('clampHistorySince keeps recent timestamps and clamps older ones to HISTORY_MAX_DAYS', () => {
  const now = new Date('2026-12-04T12:00:00.000Z');
  const floor = new Date(now.getTime() - HISTORY_MAX_DAYS * 86_400_000).toISOString();

  assertEquals(clampHistorySince('2026-11-01T10:00:00+03:00', now), '2026-11-01T07:00:00.000Z');
  assertEquals(clampHistorySince('2020-01-01T00:00:00Z', now), floor);
});

Deno.test('stopwatch stretches map every field and drop open or zero-minute rows', () => {
  const result = buildHistory(
    [
      stopwatchRow({ id: 'sw-1' }),
      stopwatchRow({ id: 'sw-open', ended_at: null, minutes: null }),
      stopwatchRow({ id: 'sw-zero', minutes: 0 }),
    ],
    [],
    10,
  );
  assertEquals(result.truncated, false);
  assertEquals(result.items, [
    {
      id: 'sw-1',
      source: 'stopwatch',
      startedAt: '2026-12-04T08:00:00.000Z',
      endedAt: '2026-12-04T08:45:00.000Z',
      minutes: 45,
      courseId: COURSE,
      courseLabel: 'ME 201',
      topicId: TOPIC,
      topicTitle: 'Kafes sistemler',
      taskId: TASK,
      taskTitle: 'Feynman sayfası',
    },
  ]);
});

Deno.test('an entry with no course has an all-null subject; blank course codes fall back to name', () => {
  const result = buildHistory(
    [],
    [
      entryRow({
        client_id: 'entry-loose',
        started_at: '2026-12-04T10:00:00.000Z',
        ended_at: '2026-12-04T10:20:00.000Z',
        minutes: 20,
        course_id: null,
        topic_id: null,
        task_id: null,
        course: null,
        topic: null,
        task: null,
      }),
      entryRow({
        client_id: 'entry-course',
        started_at: '2026-12-04T09:00:00.000Z',
        ended_at: '2026-12-04T09:30:00.000Z',
        minutes: 30,
        topic_id: null,
        task_id: null,
        course: { name: 'Termodinamik', code: '   ' },
        topic: null,
        task: null,
      }),
    ],
    10,
  );
  assertEquals(result.truncated, false);
  assertEquals(result.items, [
    {
      id: 'entry-loose',
      source: 'entry',
      startedAt: '2026-12-04T10:00:00.000Z',
      endedAt: '2026-12-04T10:20:00.000Z',
      minutes: 20,
      courseId: null,
      courseLabel: null,
      topicId: null,
      topicTitle: null,
      taskId: null,
      taskTitle: null,
    },
    {
      id: 'entry-course',
      source: 'entry',
      startedAt: '2026-12-04T09:00:00.000Z',
      endedAt: '2026-12-04T09:30:00.000Z',
      minutes: 30,
      courseId: COURSE,
      courseLabel: 'Termodinamik',
      topicId: null,
      topicTitle: null,
      taskId: null,
      taskTitle: null,
    },
  ]);
});

Deno.test('stopwatch and entry stretches merge newest first with deterministic id tie-breaking', () => {
  const result = buildHistory(
    [
      stopwatchRow({ id: 'b-tie', started_at: '2026-12-04T10:00:00Z' }),
      stopwatchRow({ id: 'oldest', started_at: '2026-12-03T18:00:00Z' }),
    ],
    [
      entryRow({ client_id: 'newest', started_at: '2026-12-04T11:00:00Z' }),
      // Same instant as b-tie, written with an offset.
      entryRow({ client_id: 'a-tie', started_at: '2026-12-04T13:00:00+03:00' }),
    ],
    10,
  );
  assertEquals(result.truncated, false);
  assertEquals(
    result.items.map((item) => [item.id, item.source]),
    [
      ['newest', 'entry'],
      ['a-tie', 'entry'],
      ['b-tie', 'stopwatch'],
      ['oldest', 'stopwatch'],
    ],
  );
});

Deno.test('buildHistory cuts to the limit and reports truncation from either source or the merge', () => {
  // Exact fit: not truncated.
  const exact = buildHistory(
    [stopwatchRow({ id: 'sw-1', started_at: '2026-12-04T09:00:00Z' })],
    [entryRow({ client_id: 'en-1', started_at: '2026-12-04T10:00:00Z' })],
    2,
  );
  assertEquals(exact.truncated, false);
  assertEquals(exact.items.map((item) => item.id), ['en-1', 'sw-1']);

  // Neither query exceeds limit=3, but their merge (4 items) does.
  const mergedOver = buildHistory(
    [
      stopwatchRow({ id: 'sw-2', started_at: '2026-12-04T11:00:00Z' }),
      stopwatchRow({ id: 'sw-1', started_at: '2026-12-04T08:00:00Z' }),
    ],
    [
      entryRow({ client_id: 'en-2', started_at: '2026-12-04T10:00:00Z' }),
      entryRow({ client_id: 'en-1', started_at: '2026-12-04T09:00:00Z' }),
    ],
    3,
  );
  assertEquals(mergedOver.truncated, true);
  assertEquals(mergedOver.items.map((item) => item.id), ['sw-2', 'en-2', 'en-1']);

  // Single query returned limit + 1 rows (even if one row is skipped).
  const sourceOver = buildHistory(
    [
      stopwatchRow({ id: 'sw-3', started_at: '2026-12-04T11:00:00Z' }),
      stopwatchRow({ id: 'sw-2', started_at: '2026-12-04T10:00:00Z' }),
      stopwatchRow({ id: 'sw-zero', started_at: '2026-12-04T09:00:00Z', minutes: 0 }),
    ],
    [],
    2,
  );
  assertEquals(sourceOver.truncated, true);
  assertEquals(sourceOver.items.map((item) => item.id), ['sw-3', 'sw-2']);
});
