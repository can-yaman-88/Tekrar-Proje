// Faz 4 end-to-end integration tests against a live Supabase stack
// (SARTNAME 5.1, 5.2 with local mock Google API server, 7.1, 7.2, 7.3, 7.4 + WRITE_DISABLED).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays, isoWeekday } from '../../_shared/domain/dates.ts';
import { masCode } from '../mas/codes.ts';
import { codeOf } from '../permanent-handles.ts';
import {
  IT_ENABLED,
  IT_URL,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopics(
  f: TestFixture,
  courseName: string,
  code: string,
  topics: readonly { title: string; chapter?: string; week?: number }[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code })
    .select('id')
    .single();
  if (cErr) throw new Error(cErr.message);

  const { data: rows, error: tErr } = await f.service
    .from('topics')
    .insert(
      topics.map((t, idx) => ({
        user_id: f.userId,
        course_id: course.id,
        title: t.title,
        chapter: t.chapter ?? null,
        week_number: t.week ?? idx + 1,
        position: idx,
        in_study_cycle: true,
      })),
    )
    .select('id');
  if (tErr) throw new Error(tErr.message);
  return { courseId: course.id, topicIds: rows.map((r) => r.id) };
}

interface MockGoogleEventRecord {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; timeZone?: string; date?: string };
  end?: { dateTime?: string; timeZone?: string; date?: string };
  attendees?: unknown[];
  reminders?: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] };
  extendedProperties?: { private?: { tekrarId?: string } };
}

interface MockGoogleServer {
  calendars: Map<string, { id: string; summary: string; timeZone?: string }>;
  events: Map<string, MockGoogleEventRecord>;
  requests: { method: string; path: string }[];
  postEventCount: number;
  patchEventCount: number;
  deleteEventCount: number;
  close(): Promise<void>;
}

/**
 * Local mock Google OAuth + Calendar v3 server bound on 0.0.0.0:56698 so Dockerized
 * Edge Functions with GOOGLE_API_BASE_URL / GOOGLE_OAUTH_BASE_URL = http://172.17.0.1:56698
 * exercise the real HTTP client end-to-end without calling external Google servers.
 */
function startMockGoogleServer(port = 56698): MockGoogleServer {
  let calSeq = 0;
  let evtSeq = 0;
  const state: MockGoogleServer = {
    calendars: new Map(),
    events: new Map(),
    requests: [],
    postEventCount: 0,
    patchEventCount: 0,
    deleteEventCount: 0,
    close: async () => {},
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const server = Deno.serve(
    { hostname: '0.0.0.0', port, onListen: () => {} },
    async (req) => {
      const url = new URL(req.url);
      const path = url.pathname;
      state.requests.push({ method: req.method, path });

      if (req.method === 'POST' && path === '/token') {
        await req.text();
        return json({
          access_token: 'mock-access-token-123',
          refresh_token: 'mock-refresh-token-123456',
          expires_in: 3600,
          token_type: 'Bearer',
        });
      }

      if (req.method === 'POST' && path === '/calendar/v3/calendars') {
        const body = (await req.json()) as { summary?: string; timeZone?: string };
        const id = `mock_cal_${++calSeq}`;
        const record = { id, summary: body.summary ?? '', timeZone: body.timeZone };
        state.calendars.set(id, record);
        return json(record);
      }

      const calMatch = /^\/calendar\/v3\/calendars\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && calMatch) {
        const calId = decodeURIComponent(calMatch[1]!);
        const cal = state.calendars.get(calId);
        return cal ? json(cal) : json({ error: { message: 'Not found' } }, 404);
      }

      const eventsMatch = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(path);
      if (eventsMatch) {
        if (req.method === 'GET') {
          return json({ items: [...state.events.values()] });
        }
        if (req.method === 'POST') {
          const payload = (await req.json()) as Omit<MockGoogleEventRecord, 'id'>;
          const id = `mock_evt_${++evtSeq}`;
          const saved: MockGoogleEventRecord = { id, ...payload };
          state.events.set(id, saved);
          state.postEventCount += 1;
          return json(saved);
        }
      }

      const eventItemMatch = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(path);
      if (eventItemMatch) {
        const evtId = decodeURIComponent(eventItemMatch[2]!);
        if (req.method === 'PATCH') {
          if (!state.events.has(evtId)) {
            await req.text();
            return json({ error: { message: 'Not found' } }, 404);
          }
          const payload = (await req.json()) as Omit<MockGoogleEventRecord, 'id'>;
          const updated: MockGoogleEventRecord = { id: evtId, ...payload };
          state.events.set(evtId, updated);
          state.patchEventCount += 1;
          return json(updated);
        }
        if (req.method === 'DELETE') {
          state.events.delete(evtId);
          state.deleteEventCount += 1;
          return new Response(null, { status: 204 });
        }
      }

      await req.text();
      return json({ error: { message: `Unhandled mock route: ${req.method} ${path}` } }, 404);
    },
  );

  state.close = async () => {
    await server.shutdown();
  };
  return state;
}

