// Faz 1a end-to-end integration tests against a live Supabase stack (TASARIM B.8).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays } from '../../_shared/domain/dates.ts';
import {
  findHandleByTitle,
  IT_ENABLED,
  llmCalls,
  llmQueue,
  llmReset,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopic(
  f: TestFixture,
  courseName: string,
  topicTitles: readonly string[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code: courseName.slice(0, 4).toUpperCase() })
    .select('id')
    .single();
  if (cErr) throw new Error(cErr.message);

  const { data: topics, error: tErr } = await f.service
    .from('topics')
    .insert(
      topicTitles.map((title, idx) => ({
        user_id: f.userId,
        course_id: course.id,
        title,
        week_number: idx + 1,
        position: idx,
        in_study_cycle: true,
      })),
    )
    .select('id');
  if (tErr) throw new Error(tErr.message);
  return { courseId: course.id, topicIds: topics.map((t) => t.id) };
}

Deno.test({
  name: 'Faz 1a · K9 begin_session, K8 requestId replay, K11 AMBIGUOUS_DATE, K3 can_write=false',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Termodinamik', ['Carnot Çevrimi']);
      const { data: taskRow } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'Carnot quiz',
          type: 'quiz',
          due_date: f.today,
          target_count: 10,
          estimated_minutes: 30,
          source: 'manual',
        })
        .select('id')
        .single();

      // K9: begin_session stores actor_kind & actor_label on mcp_sessions.
      const begun = await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Sabah kontrol' });
      assertEquals(begun.isError, false);
      assertEquals(begun.structured.ok, true);
      const { data: sessRow } = await f.service
        .from('mcp_sessions')
        .select('actor_kind, actor_label, begun_at')
        .eq('id', f.mcp.sessionId!)
        .single();
      assertEquals(sessRow?.actor_kind, 'claude_scheduled');
      assertEquals(sessRow?.actor_label, 'Sabah kontrol');
      assert(sessRow?.begun_at !== null);

      const state = await f.mcp.callTool('get_state', { full: true });
      const tHandle = findHandleByTitle(state.text, 'T', 'Carnot quiz');

      // K11: providing both date and dueInDays → AMBIGUOUS_DATE.
      const ambig = await f.mcp.callTool('change_tasks', {
        mode: 'dry_run',
        label: 'Çift tarih testi',
        taskReschedules: [{ taskId: tHandle, dueInDays: 1, date: addDays(f.today, 1) }],
      });
      assertEquals(ambig.isError, true);
      assertEquals((ambig.structured.error as { code?: string } | undefined)?.code, 'AMBIGUOUS_DATE');

      // K8: requestId replay returns identical result with replayed: true and creates only 1 daily_log.
      const reqId = `it-replay-${crypto.randomUUID().slice(0, 8)}`;
      const first = await f.mcp.callTool('record_task_results', {
        mode: 'apply',
        results: [{ task: tHandle, outcome: 'done', score: { got: 7, max: 10 } }],
        requestId: reqId,
      });
      assertEquals(first.isError, false);
      assertEquals(first.structured.ok, true);
      const second = await f.mcp.callTool('record_task_results', {
        mode: 'apply',
        results: [{ task: tHandle, outcome: 'done', score: { got: 7, max: 10 } }],
        requestId: reqId,
      });
      assertEquals(second.isError, false);
      assertEquals(second.structured.replayed, true);
      const { count } = await f.service
        .from('daily_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', f.userId);
      assertEquals(count, 1);

      // daily_logs.actor matches session actor_kind ('claude_scheduled').
      const { data: logRow } = await f.service
        .from('daily_logs')
        .select('actor')
        .eq('user_id', f.userId)
        .single();
      assertEquals(logRow?.actor, 'claude_scheduled');
      assert(taskRow?.id);

      // K3: disabling can_write rejects every new writing tool with WRITE_DISABLED.
      await f.setCanWrite(false);
      for (const [toolName, args] of [
        ['change_tasks', { mode: 'dry_run', label: 'Red', pins: [{ task: tHandle, pinned: true }] }],
        ['record_task_results', { mode: 'apply', results: [{ task: tHandle, outcome: 'done' }] }],
        ['checkin', { text: 'Bugün termodinamik çalıştım.' }],
      ] as const) {
        const refused = await f.mcp.callTool(toolName, args as Record<string, unknown>);
        assertEquals(refused.isError, true, toolName);
        assertEquals(refused.structured.ok, false, toolName);
        assertEquals((refused.structured.error as { code?: string } | undefined)?.code, 'WRITE_DISABLED', toolName);
      }
      // Read-only tools stay allowed.
      const readOk = await f.mcp.callTool('get_state', { full: false });
      assertEquals(readOk.isError, false);
    });
  },
});

