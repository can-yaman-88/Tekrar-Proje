// Unit tests for Faz 4 (SARTNAME §5.1, §5.2, §7.1, §7.2, §7.3, §7.4):
//   - 5.1 Fixed schedule blocks & free windows (attend:true deducts, attend:false does not,
//         overnight 08:00–02:30 window, single-date cancelled exception, timed MAS routine)
//   - 5.2 calendar_sync schema & readOnlyArgs
//   - 7.1 parseSessionRef, mapEditStudySessionError & edit_study_session schema
//   - 7.2 MasChangeSetCard schema, buttonsOf, renderCard & describeCard
//   - 7.3 Selective get_state({ sections }): renders ONLY selected sections AND skips DB queries
//   - 7.4 formatQuizSettingsBrief, resolveMaterialLanguage & quiz_settings injection into briefs
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  AssistantCardSchema,
  type MasChangeSetCard,
  type QuizSettings,
  StateSectionSchema,
} from '../_shared/contracts/assistant.contract.ts';
import { sideWorkReservations } from '../_shared/domain/capacity.ts';
import { freeWindows } from '../_shared/domain/mas-day.ts';
import {
  activeScheduleBlocksOn,
  isScheduleBlockValidOn,
  isTeachingSession,
  normaliseDayWindow,
  type ScheduleBlock,
  scheduleBusyMinutesByWeekday,
  scheduleBusyMinutesOnDate,
} from '../_shared/domain/schedule.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { AnswerWriter } from '../assistant-chat/answer.ts';
import { buildTurnPrompt, describeCard } from '../assistant-chat/prompt.ts';
import { SnapshotRepository, type StudentSnapshot } from '../assistant-chat/snapshot.ts';
import type { ToolContext } from '../assistant-chat/tools/context.ts';
import { resolveMaterialLanguage } from '../assistant-chat/tools/language.ts';
import { formatQuizSettingsBrief, runMaterials } from '../assistant-chat/tools/materials.ts';
import { preferencesOf } from '../_shared/preferences.ts';
import { PermanentHandles } from './permanent-handles.ts';
import { buttonsOf, renderCard } from './render.ts';
import { toolByName } from './tools.ts';
import { mapEditStudySessionError, parseSessionRef } from './tools-study-time.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const COURSE_ID = '22222222-2222-4222-8222-222222222222';
const TOPIC_ID = '33333333-3333-4333-8333-333333333333';
const EXAM_ID = '44444444-4444-4444-8444-444444444444';
const TASK_ID = '55555555-5555-4555-8555-555555555555';
const MISTAKE_ID = '66666666-6666-4666-8666-666666666666';
const MEM_ID = '77777777-7777-4777-8777-777777777777';
const DIR_ID = '88888888-8888-4888-8888-888888888888';
const NOTE_ID = '99999999-9999-4999-8999-999999999999';
const MSG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BATCH_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// 5.1 Fixed schedule, attend:false, overnight day window, exceptions & routines
// ---------------------------------------------------------------------------
Deno.test('5.1 freeWindows deducts attending schedule blocks & timed routines, ignores attend:false & cancelled exceptions, and supports 08:00–02:30 overnight', () => {
  // 2026-12-07 is Monday (ISO weekday 1)
  const blocks: ScheduleBlock[] = [
    {
      id: 'b1111111-1111-4111-8111-111111111111',
      courseId: COURSE_ID,
      title: 'Termodinamik',
      kind: 'lecture',
      weekday: 1,
      startTime: '09:00',
      endTime: '11:00',
      location: 'D-201',
      isLab: false,
      attend: true,
      validFrom: '2026-09-14',
      validUntil: '2026-12-31',
    },
    {
      id: 'b2222222-2222-4222-8222-222222222222',
      courseId: COURSE_ID,
      title: 'Katılmadığım ders',
      kind: 'lecture',
      weekday: 1,
      startTime: '13:00',
      endTime: '15:00',
      location: null,
      isLab: false,
      attend: false,
      validFrom: null,
      validUntil: null,
    },
    {
      id: 'b3333333-3333-4333-8333-333333333333',
      courseId: null,
      title: 'Antrenman',
      kind: 'training',
      weekday: 1,
      startTime: '18:00',
      endTime: '19:30',
      location: 'Spor salonu',
      isLab: false,
      attend: true,
      validFrom: null,
      validUntil: null,
    },
  ];

  // Training is course-less and must NOT count as a teaching session for planners
  assertEquals(isTeachingSession(blocks[0]!), true);
  assertEquals(isTeachingSession(blocks[2]!), false);
  assertEquals(isScheduleBlockValidOn(blocks[0]!, '2026-12-07'), true);
  assertEquals(isScheduleBlockValidOn(blocks[0]!, '2026-08-01'), false);

  // Without exceptions: b1 (120 dk) + b3 (90 dk) = 210 dk; b2 (attend:false) excluded
  assertEquals(scheduleBusyMinutesOnDate(blocks, [], '2026-12-07'), 210);
  assertEquals(scheduleBusyMinutesByWeekday(blocks, [], '2026-12-07'), { 1: 210 });

  const active = activeScheduleBlocksOn(blocks, [], '2026-12-07');
  // Timed MAS routine at 21:00 (60 dk) + late night task at 00:30 (60 dk)
  const windows = freeWindows(
    [
      { startTime: '21:00', estimatedMinutes: 60, status: 'todo' },
      { startTime: '00:30', estimatedMinutes: 60, status: 'todo' },
    ],
    '08:00',
    '02:30',
    15,
    active.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
  );
  // Expect: 08:00-09:00 (60), 11:00-18:00 (420; 13:00-15:00 attend:false stayed FREE!),
  //         19:30-21:00 (90), 22:00-00:30 (150), 01:30-02:30 (60)
  assertEquals(windows, [
    { start: '08:00', end: '09:00', minutes: 60 },
    { start: '11:00', end: '18:00', minutes: 420 },
    { start: '19:30', end: '21:00', minutes: 90 },
    { start: '22:00', end: '00:30', minutes: 150 },
    { start: '01:30', end: '02:30', minutes: 60 },
  ]);

  // Cancelling b1 on 2026-12-07 via exception frees 09:00-11:00 completely
  const exceptions = [{ sessionId: blocks[0]!.id, exceptionDate: '2026-12-07', cancelled: true }];
  assertEquals(scheduleBusyMinutesOnDate(blocks, exceptions, '2026-12-07'), 90);
  const activeWithEx = activeScheduleBlocksOn(blocks, exceptions, '2026-12-07');
  const freed = freeWindows(
    [],
    '08:00',
    '22:00',
    15,
    activeWithEx.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
  );
  assertEquals(freed, [
    { start: '08:00', end: '18:00', minutes: 600 },
    { start: '19:30', end: '22:00', minutes: 150 },
  ]);

  // Timed MAS routine reserves daily capacity even when consumesCapacity is false; untimed non-deep routine does not
  const reserved = sideWorkReservations(
    [
      { scheduledDate: '2026-12-07', estimatedMinutes: 45, consumesCapacity: false, status: 'todo', isRoutine: true, startTime: '07:30' },
      { scheduledDate: '2026-12-07', estimatedMinutes: 30, consumesCapacity: false, status: 'todo', isRoutine: true, startTime: null },
    ],
    '2026-12-07',
    '2026-12-07',
  );
  assertEquals(reserved['2026-12-07'], 45);
  assertEquals(normaliseDayWindow('08:00:00', '02:30:00'), { start: '08:00', end: '02:30' });
});