// ---------------------------------------------------------------------------
// 5.1 manage_schedule (B…, attend:false, course-less, exceptions, 08:00–02:30)
//     + mas_get_day free windows deducting attending blocks & timed routines
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · 5.1 manage_schedule (attend:false, course-less, exception, overnight window) & mas_get_day freeWindows',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'Entropi', chapter: 'Ch7', week: 7 },
      ]);
      const courseHandle = codeOf('D', courseId);
      const targetDay = addDays(f.today, 1);
      const targetWeekday = isoWeekday(targetDay);

      // 1. Create lecture (attend:true), skipped lecture (attend:false), course-less training, and overnight window 08:00–02:30
      const sched = await f.mcp.callTool('manage_schedule', {
        create: [
          { course: courseHandle, kind: 'lecture', weekday: targetWeekday, startTime: '09:00', endTime: '11:00', location: 'B-201', attend: true },
          { course: courseHandle, kind: 'lecture', weekday: targetWeekday, startTime: '13:00', endTime: '15:00', attend: false },
          { title: 'Yüzme antrenmanı', kind: 'training', weekday: targetWeekday, startTime: '18:00', endTime: '19:30', attend: true },
        ],
        dayWindow: { start: '08:00', end: '02:30' },
      });
      assertEquals(sched.isError, false, sched.text);
      const blocks = sched.structured.blocks as { handle: string; kind: string; attend: boolean; startTime: string }[];
      assertEquals(blocks.length, 3);
      for (const b of blocks) assert(b.handle.startsWith('B'), `expected B… handle, got ${b.handle}`);
      assertEquals(sched.structured.dayWindow, { start: '08:00', end: '02:30' });

      const attendingLecture = blocks.find((b) => b.startTime === '09:00')!;
      const trainingBlock = blocks.find((b) => b.kind === 'training')!;

      // 2. Add a timed MAS routine on targetWeekday (16:00, 60 dk)
      const rut = await f.mcp.callTool('mas_manage_routines', {
        create: [{ title: 'Proje çalışma bloğu', weekdays: [targetWeekday], time: '16:00', minutes: 60 }],
      });
      assertEquals(rut.isError, false, rut.text);

      // 3. mas_get_day free windows must subtract 09:00–11:00, 16:00–17:00 routine, 18:00–19:30 training,
      //    keep 13:00–15:00 (attend:false) free, and extend overnight until 02:30
      const dayRes = await f.mcp.callTool('mas_get_day', { date: targetDay });
      assertEquals(dayRes.isError, false, dayRes.text);
      assertEquals(dayRes.structured.dayWindow, { start: '08:00', end: '02:30' });
      const windows = dayRes.structured.freeWindows as { start: string; end: string; minutes: number }[];
      assertEquals(
        windows.map((w) => `${w.start}-${w.end}`),
        ['08:00-09:00', '11:00-16:00', '17:00-18:00', '19:30-02:30'],
        `unexpected freeWindows:\n${dayRes.text}`,
      );
      assertEquals(windows[3]?.minutes, 420);

      // 4. Cancel the 09:00–11:00 lecture on targetDay via exception -> 08:00–16:00 merges into one free window
      const excRes = await f.mcp.callTool('manage_schedule', {
        exceptions: [{ block: attendingLecture.handle, date: targetDay, cancelled: true, note: 'Hoca şehir dışında' }],
        update: [{ block: trainingBlock.handle, location: 'Olimpik Havuz' }],
      });
      assertEquals(excRes.isError, false, excRes.text);

      const dayAfterExc = await f.mcp.callTool('mas_get_day', { date: targetDay });
      assertEquals(dayAfterExc.isError, false, dayAfterExc.text);
      const windowsAfter = dayAfterExc.structured.freeWindows as { start: string; end: string; minutes: number }[];
      assertEquals(
        windowsAfter.map((w) => `${w.start}-${w.end}`),
        ['08:00-16:00', '17:00-18:00', '19:30-02:30'],
        `cancelled exception did not reopen 09:00–11:00:\n${dayAfterExc.text}`,
      );
    });
  },
});

