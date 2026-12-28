// Unit tests for Google Calendar sync (5.2, KARARLAR #6):
//   - Base URL resolution & OAuth URL scope (calendar.app.created)
//   - Desired event builder (exams timed & all-day, 90/30 min reminders, <DERS> · <iş>,
//     zero attendees, homeworks, optional 5.1 schedule with attend:false / validFrom-Until / exceptions)
//   - Content hash & sync diff (date change moves existing event via PATCH, never duplicates; deletions)
//   - HTTP client against a mock fetch (exchange, refresh, ensureCalendar, insert, patch + 404 recreate, delete + 404 ignore)
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { GCAL_SCOPE } from '../_shared/contracts/gcal.contract.ts';
import {
  addMinutesToLocalDateTime,
  buildDesiredCalendarEvents,
  buildGoogleAuthUrl,
  computeSyncDiff,
  createGoogleCalendarClient,
  formatEventSummary,
  hashEventPayload,
  resolveGoogleBaseUrls,
} from './gcal.ts';

const EXAM_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const BLOCK_ATTEND_ID = '33333333-3333-4333-8333-333333333333';
const BLOCK_SKIP_ID = '44444444-4444-4444-8444-444444444444';
const COURSE_ID = '55555555-5555-4555-8555-555555555555';

Deno.test('5.2 resolveGoogleBaseUrls respects env overrides and buildGoogleAuthUrl uses calendar.app.created', () => {
  const custom = resolveGoogleBaseUrls({
    GOOGLE_API_BASE_URL: 'http://172.17.0.1:56698/',
    GOOGLE_OAUTH_BASE_URL: 'http://172.17.0.1:56698///',
  });
  assertEquals(custom, {
    apiBase: 'http://172.17.0.1:56698',
    oauthBase: 'http://172.17.0.1:56698',
  });

  const url = new URL(
    buildGoogleAuthUrl({
      clientId: '12345.apps.googleusercontent.com',
      redirectUri: 'https://tekrar.app/mas',
      state: 'gcal:abcdef123456',
      codeChallenge: 'challenge',
    }),
  );
  assertEquals(url.searchParams.get('scope'), GCAL_SCOPE);
  assertEquals(url.searchParams.get('state'), 'gcal:abcdef123456');
  assertEquals(url.searchParams.get('access_type'), 'offline');
  assertEquals(url.searchParams.get('prompt'), 'consent');
});

Deno.test('5.2 formatEventSummary & addMinutesToLocalDateTime handle Turkish prefixes and midnight rollover', () => {
  assertEquals(formatEventSummary('ME 202', 'Vize 1'), 'ME 202 · Vize 1');
  assertEquals(formatEventSummary('ME 202', 'ME 202 Lab Teslimi'), 'ME 202 Lab Teslimi');
  assertEquals(formatEventSummary(null, 'Antrenman'), 'Antrenman');

  assertEquals(addMinutesToLocalDateTime('2026-12-10', '14:30', 90), {
    date: '2026-12-10',
    time: '16:00:00',
  });
  assertEquals(addMinutesToLocalDateTime('2026-12-10', '23:30', 90), {
    date: '2026-12-11',
    time: '01:00:00',
  });
});