Deno.test('5.1 & 5.2 manage_schedule and calendar_sync schemas validate cleanly', () => {
  const schedDef = toolByName('manage_schedule')!;
  assert(schedDef.input.safeParse({ list: true }).success);
  assert(
    schedDef.input.safeParse({
      create: [
        { title: 'Antrenman', kind: 'training', weekday: 3, startTime: '18:00', endTime: '19:30', attend: true },
        { course: 'D22222222', kind: 'lecture', weekday: 1, startTime: '09:00', endTime: '10:50', attend: false, validFrom: '2026-09-14', validUntil: '2026-12-25' },
      ],
      dayWindow: { start: '08:00', end: '02:30' },
    }).success,
  );
  // Course-less block without title rejected
  assertEquals(
    schedDef.input.safeParse({
      create: [{ kind: 'work', weekday: 2, startTime: '14:00', endTime: '17:00' }],
    }).success,
    false,
  );
  assertEquals(schedDef.readOnlyArgs?.({ list: true }), true);
  assertEquals(schedDef.readOnlyArgs?.({ dayWindow: { start: '09:00', end: '23:00' } }), false);

  const calDef = toolByName('calendar_sync')!;
  assert(calDef.input.safeParse({ action: 'status' }).success);
  assert(calDef.input.safeParse({ action: 'run' }).success);
  assertEquals(calDef.readOnlyArgs?.({ action: 'status' }), true);
  assertEquals(calDef.readOnlyArgs?.({ action: 'run' }), false);
});