// ---------------------------------------------------------------------------
// 5.2 Google Calendar sync via local mock Google server
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · 5.2 Google Calendar sync: separate calendar, 90/30 reminders, move exam -> single PATCH (no duplicate), delete -> DELETE',
  ignore: !IT_ENABLED,
  async fn() {
    const mock = startMockGoogleServer(56698);
    try {
      await withTestUser(async (f) => {
        const { courseId, topicIds } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
          { title: 'Entropi', chapter: 'Ch7', week: 7 },
        ]);
        const courseHandle = codeOf('D', courseId);

        // Configure shared Google OAuth client + separate calendar refresh token in Vault
        const { error: clientErr } = await f.user.rpc('set_gmail_client', {
          p_client_id: '1234567890.apps.googleusercontent.com',
          p_client_secret: 'test-gcal-secret-123456',
        });
        if (clientErr) throw new Error(`set_gmail_client failed: ${clientErr.message}`);

        const { error: credErr } = await f.service.rpc('set_gcal_credentials', {
          p_user_id: f.userId,
          p_refresh_token: 'mock-gcal-refresh-token-123456',
          p_calendar_name: 'Tekrar',
        });
        if (credErr) throw new Error(`set_gcal_credentials failed: ${credErr.message}`);

        // Reset dirty_at so we can verify DB dirty trigger on a direct homework write
        await f.service
          .from('google_calendar_links')
          .update({ dirty_at: null })
          .eq('user_id', f.userId);

        const hwDate = addDays(f.today, 5);
        const { error: hwErr } = await f.service.from('tasks').insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'Ödev 1',
          type: 'problem_set',
          source: 'homework',
          due_date: hwDate,
          estimated_minutes: 60,
        });
        if (hwErr) throw new Error(`seed homework failed: ${hwErr.message}`);

        const statusBefore = await f.mcp.callTool('calendar_sync', { action: 'status' });
        assertEquals(statusBefore.isError, false, statusBefore.text);
        const stBefore = statusBefore.structured.status as { connected: boolean; dirtyAt: string | null; calendarName: string };
        assertEquals(stBefore.connected, true);
        // The link has no calendar yet: the one about to be made carries the app's name, not the column's default.
        assertEquals(stBefore.calendarName, 'Rondelet');
        assert(stBefore.dirtyAt !== null, 'homework insert must mark google_calendar_links.dirty_at');

        // 1. Create exam via manage_exams and sync to mock Google server
        const examDate1 = addDays(f.today, 9);
        const examCreate = await f.mcp.callTool('manage_exams', {
          mode: 'apply',
          create: [
            {
              course: courseHandle,
              title: 'Vize 1',
              kind: 'midterm',
              date: examDate1,
              startTime: '10:30',
              durationMinutes: 90,
              location: 'B-204',
            },
          ],
        });
        assertEquals(examCreate.isError, false, examCreate.text);
        const createResults = examCreate.structured.results as { handle?: string }[];
        const examHandle = createResults[0]?.handle;
        assert(examHandle && examHandle.startsWith('S'), `expected S… exam handle, got ${examHandle}`);

        const firstRun = await f.mcp.callTool('calendar_sync', { action: 'run' });
        assertEquals(firstRun.isError, false, firstRun.text);
        assertEquals((firstRun.structured.result as { synced: boolean }).synced, true);

        // Verify the separate calendar + 2 events (exam + homework), zero duplicates
        assertEquals(mock.calendars.size, 1, 'must create exactly one calendar');
        assertEquals([...mock.calendars.values()][0]?.summary, 'Rondelet');
        assertEquals(mock.events.size, 2, 'must have exactly 1 exam + 1 homework event');
        assertEquals(mock.postEventCount, 2);

        const examEvt = [...mock.events.values()].find((e) => e.extendedProperties?.private?.tekrarId?.startsWith('exam:'));
        const hwEvt = [...mock.events.values()].find((e) => e.extendedProperties?.private?.tekrarId?.startsWith('task:'));
        assert(examEvt, 'exam event missing on mock Google server');
        assert(hwEvt, 'homework event missing on mock Google server');
        assertEquals(examEvt.summary, 'ME 202 · Vize 1');
        assertEquals(examEvt.location, 'B-204');
        assertEquals(examEvt.start?.dateTime, `${examDate1}T10:30:00`);
        assertEquals(examEvt.end?.dateTime, `${examDate1}T12:00:00`);
        assertEquals(examEvt.reminders?.useDefault, false);
        assertEquals(
          (examEvt.reminders?.overrides ?? []).map((o) => o.minutes),
          [90, 30],
        );
        assertEquals(examEvt.attendees, undefined, 'calendar events must never include attendees');
        assertEquals(hwEvt.summary, 'ME 202 · Ödev 1');
        assertEquals(hwEvt.start?.date, hwDate);
        const originalExamEventId = examEvt.id;

        // 2. Move exam date + location via manage_exams -> single PATCH moves the same event, NO duplicate created
        const examDate2 = addDays(f.today, 14);
        const examMove = await f.mcp.callTool('manage_exams', {
          mode: 'apply',
          update: [{ exam: examHandle, date: examDate2, location: 'C-101' }],
        });
        assertEquals(examMove.isError, false, examMove.text);

        const secondRun = await f.mcp.callTool('calendar_sync', { action: 'run' });
        assertEquals(secondRun.isError, false, secondRun.text);
        assertEquals((secondRun.structured.result as { synced: boolean }).synced, true);

        assertEquals(mock.events.size, 2, 'moving exam date must NOT create a duplicate event');
        assertEquals(mock.postEventCount, 2, 'moving exam date must use PATCH, not a second POST');
        assert(mock.patchEventCount >= 1, 'expected at least one PATCH request');
        const movedEvt = mock.events.get(originalExamEventId);
        assert(movedEvt, 'original exam event id should remain in place after PATCH');
        assertEquals(movedEvt.start?.dateTime, `${examDate2}T10:30:00`);
        assertEquals(movedEvt.location, 'C-101');

        // 3. Re-running with no changes is a complete no-op
        const noopRun = await f.mcp.callTool('calendar_sync', { action: 'run' });
        assertEquals(noopRun.isError, false, noopRun.text);
        const noopResult = noopRun.structured.result as { created: number; updated: number; deleted: number; unchanged: number };
        assertEquals(noopResult.created, 0);
        assertEquals(noopResult.updated, 0);
        assertEquals(noopResult.deleted, 0);
        assertEquals(noopResult.unchanged, 2);

        // 4. Delete exam -> sync deletes it from Google Calendar
        const examDel = await f.mcp.callTool('manage_exams', {
          mode: 'apply',
          delete: [examHandle],
        });
        assertEquals(examDel.isError, false, examDel.text);

        const thirdRun = await f.mcp.callTool('calendar_sync', { action: 'run' });
        assertEquals(thirdRun.isError, false, thirdRun.text);
        assert(mock.deleteEventCount >= 1, 'deleting exam must issue DELETE to Google Calendar');
        assertEquals(mock.events.size, 1, 'only the homework event should remain after exam deletion');
        assertEquals(mock.events.has(originalExamEventId), false);

        // 5. Direct Edge Function google-calendar-sync status endpoint works for authenticated student
        const fnRes = await fetch(`${IT_URL}/functions/v1/google-calendar-sync`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${f.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'status' }),
        });
        assertEquals(fnRes.status, 200);
        const fnBody = (await fnRes.json()) as { connected: boolean; calendarName: string; syncedCount: number };
        assertEquals(fnBody.connected, true);
        assertEquals(fnBody.calendarName, 'Rondelet');
        assertEquals(fnBody.syncedCount, 1);
      });
    } finally {
      await mock.close();
    }
  },
});