Deno.test({
  name: 'Faz 1a · §1.1 record_task_results (7/10, 0/5 failed, TASK_IS_GROUP, logTime double-count & undo, propose→apply→undo)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Statik', ['Kafes Sistemler']);
      const topicId = topicIds[0]!;
      // Finish loop so spaced_review runs SM-2 cleanly.
      await f.service.from('tasks').insert([
        { user_id: f.userId, topic_id: topicId, title: 'Kafes feynman', type: 'feynman', due_date: addDays(f.today, -3), status: 'completed', completed_at: new Date().toISOString(), source: 'manual' },
        { user_id: f.userId, topic_id: topicId, title: 'Kafes quiz eski', type: 'quiz', due_date: addDays(f.today, -2), status: 'completed', completed_at: new Date().toISOString(), source: 'manual' },
      ]);
      const { data: revTask } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Tekrar: Kafes',
          type: 'spaced_review',
          due_date: f.today,
          target_count: 5,
          estimated_minutes: 15,
          source: 'spaced_repetition',
        })
        .select('id')
        .single();
      const { data: grpParent } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Kafes öğrenme grubu',
          type: 'learning',
          due_date: f.today,
          source: 'manual',
        })
        .select('id')
        .single();
      await f.service.from('tasks').insert({
        user_id: f.userId,
        topic_id: topicId,
        parent_task_id: grpParent!.id,
        title: 'Kafes alt adımı',
        type: 'concept_note',
        due_date: f.today,
        source: 'manual',
      });

      const state = await f.mcp.callTool('get_state', { full: true });
      const revH = findHandleByTitle(state.text, 'T', 'Tekrar: Kafes');
      const grpH = findHandleByTitle(state.text, 'T', 'Kafes öğrenme grubu');

      // Group card → TASK_IS_GROUP.
      const grpRes = await f.mcp.callTool('record_task_results', {
        mode: 'apply',
        results: [{ task: grpH, outcome: 'done' }],
      });
      assertEquals(grpRes.isError, true);
      assertEquals((grpRes.structured.error as { code?: string } | undefined)?.code, 'TASK_IS_GROUP');

      // 0/5 score + logTime:true → completed with score_passed=false, 1-day SM-2 interval, 1 focus_session.
      const failRes = await f.mcp.callTool('record_task_results', {
        mode: 'apply',
        results: [{ task: revH, outcome: 'done', score: { got: 0, max: 5 }, minutes: 20, logTime: true }],
      });
      assertEquals(failRes.isError, false);
      assertEquals(failRes.structured.ok, true);
      const cardRef = failRes.structured.card as string;
      assert(typeof cardRef === 'string' && cardRef.includes(':'));

      const { data: dbTask } = await f.service
        .from('tasks')
        .select('status, score_passed, correct_count')
        .eq('id', revTask!.id)
        .single();
      assertEquals(dbTask?.status, 'completed');
      assertEquals(dbTask?.score_passed, false);
      assertEquals(dbTask?.correct_count, 0);

      const { data: dbTopic } = await f.service
        .from('topics')
        .select('interval_days, repetitions')
        .eq('id', topicId)
        .single();
      assertEquals(dbTopic?.interval_days, 1);
      assertEquals(dbTopic?.repetitions, 0);

      const { count: focusBeforeUndo } = await f.service
        .from('focus_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('task_id', revTask!.id);
      assertEquals(focusBeforeUndo, 1);

      // Double-count guard: dry_run logTime on the same task/day warns and skips logging.
      const dupCheck = await f.mcp.callTool('record_task_results', {
        mode: 'dry_run',
        results: [{ task: revH, outcome: 'done', score: { got: 4, max: 5 }, minutes: 15, logTime: true }],
      });
      assertEquals(dupCheck.isError, false);
      const dupWarnings = (dupCheck.structured.warnings as string[] | undefined) ?? [];
      assert(dupWarnings.some((w) => w.includes('çift sayım')));

      // Undo via press_card_button reverts status, score_passed AND deletes the focus_session!
      const undone = await f.mcp.callTool('press_card_button', { card: cardRef, button: 'undo' });
      assertEquals(undone.isError, false);
      const { data: afterUndo } = await f.service
        .from('tasks')
        .select('status, score_passed')
        .eq('id', revTask!.id)
        .single();
      assertEquals(afterUndo?.status, 'pending');
      assertEquals(afterUndo?.score_passed, null);
      const { count: focusAfterUndo } = await f.service
        .from('focus_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('task_id', revTask!.id);
      assertEquals(focusAfterUndo, 0);

      // propose → press_card_button(apply) → press_card_button(undo)
      const prop = await f.mcp.callTool('record_task_results', {
        mode: 'propose',
        results: [{ task: revH, outcome: 'done', score: { got: 4, max: 5 } }],
      });
      assertEquals(prop.isError, false);
      const propCard = prop.structured.card as string;
      const appliedProp = await f.mcp.callTool('press_card_button', { card: propCard, button: 'apply' });
      assertEquals(appliedProp.isError, false);
      const { data: passedRow } = await f.service.from('tasks').select('score_passed').eq('id', revTask!.id).single();
      assertEquals(passedRow?.score_passed, true);
    });
  },
});