Deno.test('5.2 buildDesiredCalendarEvents sets 90/30 min exam reminders, <DERS> · <iş>, no attendees, and respects attend/exceptions', async () => {
  // 2026-12-07 is Monday (ISO weekday 1)
  const desired = await buildDesiredCalendarEvents({
    today: '2026-12-07',
    timeZone: 'Europe/Istanbul',
    exams: [
      {
        id: EXAM_ID,
        courseLabel: 'ME 202',
        title: 'Vize 1',
        examDate: '2026-12-12',
        startTime: '14:00:00',
        durationMinutes: 100,
        location: 'M-204',
        kind: 'midterm',
      },
    ],
    homeworks: [
      {
        id: TASK_ID,
        courseLabel: 'MATH 212',
        title: 'HW 4',
        dueDate: '2026-12-11',
        estimatedMinutes: 90,
        source: 'homework',
      },
    ],
    syncSchedule: true,
    horizonDays: 7,
    scheduleBlocks: [
      {
        id: BLOCK_ATTEND_ID,
        courseId: COURSE_ID,
        courseLabel: 'ME 202',
        title: 'Ders',
        kind: 'lecture',
        weekday: 1, // Monday: 2026-12-07 and 2026-12-14
        startTime: '09:00',
        endTime: '10:50',
        location: 'D-201',
        isLab: false,
        attend: true,
        validFrom: '2026-12-01',
        validUntil: '2026-12-31',
      },
      {
        id: BLOCK_SKIP_ID,
        courseId: COURSE_ID,
        courseLabel: 'ME 202',
        title: 'Atlanan ders',
        kind: 'lecture',
        weekday: 1,
        startTime: '13:00',
        endTime: '14:50',
        location: null,
        isLab: false,
        attend: false, // Must NOT sync
        validFrom: null,
        validUntil: null,
      },
    ],
    scheduleExceptions: [
      {
        sessionId: BLOCK_ATTEND_ID,
        exceptionDate: '2026-12-14', // Cancelled second Monday
        cancelled: true,
      },
    ],
  });

  const examEvt = desired.find((e) => e.key === `exam:${EXAM_ID}`);
  assert(examEvt, 'exam event must exist');
  assertEquals(examEvt.payload.summary, 'ME 202 · Vize 1');
  assertEquals(examEvt.payload.location, 'M-204');
  assertEquals(examEvt.payload.start, { dateTime: '2026-12-12T14:00:00', timeZone: 'Europe/Istanbul' });
  assertEquals(examEvt.payload.end, { dateTime: '2026-12-12T15:40:00', timeZone: 'Europe/Istanbul' });
  assertEquals(examEvt.payload.reminders, {
    useDefault: false,
    overrides: [
      { method: 'popup', minutes: 90 },
      { method: 'popup', minutes: 30 },
    ],
  });
  assertEquals(examEvt.payload.extendedProperties.private.tekrarId, `exam:${EXAM_ID}`);
  assertEquals('attendees' in examEvt.payload, false);

  const hwEvt = desired.find((e) => e.key === `task:${TASK_ID}`);
  assert(hwEvt, 'homework event must exist');
  assertEquals(hwEvt.payload.summary, 'MATH 212 · HW 4');
  assertEquals(hwEvt.payload.start, { date: '2026-12-11' });
  assertEquals(hwEvt.payload.end, { date: '2026-12-12' });

  // Only 2026-12-07 should be generated for BLOCK_ATTEND_ID (2026-12-14 was cancelled; BLOCK_SKIP_ID has attend:false)
  const classKeys = desired.filter((e) => e.key.startsWith('class:')).map((e) => e.key);
  assertEquals(classKeys, [`class:${BLOCK_ATTEND_ID}:2026-12-07`]);
});

Deno.test('5.2 computeSyncDiff moves an exam in place when date changes (no duplicate) and deletes removed items', async () => {
  const first = await buildDesiredCalendarEvents({
    today: '2026-12-07',
    timeZone: 'Europe/Istanbul',
    exams: [
      {
        id: EXAM_ID,
        courseLabel: 'ME 202',
        title: 'Vize 1',
        examDate: '2026-12-12',
        startTime: '10:00',
        durationMinutes: 90,
        location: null,
        kind: 'midterm',
      },
    ],
    homeworks: [
      {
        id: TASK_ID,
        courseLabel: 'ME 202',
        title: 'HW 1',
        dueDate: '2026-12-10',
        estimatedMinutes: 60,
        source: 'homework',
      },
    ],
    syncSchedule: false,
  });

  // Initial sync: both created
  const diff1 = computeSyncDiff(first, []);
  assertEquals(diff1.toCreate.length, 2);
  assertEquals(diff1.toUpdate.length, 0);
  assertEquals(diff1.toDelete.length, 0);

  const existing = [
    { tekrarKey: first[0]!.key, googleEventId: 'g-exam-1', payloadHash: first[0]!.hash },
    { tekrarKey: first[1]!.key, googleEventId: 'g-hw-1', payloadHash: first[1]!.hash },
  ];

  // Re-sync with identical data: 0 creates/updates/deletes
  const diffSame = computeSyncDiff(first, existing);
  assertEquals(diffSame.unchanged.length, 2);
  assertEquals(diffSame.toCreate.length, 0);
  assertEquals(diffSame.toUpdate.length, 0);

  // Move exam to 2026-12-15 and delete homework
  const moved = await buildDesiredCalendarEvents({
    today: '2026-12-07',
    timeZone: 'Europe/Istanbul',
    exams: [
      {
        id: EXAM_ID,
        courseLabel: 'ME 202',
        title: 'Vize 1',
        examDate: '2026-12-15',
        startTime: '10:00',
        durationMinutes: 90,
        location: null,
        kind: 'midterm',
      },
    ],
    homeworks: [],
    syncSchedule: false,
  });

  assert(moved[0]!.hash !== first[0]!.hash, 'payload hash must change when exam date moves');
  const diffMoved = computeSyncDiff(moved, existing);
  assertEquals(diffMoved.toCreate.length, 0);
  assertEquals(diffMoved.toUpdate.length, 1);
  assertEquals(diffMoved.toUpdate[0]!.googleEventId, 'g-exam-1');
  assertEquals(diffMoved.toDelete.map((d) => d.googleEventId), ['g-hw-1']);
});