// ---------------------------------------------------------------------------
// 7.1 Audited edit_study_session (no delete; audit row written to study_session_edits)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · 7.1 edit_study_session updates focus stretch and records before/after audit log',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const me = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [{ title: 'Entropi' }]);
      const math = await seedCourseTopics(f, 'Diferansiyel Denklemler', 'MATH 212', [{ title: 'Laplace' }]);
      const meHandle = codeOf('D', me.courseId);
      const mathHandle = codeOf('D', math.courseId);

      const logged = await f.mcp.callTool('log_study_time', { course: meHandle, minutes: 30 });
      assertEquals(logged.isError, false, logged.text);
      const sessionCode = logged.structured.session as string;
      assert(sessionCode && sessionCode.startsWith('fs:'), `expected fs: code, got ${sessionCode}`);

      // list_study_sessions exposes the session code
      const listedBefore = await f.mcp.callTool('list_study_sessions', { days: 2 });
      assertEquals(listedBefore.isError, false, listedBefore.text);
      assert(listedBefore.text.includes(sessionCode), listedBefore.text);

      // Edit minutes + course + audit note
      const edited = await f.mcp.callTool('edit_study_session', {
        session: sessionCode,
        minutes: 50,
        course: mathHandle,
        note: 'Aslında MATH 212 çalıştım, 50 dk sürdü',
      });
      assertEquals(edited.isError, false, edited.text);
      assertEquals(edited.structured.minutes, 50);
      assertEquals(edited.structured.course, mathHandle);
      const editId = edited.structured.editId as string;
      assert(editId && editId.length === 36);

      // Audit row exists with exact before/after diff
      const { data: audit, error: auditErr } = await f.service
        .from('study_session_edits')
        .select('source, before_data, after_data, note')
        .eq('id', editId)
        .single();
      if (auditErr) throw new Error(auditErr.message);
      assertEquals(audit.source, 'focus_sessions');
      assertEquals((audit.before_data as { minutes?: number }).minutes, 30);
      assertEquals((audit.after_data as { minutes?: number }).minutes, 50);
      assertEquals(audit.note, 'Aslında MATH 212 çalıştım, 50 dk sürdü');

      // Updated duration shows up in list_study_sessions
      const listedAfter = await f.mcp.callTool('list_study_sessions', { days: 2 });
      assertEquals(listedAfter.isError, false, listedAfter.text);
      assert(listedAfter.text.includes('50 dk'), listedAfter.text);
      assert(listedAfter.text.includes('MATH 212'), listedAfter.text);
    });
  },
});