Deno.test({
  name: 'Faz 1a · §2.1–2.5, §2.7, R2, R3, R7, R8, R9, R14 (dry_run===apply, 9 addWork items, pins, R8 partial group, is_extra, quiz completion)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const titles = Array.from({ length: 10 }, (_, i) => `Konu ${i + 1}`);
      const { topicIds } = await seedCourseTopic(f, 'Fizik 2', titles);

      // Finish topic 0 loop for §2.7 (R9).
      await f.service.from('tasks').insert([
        { user_id: f.userId, topic_id: topicIds[0]!, title: 'K1 feynman', type: 'feynman', due_date: addDays(f.today, -3), status: 'completed', completed_at: new Date().toISOString(), source: 'manual' },
        { user_id: f.userId, topic_id: topicIds[0]!, title: 'K1 quiz eski', type: 'quiz', due_date: addDays(f.today, -2), status: 'completed', completed_at: new Date().toISOString(), source: 'manual' },
      ]);

      // R8 partially completed group on topic 1.
      const { data: r8Parent } = await f.service
        .from('tasks')
        .insert({ user_id: f.userId, topic_id: topicIds[1]!, title: 'R8 Grup', type: 'learning', due_date: f.today, source: 'manual' })
        .select('id')
        .single();
      const { data: r8Done } = await f.service
        .from('tasks')
        .insert({ user_id: f.userId, topic_id: topicIds[1]!, parent_task_id: r8Parent!.id, title: 'R8 Biten', type: 'concept_note', due_date: f.today, status: 'completed', completed_at: new Date().toISOString(), source: 'manual' })
        .select('id')
        .single();
      const { data: r8Open } = await f.service
        .from('tasks')
        .insert({ user_id: f.userId, topic_id: topicIds[1]!, parent_task_id: r8Parent!.id, title: 'R8 Açık', type: 'feynman', due_date: f.today, source: 'manual' })
        .select('id')
        .single();

      // Scorable spaced_review task for R14 quiz completion.
      const { data: r14Task } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'R14 Tekrar',
          type: 'spaced_review',
          due_date: addDays(f.today, 2),
          target_count: 5,
          source: 'spaced_repetition',
        })
        .select('id')
        .single();

      const state = await f.mcp.callTool('get_state', { full: true });
      const kHandles = titles.map((t) => findHandleByTitle(state.text, 'K', t));
      const r8ParentH = findHandleByTitle(state.text, 'T', 'R8 Grup');
      const r8OpenH = findHandleByTitle(state.text, 'T', 'R8 Açık');
      const r14H = findHandleByTitle(state.text, 'T', 'R14 Tekrar');

      // §2.2 & R3 & §2.4: dry_run followed by apply produces identical TaskDiff[]; 9 valid items all applied, no auto-prereqs.
      const batchArgs = {
        label: '9 quiz ekle',
        addWork: [
          ...kHandles.slice(1, 10).map((k) => ({ kind: 'quiz' as const, topicIds: [k], dueInDays: 1 })),
          // §2.7 (R9): extra quiz on finished-loop topic 0
          { kind: 'quiz' as const, topicIds: [kHandles[0]!], dueInDays: 1 },
        ],
      };
      const dry = await f.mcp.callTool('change_tasks', { mode: 'dry_run', ...batchArgs });
      assertEquals(dry.isError, false);
      assertEquals((dry.structured.diff as unknown[]).length, 10);
      assertEquals(dry.structured.card, undefined);

      const applied = await f.mcp.callTool('change_tasks', { mode: 'apply', ...batchArgs });
      assertEquals(applied.isError, false);
      assertEquals(applied.structured.diff, dry.structured.diff);
      assertEquals(
        ((applied.structured.results as { status: string }[]) ?? []).filter((r) => r.status === 'applied').length,
        10,
      );

      // Verify §2.7 is_extra = true on finished-loop topic task.
      const { data: extraRows } = await f.service
        .from('tasks')
        .select('id, is_extra')
        .eq('user_id', f.userId)
        .eq('topic_id', topicIds[0]!)
        .eq('is_extra', true);
      assertEquals(extraRows?.length, 1);

      // §2.3 Pinning: pin a task on tomorrow, clear tomorrow → pinned task stays and warning emitted.
      const targetHandle = ((applied.structured.diff as { task: string }[])[0])!.task;
      const pinRes = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Sabitle',
        pins: [{ task: targetHandle, pinned: true }],
      });
      assertEquals(pinRes.isError, false);
      const statePinned = await f.mcp.callTool('get_state', { full: true });
      assert(statePinned.text.includes('pinned'));

      const clearRes = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Yarını boşalt',
        dayClearances: [{ daysAhead: 1, everyWeek: false, untilDaysAhead: null, spreadFromDaysAhead: null, reason: null }],
      });
      assertEquals(clearRes.isError, false);
      assert(((clearRes.structured.warnings as string[]) ?? []).some((w) => w.toLocaleLowerCase('tr').includes('sabitlenmiş')));
      assertEquals(((clearRes.structured.diff as { task: string }[]) ?? []).some((d) => d.task === targetHandle), false);

      // §2.5 R7: clearing a day with zero tasks returns EMPTY_PLAN and creates no card.
      const emptyRes = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Boş gün temizliği',
        dayClearances: [{ daysAhead: 12, everyWeek: false, untilDaysAhead: null, spreadFromDaysAhead: null, reason: null }],
      });
      assertEquals(emptyRes.isError, true);
      assertEquals((emptyRes.structured.error as { code?: string } | undefined)?.code, 'EMPTY_PLAN');

      // §2.5 R8: remove single open step from partially completed group, then undo; then remove whole group, then undo.
      const r8StepDel = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'R8 adım sil',
        taskRemovals: [{ taskId: r8OpenH, reason: 'gerek yok' }],
      });
      assertEquals(r8StepDel.isError, false);
      const r8StepUndo = await f.mcp.callTool('press_card_button', {
        card: r8StepDel.structured.card as string,
        button: 'undo',
      });
      assertEquals(r8StepUndo.isError, false);

      const r8GrpDel = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'R8 grup sil',
        taskRemovals: [{ taskId: r8ParentH, reason: 'iptal' }],
      });
      assertEquals(r8GrpDel.isError, false);
      const { data: doneStill } = await f.service.from('tasks').select('status').eq('id', r8Done!.id).single();
      assertEquals(doneStill?.status, 'completed');
      const { count: openGone } = await f.service.from('tasks').select('id', { count: 'exact', head: true }).eq('id', r8Open!.id);
      assertEquals(openGone, 0);
      await f.mcp.callTool('press_card_button', { card: r8GrpDel.structured.card as string, button: 'undo' });

      // R14: create_quiz tied to spaced_review task + submit_quiz_answers (0/3) completes task with score_passed=false.
      const quiz = await f.mcp.callTool('create_quiz', {
        kind: 'quiz',
        topics: [kHandles[0]!],
        task: r14H,
        questionCount: 3,
        brief: 'Kısa tekrar testi',
        content: {
          title: 'R14 Testi',
          questions: [
            { topicId: kHandles[0]!, prompt: 'Soru 1: 2+2 nedir?', choices: ['3', '4'], answerIndex: 1, answer: '4', explanation: '2+2=4' },
            { topicId: kHandles[0]!, prompt: 'Soru 2: 3+3 nedir?', choices: ['5', '6'], answerIndex: 1, answer: '6', explanation: '3+3=6' },
            { topicId: kHandles[0]!, prompt: 'Soru 3: 4+4 nedir?', choices: ['7', '8'], answerIndex: 1, answer: '8', explanation: '4+4=8' },
          ],
        },
      });
      assertEquals(quiz.isError, false);
      const zMatch = /Z(?:[0-9a-f]{8}|\d+)/.exec(quiz.text);
      assert(zMatch, `No Z handle in create_quiz output: ${quiz.text}`);
      const scored = await f.mcp.callTool('submit_quiz_answers', {
        quiz: zMatch[0],
        answers: [
          { question: 'q1', choice: 0 },
          { question: 'q2', choice: 0 },
          { question: 'q3', choice: 0 },
        ],
      });
      assertEquals(scored.isError, false);
      assertEquals(scored.structured.passed, false);
      const { data: r14After } = await f.service
        .from('tasks')
        .select('status, score_passed')
        .eq('id', r14Task!.id)
        .single();
      assertEquals(r14After?.status, 'completed');
      assertEquals(r14After?.score_passed, false);
    });
  },
});

