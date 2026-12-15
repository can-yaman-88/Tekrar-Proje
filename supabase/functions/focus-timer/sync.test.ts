import { assertEquals } from 'jsr:@std/assert@1';
import type { FocusSessionUpsert } from '../_shared/contracts/focus-timer.contract.ts';
import { hashToken, sortUpserts } from './sync.ts';

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const OTHER_COURSE = 'c0000000-0000-4000-8000-00000000000b';
const TOPIC = 'd0000000-0000-4000-8000-00000000000a';
const NOW = new Date('2026-10-02T12:00:00Z');

const upsert = (clientId: string, patch: Partial<FocusSessionUpsert> = {}): FocusSessionUpsert => ({
  clientId,
  courseId: COURSE,
  topicId: TOPIC,
  taskId: null,
  kind: 'timer',
  startedAt: '2026-10-02T09:00:00+03:00',
  endedAt: '2026-10-02T09:50:00+03:00',
  minutes: 50,
  ...patch,
});

const courses = new Set([COURSE, OTHER_COURSE]);
const topics = new Map([[TOPIC, COURSE]]);
const NO_READ_ONLY = new Set<string>();

Deno.test('a stretch on a known course and topic is stored as sent, in UTC', () => {
  const result = sortUpserts(
    USER,
    [upsert('11111111-0000-4000-8000-000000000001')],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rejected, []);
  assertEquals(result.topicDropped, []);
  assertEquals(result.taskDropped, []);
  assertEquals(result.courseDropped, []);
  assertEquals(result.rows, [
    {
      user_id: USER,
      client_id: '11111111-0000-4000-8000-000000000001',
      course_id: COURSE,
      topic_id: TOPIC,
      task_id: null,
      kind: 'timer',
      origin: 'timer',
      started_at: '2026-10-02T06:00:00.000Z',
      ended_at: '2026-10-02T06:50:00.000Z',
      minutes: 50,
    },
  ]);
});

Deno.test('a deleted course keeps the stretch with no course, topic or task', () => {
  const id = '11111111-0000-4000-8000-000000000002';
  const result = sortUpserts(
    USER,
    [upsert(id, { courseId: 'c0000000-0000-4000-8000-0000000000ff' })],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rejected, []);
  assertEquals(result.courseDropped, [id]);
  assertEquals(result.topicDropped, []);
  assertEquals(result.taskDropped, []);
  assertEquals(result.rows, [
    {
      user_id: USER,
      client_id: id,
      course_id: null,
      topic_id: null,
      task_id: null,
      kind: 'timer',
      origin: 'timer',
      started_at: '2026-10-02T06:00:00.000Z',
      ended_at: '2026-10-02T06:50:00.000Z',
      minutes: 50,
    },
  ]);
});

Deno.test('a null course is accepted with no subject, and a stray topic is dropped', () => {
  const cleanId = '11111111-0000-4000-8000-000000000010';
  const strayTopicId = '11111111-0000-4000-8000-000000000011';
  const result = sortUpserts(
    USER,
    [
      upsert(cleanId, { courseId: null, topicId: null }),
      upsert(strayTopicId, { courseId: null, topicId: TOPIC }),
    ],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rejected, []);
  assertEquals(result.courseDropped, []);
  assertEquals(result.topicDropped, [strayTopicId]);
  assertEquals(
    result.rows.map((row) => [row.client_id, row.course_id, row.topic_id, row.task_id, row.origin]),
    [
      [cleanId, null, null, null, 'timer'],
      [strayTopicId, null, null, null, 'timer'],
    ],
  );
});

Deno.test('a topic that is gone or belongs elsewhere leaves the time with the course', () => {
  const result = sortUpserts(
    USER,
    [
      upsert('11111111-0000-4000-8000-000000000003', { topicId: 'd0000000-0000-4000-8000-0000000000ff' }),
      upsert('11111111-0000-4000-8000-000000000004', { courseId: OTHER_COURSE }),
    ],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rows.map((row) => [row.topic_id, row.origin]), [
    [null, 'timer'],
    [null, 'timer'],
  ]);
  assertEquals(result.topicDropped, ['11111111-0000-4000-8000-000000000003', '11111111-0000-4000-8000-000000000004']);
});

Deno.test('impossible times are refused', () => {
  const result = sortUpserts(
    USER,
    [
      upsert('11111111-0000-4000-8000-000000000005', { endedAt: '2026-10-02T08:00:00+03:00' }),
      upsert('11111111-0000-4000-8000-000000000006', { endedAt: '2026-10-03T09:00:00+03:00' }),
    ],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rows, []);
  assertEquals(result.courseDropped, []);
  assertEquals(result.topicDropped, []);
  assertEquals(result.taskDropped, []);
  assertEquals(
    result.rejected.map((entry) => entry.reason),
    ['invalid_time', 'invalid_time'],
  );
});