Deno.test('5.2 createGoogleCalendarClient handles create, patch, 404 recreate and 404 delete against mock fetch', async () => {
  const calls: { method: string; url: string }[] = [];
  const mockFetch: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    calls.push({ method, url });

    if (url.endsWith('/token') && method === 'POST') {
      return Promise.resolve(Response.json({ access_token: 'tok-1', refresh_token: 'ref-1' }));
    }
    if (url.endsWith('/calendar/v3/calendars') && method === 'POST') {
      return Promise.resolve(Response.json({ id: 'cal-tekrar' }));
    }
    if (url.endsWith('/calendars/cal-tekrar/events') && method === 'POST') {
      return Promise.resolve(Response.json({ id: 'evt-new' }));
    }
    if (url.endsWith('/events/evt-gone') && method === 'PATCH') {
      return Promise.resolve(new Response('Not Found', { status: 404 }));
    }
    if (url.endsWith('/events/evt-ok') && method === 'PATCH') {
      return Promise.resolve(Response.json({ id: 'evt-ok' }));
    }
    if (url.endsWith('/events/evt-del-gone') && method === 'DELETE') {
      return Promise.resolve(new Response('Gone', { status: 410 }));
    }
    return Promise.resolve(new Response('Not handled', { status: 500 }));
  };

  const client = createGoogleCalendarClient(
    { apiBase: 'http://mock.local', oauthBase: 'http://mock.local' },
    mockFetch,
  );
  const token = await client.refreshAccessToken({
    clientId: 'cid',
    clientSecret: 'csec',
    refreshToken: 'ref-0',
  });
  assertEquals(token, 'tok-1');

  const calId = await client.ensureCalendar({
    accessToken: token,
    existingCalendarId: null,
    summary: 'Tekrar',
    timeZone: 'Europe/Istanbul',
  });
  assertEquals(calId, 'cal-tekrar');

  const payload = {
    summary: 'ME 202 · Vize 1',
    description: 'Tür: Vize · Kaynak: Rondelet',
    start: { date: '2026-12-12' },
    end: { date: '2026-12-13' },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup' as const, minutes: 90 },
        { method: 'popup' as const, minutes: 30 },
      ],
    },
    extendedProperties: { private: { tekrarId: `exam:${EXAM_ID}` } },
  };
  assertEquals((await hashEventPayload(payload)).length, 64);

  const patched = await client.patchEvent(token, calId, 'evt-ok', payload);
  assertEquals(patched, { id: 'evt-ok', recreated: false });

  // 404 on PATCH triggers automatic recreation via POST
  const recreated = await client.patchEvent(token, calId, 'evt-gone', payload);
  assertEquals(recreated, { id: 'evt-new', recreated: true });

  // 410 on DELETE is treated as already deleted (no throw)
  await client.deleteEvent(token, calId, 'evt-del-gone');
  assert(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/events/evt-del-gone')));
});