Deno.test({
  name: 'Faz 1a · §1.1 checkin narrative report via external mock LLM control API',
  ignore: !IT_ENABLED,
  async fn() {
    await llmReset();
    try {
      await withTestUser(async (f) => {
        const { topicIds } = await seedCourseTopic(f, 'Akışkanlar', ['Bernoulli']);
        const { data: taskRow } = await f.service
          .from('tasks')
          .insert({
            user_id: f.userId,
            topic_id: topicIds[0]!,
            title: 'Bernoulli soruları',
            type: 'problem_set',
            due_date: f.today,
            target_count: 10,
            source: 'manual',
          })
          .select('id')
          .single();

        // Both parallel readers (CheckinProgressSchema + CheckinPlanSchema) strip unknown
        // keys, so queueing the combined payload twice is 100% order-independent.
        const combinedExtraction = JSON.stringify({
          summary: 'Bernoulli soruları bitti (8/10 doğru).',
          taskOutcomes: [
            {
              taskId: 'T1',
              outcome: 'completed',
              problemsSolved: 10,
              correctCount: 8,
              daysAgo: null,
              correctsEarlierReport: false,
              confidence: 4,
              weakConcept: null,
              weakResolved: false,
              weakDetail: null,
              weakConcrete: false,
            },
          ],
          bulkOutcomes: [],
          topicStruggles: [],
          unmatchedMentions: [],
          advancedMaterialTopics: [],
          timeLogs: [],
          mistakeResolutions: [],
          extraWork: [],
          examResults: [],
          attachmentPlacements: [],
          plannedWork: [],
          dayClearances: [],
          reopenedWeekdays: [],
          capacityWaivers: [],
          capacityWaiverRemovals: [],
          dayBudgets: [],
          dayLoads: [],
          courseHolds: [],
          dayTargets: [],
          taskReschedules: [],
          taskBreakdowns: [],
          attachmentTasks: [],
          taskEdits: [],
          taskGroups: [],
          taskUngroups: [],
          daySwaps: [],
          syllabusOrders: [],
          weekTidies: [],
          taskNotes: [],
          taskRemovals: [],
          backlogActions: [],
          examChanges: [],
          examScopes: [],
          examPlans: [],
          priorities: [],
          reminders: [],
          infoRequests: [],
          undoPreviousReport: false,
        });
        await llmQueue([combinedExtraction, combinedExtraction]);

        const res = await f.mcp.callTool('checkin', {
          text: 'Bugün Bernoulli sorularını bitirdim, 10 soruda 8 doğru yaptım.',
          mode: 'propose',
        });
        assertEquals(res.isError, false);
        assertEquals(res.structured.ok, true);
        const cardRef = res.structured.card as string;
        assert(typeof cardRef === 'string' && cardRef.includes(':'));

        const recorded = await llmCalls();
        assert(recorded.calls.length >= 2);

        const applied = await f.mcp.callTool('press_card_button', { card: cardRef, button: 'apply' });
        assertEquals(applied.isError, false);
        const { data: after } = await f.service
          .from('tasks')
          .select('status, correct_count, score_passed')
          .eq('id', taskRow!.id)
          .single();
        assertEquals(after?.status, 'completed');
        assertEquals(after?.correct_count, 8);
        assertEquals(after?.score_passed, true);

        const undone = await f.mcp.callTool('press_card_button', { card: cardRef, button: 'undo' });
        assertEquals(undone.isError, false);
        const { data: reverted } = await f.service
          .from('tasks')
          .select('status, score_passed')
          .eq('id', taskRow!.id)
          .single();
        assertEquals(reverted?.status, 'pending');
        assertEquals(reverted?.score_passed, null);
      });
    } finally {
      await llmReset();
    }
  },
});