// ---------------------------------------------------------------------------
// 7.2 MAS undo cards: mas_change_tasks, mas_plan_goals, mas_manage_routines
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · 7.2 MAS undo cards revert mas_change_tasks, mas_plan_goals and mas_manage_routines via press_card_button undo',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { data: project, error: projErr } = await f.service
        .from('mas_projects')
        .insert({ user_id: f.userId, title: 'Rover Projesi' })
        .select('id')
        .single();
      if (projErr) throw new Error(projErr.message);
      const projectCode = masCode('project', project.id);

      const { data: existingTask, error: taskErr } = await f.service
        .from('mas_tasks')
        .insert({
          user_id: f.userId,
          project_id: project.id,
          title: 'Özgün MAS görevi',
          scheduled_date: f.today,
          estimated_minutes: 30,
          consumes_capacity: true,
        })
        .select('id')
        .single();
      if (taskErr) throw new Error(taskErr.message);
      const existingTaskCode = masCode('task', existingTask.id);

      // 1. mas_change_tasks -> undo
      const taskMut = await f.mcp.callTool('mas_change_tasks', {
        create: [{ title: 'Geçici MAS görevi', project: projectCode, date: f.today, minutes: 45 }],
        update: [{ task: existingTaskCode, title: 'Değişmiş MAS görevi', minutes: 75 }],
      });
      assertEquals(taskMut.isError, false, taskMut.text);
      const taskCard = taskMut.structured.card as string;
      assert(taskCard && taskCard.includes(':'), `expected card ref, got ${taskCard}`);

      const undoTasks = await f.mcp.callTool('press_card_button', { card: taskCard, button: 'undo' });
      assertEquals(undoTasks.isError, false, undoTasks.text);
      assertEquals(undoTasks.structured.status, 'reverted');

      const { data: tasksAfter } = await f.service
        .from('mas_tasks')
        .select('id, title, estimated_minutes')
        .eq('user_id', f.userId);
      assertEquals(tasksAfter?.length, 1);
      assertEquals(tasksAfter?.[0]?.title, 'Özgün MAS görevi');
      assertEquals(tasksAfter?.[0]?.estimated_minutes, 30);

      // 2. mas_plan_goals -> undo
      const goalMut = await f.mcp.callTool('mas_plan_goals', {
        plan: { project: projectCode, title: 'Rover Aylık Hedef', targetMinutes: 360 },
      });
      assertEquals(goalMut.isError, false, goalMut.text);
      const goalCard = goalMut.structured.card as string;
      assert(goalCard && goalCard.includes(':'), `expected goal card ref, got ${goalCard}`);

      const undoGoal = await f.mcp.callTool('press_card_button', { card: goalCard, button: 'undo' });
      assertEquals(undoGoal.isError, false, undoGoal.text);
      assertEquals(undoGoal.structured.status, 'reverted');

      const [{ data: goalsAfter }, { data: milesAfter }] = await Promise.all([
        f.service.from('mas_monthly_goals').select('id').eq('user_id', f.userId),
        f.service.from('mas_weekly_milestones').select('id').eq('user_id', f.userId),
      ]);
      assertEquals(goalsAfter?.length, 0);
      assertEquals(milesAfter?.length, 0);

      // 3. mas_manage_routines -> undo (removes routine and its spawned todo tasks)
      const routineMut = await f.mcp.callTool('mas_manage_routines', {
        create: [{ title: 'Akşam koşusu', weekdays: [1, 2, 3, 4, 5, 6, 7], time: '20:00', minutes: 30 }],
      });
      assertEquals(routineMut.isError, false, routineMut.text);
      const routineCard = routineMut.structured.card as string;
      assert(routineCard && routineCard.includes(':'), `expected routine card ref, got ${routineCard}`);

      const undoRoutine = await f.mcp.callTool('press_card_button', { card: routineCard, button: 'undo' });
      assertEquals(undoRoutine.isError, false, undoRoutine.text);
      assertEquals(undoRoutine.structured.status, 'reverted');

      const [{ data: routinesAfter }, { data: routineTasksAfter }] = await Promise.all([
        f.service.from('mas_routines').select('id').eq('user_id', f.userId),
        f.service.from('mas_tasks').select('id').eq('user_id', f.userId).not('routine_id', 'is', null),
      ]);
      assertEquals(routinesAfter?.length, 0);
      assertEquals(routineTasksAfter?.length, 0);
    });
  },
});