// ---------------------------------------------------------------------------
// 7.1 edit_study_session helpers & schema
// ---------------------------------------------------------------------------
Deno.test('7.1 parseSessionRef and mapEditStudySessionError handle fs/ts refs and RPC SQLSTATEs', () => {
  assertEquals(parseSessionRef('fs:a1b2c3d4'), {
    source: 'focus_sessions',
    prefixOrUuid: 'a1b2c3d4',
    isFullUuid: false,
  });
  assertEquals(parseSessionRef(`[ts:${TASK_ID}]`), {
    source: 'task_sessions',
    prefixOrUuid: TASK_ID,
    isFullUuid: true,
  });
  assertEquals(parseSessionRef('invalid:12345678'), null);
  assertEquals(parseSessionRef('fs:xyz'), null);

  assert(mapEditStudySessionError({ code: 'P0002', message: 'study session not found' })?.includes('bulunamadı'));
  assert(mapEditStudySessionError({ code: '22023', message: 'cannot edit a running stopwatch session' })?.includes('kronometre'));
  assert(mapEditStudySessionError({ code: '22023', message: 'a stopwatch session must stay linked to a task' })?.includes('göreve'));
  assertEquals(mapEditStudySessionError({ code: '99999', message: 'other' }), null);

  const editDef = toolByName('edit_study_session')!;
  assert(editDef.input.safeParse({ session: 'fs:a1b2c3d4', minutes: 45, course: 'none', note: 'Süre düzeltmesi' }).success);
  assertEquals(editDef.input.safeParse({ session: 'fs:a1b2c3d4', minutes: 0 }).success, false);
});

// ---------------------------------------------------------------------------
// 7.2 MAS undo card contract, buttonsOf, renderCard & describeCard
// ---------------------------------------------------------------------------
Deno.test('7.2 mas_change_set card validates, offers undo when applied and hides it when reverted', () => {
  const card: MasChangeSetCard = {
    type: 'mas_change_set',
    id: 'mas-1',
    status: 'applied',
    toolName: 'mas_change_tasks',
    label: 'MAS görevleri',
    lines: ['Eklendi [MG11111111] Market · bugün · 30 dk'],
    batchId: BATCH_ID,
    error: null,
  };
  assert(AssistantCardSchema.safeParse(card).success);
  assertEquals(buttonsOf(card), ['undo']);
  const rendered = renderCard(MSG_ID, card);
  assert(rendered.includes('press_card_button'), rendered);
  assert(rendered.includes(`${MSG_ID}:mas-1`), rendered);
  assert(describeCard(card).includes('MAS görevleri'));

  const reverted: MasChangeSetCard = { ...card, status: 'reverted' };
  assertEquals(buttonsOf(reverted), []);
});