Deno.test('the same stretch twice in one batch keeps the later version', () => {
  const result = sortUpserts(
    USER,
    [upsert('11111111-0000-4000-8000-000000000007'), upsert('11111111-0000-4000-8000-000000000007', { minutes: 30 })],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rows.length, 1);
  assertEquals(result.rows[0]?.minutes, 30);
  assertEquals(result.rows[0]?.origin, 'timer');
});

const TASK = 'e0000000-0000-4000-8000-00000000000a';
const OTHER_TOPIC = 'd0000000-0000-4000-8000-00000000000b';

Deno.test('a known task files the stretch under its own topic and course', () => {
  const result = sortUpserts(
    USER,
    // The timer still had an old topic/course cached for it.
    [upsert('11111111-0000-4000-8000-000000000008', { taskId: TASK, courseId: COURSE, topicId: TOPIC })],
    courses,
    topics,
    new Map([[TASK, { topicId: OTHER_TOPIC, courseId: OTHER_COURSE }]]),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rejected, []);
  assertEquals(result.taskDropped, []);
  assertEquals(result.topicDropped, []);
  assertEquals(result.courseDropped, []);
  assertEquals(
    [result.rows[0]?.task_id, result.rows[0]?.topic_id, result.rows[0]?.course_id, result.rows[0]?.origin],
    [TASK, OTHER_TOPIC, OTHER_COURSE, 'timer'],
  );
});

Deno.test('a null course with a known task is still placed by the task', () => {
  const result = sortUpserts(
    USER,
    [upsert('11111111-0000-4000-8000-000000000012', { taskId: TASK, courseId: null, topicId: null })],
    courses,
    topics,
    new Map([[TASK, { topicId: OTHER_TOPIC, courseId: OTHER_COURSE }]]),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rejected, []);
  assertEquals(result.taskDropped, []);
  assertEquals(result.topicDropped, []);
  assertEquals(result.courseDropped, []);
  assertEquals(
    [result.rows[0]?.task_id, result.rows[0]?.topic_id, result.rows[0]?.course_id, result.rows[0]?.origin],
    [TASK, OTHER_TOPIC, OTHER_COURSE, 'timer'],
  );
});

Deno.test('a deleted task leaves the time with the topic it was sent with', () => {
  const result = sortUpserts(
    USER,
    [upsert('11111111-0000-4000-8000-000000000009', { taskId: TASK })],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.taskDropped, ['11111111-0000-4000-8000-000000000009']);
  assertEquals(
    [result.rows[0]?.task_id, result.rows[0]?.topic_id, result.rows[0]?.course_id, result.rows[0]?.origin],
    [null, TOPIC, COURSE, 'timer'],
  );
});

Deno.test('a clientId owned by a Tekrar entry is rejected as read_only and not written', () => {
  const readOnlyId = '11111111-0000-4000-8000-000000000013';
  const writableId = '11111111-0000-4000-8000-000000000014';
  const result = sortUpserts(
    USER,
    [
      upsert(readOnlyId, { courseId: 'c0000000-0000-4000-8000-0000000000ff', taskId: TASK }),
      upsert(writableId),
    ],
    courses,
    topics,
    new Map(),
    new Set([readOnlyId]),
    NOW,
  );
  assertEquals(result.rejected, [{ clientId: readOnlyId, reason: 'read_only' }]);
  assertEquals(result.courseDropped, []);
  assertEquals(result.taskDropped, []);
  assertEquals(result.topicDropped, []);
  assertEquals(result.rows.map((row) => [row.client_id, row.origin]), [[writableId, 'timer']]);
});

Deno.test('the token hash matches what Postgres stores', async () => {
  // select encode(sha256(convert_to('abc', 'UTF8')), 'hex')
  assertEquals(await hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

Deno.test('R-22: more focus minutes than the stretch spans are refused', () => {
  const sent = upsert('11111111-0000-4000-8000-000000000042');
  const span = Math.ceil((Date.parse(sent.endedAt) - Date.parse(sent.startedAt)) / 60_000);
  const result = sortUpserts(
    USER,
    [
      { ...sent, minutes: span },
      { ...upsert('11111111-0000-4000-8000-000000000043'), minutes: span + 600 },
    ],
    courses,
    topics,
    new Map(),
    NO_READ_ONLY,
    NOW,
  );
  assertEquals(result.rows.map((row) => row.client_id), ['11111111-0000-4000-8000-000000000042']);
  assertEquals(result.rejected, [{ clientId: '11111111-0000-4000-8000-000000000043', reason: 'invalid_time' }]);
});