// ---------------------------------------------------------------------------
// 7.3 get_state({ sections }) & 7.4 set_quiz_settings injected into briefs
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · 7.3 get_state({ sections }) returns only requested sections & 7.4 set_quiz_settings appears in quiz & material briefs',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [
        { title: 'Entropi', chapter: 'Ch7', week: 7 },
      ]);
      const topicHandle = codeOf('K', topicIds[0]!);

      await f.service.from('exams').insert({
        user_id: f.userId,
        course_id: courseId,
        title: 'ME 202 Vize 1',
        kind: 'midterm',
        exam_date: addDays(f.today, 8),
      });
      await f.service.from('tasks').insert({
        user_id: f.userId,
        topic_id: topicIds[0]!,
        title: 'Entropi test görevi',
        type: 'problem_set',
        due_date: f.today,
      });
      await f.service.from('topic_mistakes').insert({
        user_id: f.userId,
        topic_id: topicIds[0]!,
        body: 'Birim dönüşümünde kJ ile J karıştırıldı.',
      });

      // 7.3 Selective sections
      const examsOnly = await f.mcp.callTool('get_state', { sections: ['exams'] });
      assertEquals(examsOnly.isError, false, examsOnly.text);
      assertEquals(examsOnly.structured.sections, ['exams']);
      assert(examsOnly.text.includes('EXAMS'), examsOnly.text);
      assert(examsOnly.text.includes('ME 202 Vize 1'), examsOnly.text);
      assert(!examsOnly.text.includes('TASKS near today'), `unexpected tasks section:\n${examsOnly.text}`);
      assert(!examsOnly.text.includes('OPEN MISTAKES'), `unexpected mistakes section:\n${examsOnly.text}`);
      assert(!examsOnly.text.includes('STANDING RULES'), `unexpected rules section:\n${examsOnly.text}`);

      // 7.4 Save quiz settings and check both create_quiz & create_study_material briefs
      const savedPrefs = await f.mcp.callTool('set_quiz_settings', {
        noSubParts: true,
        defaultQuestionCount: 6,
        maxMinutes: 40,
        language: 'tr',
      });
      assertEquals(savedPrefs.isError, false, savedPrefs.text);
      assertEquals(savedPrefs.structured.updated, true);
      assertEquals(savedPrefs.structured.quizSettings, {
        noSubParts: true,
        defaultQuestionCount: 6,
        maxMinutes: 40,
        language: 'tr',
      });

      const quizBrief = await f.mcp.callTool('create_quiz', {
        kind: 'quiz',
        topics: [topicHandle],
        brief: 'Entropi ölçüm quizi',
      });
      assertEquals(quizBrief.isError, false, quizBrief.text);
      assert(quizBrief.text.includes('STUDENT QUIZ PREFERENCES'), quizBrief.text);
      assert(quizBrief.text.includes('alt şık yok'), quizBrief.text);
      assert(quizBrief.text.includes('40 dk'), quizBrief.text);
      assert(quizBrief.text.includes('LANGUAGE: Turkish'), quizBrief.text);

      const materialBrief = await f.mcp.callTool('create_study_material', {
        kind: 'mock_exam',
        topics: [topicHandle],
        brief: 'Entropi deneme sınavı',
      });
      assertEquals(materialBrief.isError, false, materialBrief.text);
      assert(materialBrief.text.includes('STUDENT QUIZ PREFERENCES'), materialBrief.text);
      assert(materialBrief.text.includes('alt şık yok'), materialBrief.text);
      assert(materialBrief.text.includes('40 dk'), materialBrief.text);
      assert(materialBrief.text.includes('LANGUAGE: Turkish'), materialBrief.text);
    });
  },
});