// ---------------------------------------------------------------------------
// 7.3 Selective get_state({ sections }): prompt filtering + skipped DB queries
// ---------------------------------------------------------------------------
function makeMockClient(tableData: Record<string, unknown[]>) {
  const calledTables: string[] = [];
  const calledRpcs: string[] = [];

  const makeBuilder = (table: string) => {
    let single = false;
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      neq: () => builder,
      in: () => builder,
      is: () => builder,
      not: () => builder,
      gte: () => builder,
      lte: () => builder,
      gt: () => builder,
      lt: () => builder,
      or: () => builder,
      order: () => builder,
      limit: () => builder,
      range: () => builder,
      maybeSingle: () => {
        single = true;
        return builder;
      },
      single: () => {
        single = true;
        return builder;
      },
      then: (resolve: (value: unknown) => unknown) => {
        const rows = tableData[table] ?? [];
        const data = single ? (rows[0] ?? null) : rows;
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return builder;
  };

  const client = {
    from: (table: string) => {
      calledTables.push(table);
      return makeBuilder(table);
    },
    rpc: (name: string) => {
      calledRpcs.push(name);
      return Promise.resolve({ data: [], error: null });
    },
  } as unknown as TypedClient;

  return { client, calledTables, calledRpcs };
}

Deno.test('7.3 SnapshotRepository.load({ sections }) skips DB queries for unselected tables', async () => {
  const chosen = preferencesOf({ hidden_modules: ['cards', 'spaced_review'], study_style: 'standard' });
  const { client: mock1, calledTables: tables1, calledRpcs: rpcs1 } = makeMockClient({
    courses: [{ id: COURSE_ID, name: 'Termodinamik', code: 'ME 202', term_start_date: null }],
    exams: [
      {
        id: EXAM_ID,
        course_id: COURSE_ID,
        kind: 'midterm',
        title: 'Vize 1',
        exam_date: '2026-12-15',
        start_time: '14:00:00',
        weight_percent: 30,
        duration_minutes: 90,
        location: 'M-204',
        format: null,
        point_table: null,
      },
    ],
    exam_topics: [{ exam_id: EXAM_ID, topic_id: TOPIC_ID }],
    topics: [{ id: TOPIC_ID, is_general: false }],
  });

  const repo1 = new SnapshotRepository(mock1, mock1, USER_ID);
  const snap1 = await repo1.load({
    today: '2026-12-07',
    question: '',
    refs: [],
    files: [],
    earlierFiles: [],
    sections: ['exams'],
    preferences: chosen,
  });
  assertEquals(snap1.context.exams.length, 1);
  assertEquals(snap1.state.examTopics[EXAM_ID], [TOPIC_ID]);
  // Unselected tables MUST NOT be queried
  for (const forbidden of [
    'tasks',
    'task_sessions',
    'focus_sessions',
    'topic_mistakes',
    'assistant_memories',
    'plan_standing_directives',
    'notes',
    'attachments',
    'class_sessions',
    'mas_tasks',
    'mas_routines',
    'profiles',
  ]) {
    assertEquals(tables1.includes(forbidden), false, `table "${forbidden}" should be skipped for sections:['exams']`);
  }
  assertEquals(rpcs1, []);

  // Prompt with sections:['exams'] renders EXAMS only, omitting TASKS, TOPICS, OPEN MISTAKES, MEMORY, CALENDAR
  const handles = new PermanentHandles();
  handles.seedFromSnapshot(snap1);
  const built = buildTurnPrompt({
    snapshot: snap1,
    handles,
    capabilities: { write: true, web: false, files: true, mcp: false },
    unavailable: [],
    intent: 'chat',
    question: '',
    history: [],
    documents: [],
    imageCount: 0,
    fileSeen: new Map(),
    results: [],
    mcpTools: [],
    step: 1,
    maxSteps: 1,
    sendState: true,
    frame: 'outside',
    sections: ['exams'],
  });
  assert(built.prompt.includes('EXAMS (handle'), built.prompt);
  assert(built.prompt.includes('Vize 1'), built.prompt);
  assertEquals(built.prompt.includes('TASKS near today'), false);
  assertEquals(built.prompt.includes('OPEN MISTAKES'), false);
  assertEquals(built.prompt.includes('STANDING RULES'), false);
  assertEquals(built.prompt.includes('MEMORY —'), false);
  assertEquals(built.prompt.includes('CALENDAR'), false);
  // How the student studies and what they closed stand above every answer (review P2.7).
  assert(built.prompt.includes('STUDY STYLE (chosen by the student, "Çalış ve soru çöz")'), built.prompt);
  assert(/CLOSED PARTS.*Aralıklı tekrar, Kartlar/.test(built.prompt), built.prompt);
  assertEquals(built.counts.S, 1);
  assertEquals(built.counts.T, 0);

  // sections:['memory', 'rules'] queries ONLY assistant_memories and plan_standing_directives
  const { client: mock2, calledTables: tables2, calledRpcs: rpcs2 } = makeMockClient({
    assistant_memories: [{ id: MEM_ID, kind: 'preference', body: 'Sabahları verimli' }],
    plan_standing_directives: [{ id: DIR_ID, label: 'Cuma hafif' }],
  });
  const repo2 = new SnapshotRepository(mock2, mock2, USER_ID);
  const snap2 = await repo2.load({
    today: '2026-12-07',
    question: '',
    refs: [],
    files: [],
    earlierFiles: [],
    sections: ['memory', 'rules'],
    preferences: chosen,
  });
  assertEquals([...tables2].sort(), ['assistant_memories', 'plan_standing_directives']);
  assertEquals(rpcs2, []);
  assertEquals(snap2.memories.length, 1);
  assertEquals(snap2.directives.length, 1);

  // A caller that read nothing before gets the student's own, whatever the section.
  for (const sections of [['exams'], ['courses'], ['memory']] as const) {
    const { client, calledTables } = makeMockClient({ profiles: [{ hidden_modules: ['cards'], study_style: 'simple' }] });
    const snap = await new SnapshotRepository(client, client, USER_ID).load({
      today: '2026-12-07', question: '', refs: [], files: [], earlierFiles: [], sections,
    });
    assert(calledTables.includes('profiles'), sections[0]);
    assertEquals([snap.context.studyStyle, snap.context.hiddenModules], ['simple', ['cards']], sections[0]);
  }
  assert(StateSectionSchema.safeParse('exams').success);
  assertEquals(StateSectionSchema.safeParse('unknown').success, false);
});

// ---------------------------------------------------------------------------
// 7.4 quiz_settings formatting, language resolution & brief injection
// ---------------------------------------------------------------------------
Deno.test('7.4 quiz_settings flows into both create_quiz and create_study_material briefs', async () => {
  const settings: QuizSettings = {
    noSubParts: true,
    defaultQuestionCount: 7,
    maxMinutes: 45,
    language: 'tr',
  };
  const formatted = formatQuizSettingsBrief(settings);
  assert(formatted?.includes('alt şık yok'), formatted ?? 'null');
  assert(formatted?.includes('7'), formatted ?? 'null');
  assert(formatted?.includes('45 dk'), formatted ?? 'null');
  assert(formatted?.includes('Türkçe'), formatted ?? 'null');

  assertEquals(resolveMaterialLanguage('tr', 'Termodinamik sınavı', 'Genel tekrar'), 'tr');
  assertEquals(resolveMaterialLanguage('tr', 'İngilizce hazırla', 'Genel tekrar'), 'en');
  assertEquals(resolveMaterialLanguage(undefined, 'Termodinamik sınavı', 'Genel tekrar'), 'en');

  const { client: mockUser } = makeMockClient({});
  const snapshot: StudentSnapshot = {
    today: '2026-12-07',
    context: {
      courses: [{ id: COURSE_ID, name: 'Termodinamik' }],
      topics: [
        {
          id: TOPIC_ID,
          courseId: COURSE_ID,
          title: 'Carnot Çevrimi',
          courseName: 'Termodinamik',
          weekNumber: 6,
          position: 0,
          srs: { easeFactor: 2.5, intervalDays: 3, repetitions: 1 },
          nextReviewOn: '2026-12-10',
          lastReviewedOn: '2026-12-07',
          loopSteps: ['feynman'],
          isGeneral: false,
          notCovered: false,
          chapter: 'Ch6',
        },
      ],
      tasks: [],
      exams: [],
      openMistakes: [{ id: MISTAKE_ID, topicId: TOPIC_ID, body: 'Kelvin çevirmeyi unutma' }],
      sessionNotes: [],
      sideTasks: [],
      hiddenModules: [],
      studyStyle: 'feynman',
    },
    state: { loops: {}, days: [], teachingDays: {}, termWeek: {}, examTopics: {} },
    courseCodes: new Map([[COURSE_ID, 'ME 202']]),
    quizSettings: settings,
    memories: [],
    directives: [],
    closedMistakes: [],
    attachments: [],
    pastQuestions: [],
    pointedCards: [],
    notes: [],
    noteIndex: [{ id: NOTE_ID, title: 'Carnot', kind: 'concept', topicId: TOPIC_ID, courseId: COURSE_ID, tags: [], updatedAt: '2026-12-07T10:00:00Z' }],
    quizzes: [],
    pointed: [],
    files: [],
    earlierFiles: [],
  };

  const makeCtx = () => {
    const handles = new PermanentHandles();
    handles.seedFromSnapshot(snapshot);
    const outside = { drafts: new Map<string, unknown>(), asked: [] as { schemaName: string; system: string; user: string; schema: unknown }[] };
    const ctx = {
      service: mockUser,
      user: mockUser,
      userId: USER_ID,
      env: {} as ToolContext['env'],
      log: { info: () => {}, error: () => {} } as unknown as ToolContext['log'],
      settings: { model: 'test', apiKey: null, effort: null },
      today: '2026-12-07',
      handles,
      snapshot,
      repo: {} as ToolContext['repo'],
      answer: new AnswerWriter(mockUser, USER_ID, MSG_ID, false),
      deadline: Date.now() + 60_000,
      canHandOn: () => false,
      invalidate: new Set(),
      question: 'Carnot için hazırla',
      history: [],
      images: [],
      documents: [],
      web: { all: () => [] } as unknown as ToolContext['web'],
      meter: { calls: 0, outputTokens: 0, ms: 0 },
      outside: outside as unknown as ToolContext['outside'],
    } as ToolContext;
    return { ctx, handles, outside };
  };

  // 1. create_quiz (no content) receives saved quiz_settings + 7 questions + Turkish language
  const qRun = makeCtx();
  await runMaterials(
    qRun.ctx,
    [{ kind: 'quiz', topicIds: [qRun.handles.of('K', TOPIC_ID)], taskId: null, questionCount: null, brief: 'Genel tekrar' }],
    new Set(),
  );
  assertEquals(qRun.outside.asked.length, 1);
  assert(qRun.outside.asked[0]!.user.includes('STUDENT QUIZ PREFERENCES'), qRun.outside.asked[0]!.user);
  assert(qRun.outside.asked[0]!.user.includes('alt şık yok'), qRun.outside.asked[0]!.user);
  assert(qRun.outside.asked[0]!.user.includes('Write 7 questions'), qRun.outside.asked[0]!.user);
  assert(qRun.outside.asked[0]!.user.includes('LANGUAGE: Turkish'), qRun.outside.asked[0]!.user);

  // 2. create_study_material (mock_exam, no content) ALSO receives saved quiz_settings
  const mRun = makeCtx();
  await runMaterials(
    mRun.ctx,
    [{ kind: 'mock_exam', topicIds: [mRun.handles.of('K', TOPIC_ID)], taskId: null, questionCount: null, brief: 'Vize denemesi' }],
    new Set(),
  );
  assertEquals(mRun.outside.asked.length, 1);
  assert(mRun.outside.asked[0]!.user.includes('STUDENT QUIZ PREFERENCES'), mRun.outside.asked[0]!.user);
  assert(mRun.outside.asked[0]!.user.includes('alt şık yok'), mRun.outside.asked[0]!.user);
  assert(mRun.outside.asked[0]!.user.includes('45 dk'), mRun.outside.asked[0]!.user);
  assert(mRun.outside.asked[0]!.user.includes('LANGUAGE: Turkish'), mRun.outside.asked[0]!.user);
});