// ---------------------------------------------------------------------------
// WRITE_DISABLED guard across all Phase 4 write tools
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 4 · WRITE_DISABLED rejects Phase 4 write tools while read-only modes remain allowed',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId } = await seedCourseTopics(f, 'Termodinamik', 'ME 202', [{ title: 'Entropi' }]);
      const courseHandle = codeOf('D', courseId);

      const logged = await f.mcp.callTool('log_study_time', { course: courseHandle, minutes: 25 });
      assertEquals(logged.isError, false, logged.text);
      const sessionCode = logged.structured.session as string;

      await f.setCanWrite(false);

      for (const [toolName, args] of [
        ['manage_schedule', { create: [{ course: courseHandle, weekday: 1, startTime: '09:00', endTime: '10:00' }] }],
        ['manage_schedule', { dayWindow: { start: '09:00', end: '23:00' } }],
        ['calendar_sync', { action: 'run' }],
        ['edit_study_session', { session: sessionCode, minutes: 35 }],
        ['set_quiz_settings', { noSubParts: true }],
      ] as const) {
        const res = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(res.isError, true, `${toolName} must fail with WRITE_DISABLED`);
        assertEquals((res.structured.error as { code?: string })?.code, 'WRITE_DISABLED', toolName);
      }

      for (const [toolName, args] of [
        ['manage_schedule', { list: true }],
        ['calendar_sync', { action: 'status' }],
        ['set_quiz_settings', {}],
        ['get_state', { sections: ['exams'] }],
      ] as const) {
        const res = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(res.isError, false, `${toolName} read-only call should succeed: ${res.text}`);
      }
    });
  },
});
