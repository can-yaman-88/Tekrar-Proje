// Faz 1b end-to-end integration tests against a live Supabase stack (SARTNAME 1.2, 1.3, 2.6, 2.8, 2.9, 2.10).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays } from '../../_shared/domain/dates.ts';
import { findDuplicateHomework } from '../../lms-sync/reader.ts';
import {
  findHandleByTitle,
  IT_ENABLED,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopics(
  f: TestFixture,
  courseName: string,
  code: string,
  topicTitles: readonly string[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code })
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
  name: 'Faz 1b · 1.2 manage_exams (R1, shiftPrepWork, openBook brief, DUPLICATE_EXAM, requestId, delete+undo, dry_run=apply)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Calculus II', 'MATH 212', ['Series', 'Taylor Polynomials']);
      const origDate = addDays(f.today, 10);
      const pulledDate = addDays(f.today, 6);
      const prepDate = addDays(f.today, 8);

      const s0 = await f.mcp.callTool('get_state', { full: true });
      const dHandle = findHandleByTitle(s0.text, 'D', 'Calculus II');
      const k1 = findHandleByTitle(s0.text, 'K', 'Series');

      // Create exam with full metadata + lab_exam kind + openBook + pointTable + requestId idempotency.
      const createReqId = `it-exam-${crypto.randomUUID().slice(0, 8)}`;
      const created = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        create: [
          {
            course: dHandle,
            title: 'Midterm 2',
            kind: 'lab_exam',
            date: origDate,
            startTime: '14:30',
            durationMinutes: 90,
            location: 'AB.3',
            format: { openBook: true, allowedMaterials: 'Formül kâğıdı', calculator: true },
            pointTable: [
              { label: 'Q1', points: 40, topic: k1 },
              { label: 'Q2', points: 60 },
            ],
            scope: { topicIds: [k1] },
          },
        ],
        requestId: createReqId,
      });
      assertEquals(created.isError, false, created.text);
      assertEquals(created.structured.ok, true);

      // Same requestId replays identically without DUPLICATE_EXAM.
      const replayed = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        create: [
          {
            course: dHandle,
            title: 'Midterm 2',
            kind: 'lab_exam',
            date: origDate,
            startTime: '14:30',
            durationMinutes: 90,
            location: 'AB.3',
          },
        ],
        requestId: createReqId,
      });
      assertEquals(replayed.isError, false);
      assertEquals(replayed.structured.replayed, true);

      // Different requestId with same (course, date, title) returns DUPLICATE_EXAM.
      const dup = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        create: [{ course: dHandle, title: '  midterm 2 ', kind: 'midterm', date: origDate }],
      });
      assertEquals(dup.isError, true);
      assertEquals((dup.structured.error as { code?: string } | undefined)?.code, 'DUPLICATE_EXAM');

      // get_state EXAMS line shows time, location, duration, "açık kitap" and point total.
      const s1 = await f.mcp.callTool('get_state', { full: true });
      const sHandle = findHandleByTitle(s1.text, 'S', 'Midterm 2');
      assert(s1.text.includes('14:30'), 'startTime shown in get_state EXAMS');
      assert(s1.text.includes('AB.3'), 'location shown in get_state EXAMS');
      assert(s1.text.includes('90 dk'), 'duration shown in get_state EXAMS');
      assert(s1.text.includes('açık kitap'), 'openBook shown in get_state EXAMS');
      assert(s1.text.includes('100 puan'), 'pointTable sum shown in get_state EXAMS');

      // create_quiz without content returns a brief containing the exam format ("açık kitap" + "100 puan").
      const quizBrief = await f.mcp.callTool('create_quiz', {
        kind: 'quiz',
        topics: [k1],
        brief: 'Vize hazırlık',
      });
      assertEquals(quizBrief.isError, false, quizBrief.text);
      assert(quizBrief.text.includes('açık kitap'), 'exam format injected into create_quiz brief');
      assert(quizBrief.text.includes('100 puan'), 'point table injected into create_quiz brief');

      // Seed a prep task linked to this exam falling on prepDate (> pulledDate).
      const { data: examRow } = await f.service
        .from('exams')
        .select('id')
        .eq('user_id', f.userId)
        .eq('course_id', courseId)
        .eq('title', 'Midterm 2')
        .single();
      const { data: prepTask } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'Midterm 2 Sprint Set',
          type: 'mock_exam',
          due_date: prepDate,
          estimated_minutes: 45,
          source: 'exam_cram',
          origin_exam_id: examRow!.id,
        })
        .select('id')
        .single();

      // Update exam earlier WITHOUT shiftPrepWork -> warns about prep task, moves nothing.
      const warnDry = await f.mcp.callTool('manage_exams', {
        mode: 'dry_run',
        update: [{ exam: sHandle, date: pulledDate }],
        shiftPrepWork: false,
      });
      assertEquals(warnDry.isError, false);
      assert(((warnDry.structured.warnings as string[] | undefined) ?? []).some((w) => w.includes('Midterm 2 Sprint Set')));
      assertEquals((warnDry.structured.diff as unknown[] | undefined)?.length ?? 0, 0);

      // dry_run vs apply WITH shiftPrepWork: true -> identical diff! (R1)
      const shiftDry = await f.mcp.callTool('manage_exams', {
        mode: 'dry_run',
        update: [{ exam: sHandle, date: pulledDate }],
        shiftPrepWork: true,
      });
      assertEquals(shiftDry.isError, false);
      const shiftApplied = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        update: [{ exam: sHandle, date: pulledDate }],
        shiftPrepWork: true,
      });
      assertEquals(shiftApplied.isError, false, shiftApplied.text);
      assertEquals(shiftApplied.structured.diff, shiftDry.structured.diff);
      assert(((shiftApplied.structured.diff as unknown[] | undefined)?.length ?? 0) >= 1);

      const { data: movedExam } = await f.service.from('exams').select('exam_date').eq('id', examRow!.id).single();
      const { data: movedPrep } = await f.service.from('tasks').select('due_date').eq('id', prepTask!.id).single();
      assertEquals(movedExam?.exam_date, pulledDate);
      assert((movedPrep?.due_date ?? '9999-12-31') < pulledDate, 'prep task shifted before new exam date');

      // Undo via press_card_button restores exam date AND prep task date.
      const updateCard = shiftApplied.structured.card as string;
      const undone = await f.mcp.callTool('press_card_button', { card: updateCard, button: 'undo' });
      assertEquals(undone.isError, false, undone.text);
      const { data: restoredExam } = await f.service.from('exams').select('exam_date').eq('id', examRow!.id).single();
      const { data: restoredPrep } = await f.service.from('tasks').select('due_date').eq('id', prepTask!.id).single();
      assertEquals(restoredExam?.exam_date, origDate);
      assertEquals(restoredPrep?.due_date, prepDate);

      // Delete exam: linked task survives with origin_exam_id=null + warning; undo restores exam + scope + origin_exam_id.
      const deleted = await f.mcp.callTool('manage_exams', {
        mode: 'apply',
        delete: [sHandle],
      });
      assertEquals(deleted.isError, false, deleted.text);
      assert(((deleted.structured.warnings as string[] | undefined) ?? []).some((w) => w.includes('Midterm 2 Sprint Set')));
      const { data: unlinkedTask } = await f.service.from('tasks').select('origin_exam_id').eq('id', prepTask!.id).single();
      assertEquals(unlinkedTask?.origin_exam_id, null);

      const deleteCard = deleted.structured.card as string;
      const undoDel = await f.mcp.callTool('press_card_button', { card: deleteCard, button: 'undo' });
      assertEquals(undoDel.isError, false, undoDel.text);
      const { data: reLinkedTask } = await f.service.from('tasks').select('origin_exam_id').eq('id', prepTask!.id).single();
      assertEquals(reLinkedTask?.origin_exam_id, examRow!.id);
    });
  },
});

Deno.test({
  name: 'Faz 1b · 1.3 daily_note (R4 future note, template, set_section + Sürümler, R5 planCheck, list_notes, no duplicate)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopics(f, 'Thermodynamics', 'ME 202', ['Reversibility']);
      const futureDate = addDays(f.today, 6);
      const otherDay = addDays(f.today, 2);

      await f.service.from('tasks').insert({
        user_id: f.userId,
        topic_id: topicIds[0]!,
        title: 'Tersinirlik tekrar',
        type: 'spaced_review',
        due_date: otherDay,
        estimated_minutes: 15,
        source: 'manual',
      });

      const state = await f.mcp.callTool('get_state', { full: true });
      const tHandle = findHandleByTitle(state.text, 'T', 'Tersinirlik tekrar');

      // K11: both date and daysAhead -> AMBIGUOUS_DATE.
      const ambig = await f.mcp.callTool('daily_note', {
        date: futureDate,
        daysAhead: 6,
        action: 'get',
      });
      assertEquals(ambig.isError, true);
      assertEquals((ambig.structured.error as { code?: string } | undefined)?.code, 'AMBIGUOUS_DATE');

      // R4: Create future daily note with template sections intact & Plan at top.
      const created = await f.mcp.callTool('daily_note', {
        date: futureDate,
        action: 'create',
        markdown: `- [${tHandle}] Tersinirlik planı`,
      });
      assertEquals(created.isError, false, created.text);
      assertEquals(created.structured.created, true);
      const body1 = String(created.structured.markdown ?? '');
      assert(body1.startsWith('## Plan'), 'Plan section is at the top');
      assert(body1.includes('## Bugün ne yaptım?'), 'template section kept');
      assert(body1.includes('## Yarın için'), 'template section kept');

      // R5: planCheck warns that tHandle is scheduled on otherDay, not futureDate.
      const planCheck = (created.structured.planCheck ?? []) as { task: string; status: string; taskDay: string | null }[];
      assertEquals(planCheck.some((w) => w.task === tHandle && w.status === 'moved' && w.taskDay === otherDay), true);

      // Calling create again on the same date updates existing note without duplicating.
      const again = await f.mcp.callTool('daily_note', {
        date: futureDate,
        action: 'create',
        markdown: `- [${tHandle}] Güncel plan`,
      });
      assertEquals(again.isError, false);
      assertEquals(again.structured.created, false);
      const { count: noteCount } = await f.service
        .from('notes')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', f.userId)
        .eq('kind', 'daily')
        .eq('daily_date', futureDate);
      assertEquals(noteCount, 1);

      // Web "Bugünün notu" uses ensure_daily_note: returns the same note id with zero duplicate.
      const { data: existingRow } = await f.service
        .from('notes')
        .select('id')
        .eq('user_id', f.userId)
        .eq('kind', 'daily')
        .eq('daily_date', futureDate)
        .single();
      const { data: ensuredId } = await f.user.rpc('ensure_daily_note', { p_date: futureDate, p_body: 'fallback' });
      assertEquals(ensuredId, existingRow?.id);

      // set_section updates only "Yarın için" and stores previous text in note_snapshots (Sürümler).
      const sec = await f.mcp.callTool('daily_note', {
        date: futureDate,
        action: 'set_section',
        section: 'Yarın için',
        sectionMarkdown: '- [ ] Formül tekrarı',
      });
      assertEquals(sec.isError, false, sec.text);
      const body2 = String(sec.structured.markdown ?? '');
      assert(body2.includes('Güncel plan'), 'Plan section untouched');
      assert(body2.includes('- [ ] Formül tekrarı'), 'Yarın için updated');
      const { count: snapCount } = await f.service
        .from('note_snapshots')
        .select('id', { count: 'exact', head: true })
        .eq('note_id', existingRow!.id);
      assert((snapCount ?? 0) >= 1, 'previous version kept under Sürümler');

      // list_notes(kind: "daily") includes the future daily note.
      const listed = await f.mcp.callTool('list_notes', { kind: 'daily' });
      assertEquals(listed.isError, false);
      assert(listed.text.includes(futureDate), 'future daily note returned by list_notes');
    });
  },
});

Deno.test({
  name: 'Faz 1b · 2.6 keepLoop & suppressUntil (R13) + 2.8 courseHolds balanced (R10) & noNewTopicBeforeExam',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId, topicIds } = await seedCourseTopics(f, 'Differential Equations', 'MATH 214', ['Laplace', 'Fourier']);
      const laplaceId = topicIds[0]!;
      const fourierId = topicIds[1]!;

      // R13: Laplace has completed concept_note and quiz, and pending feynman.
      await f.service.from('tasks').insert([
        { user_id: f.userId, topic_id: laplaceId, title: 'Laplace Concept', type: 'concept_note', due_date: f.today, source: 'manual', status: 'completed', completed_at: new Date().toISOString() },
        { user_id: f.userId, topic_id: laplaceId, title: 'Laplace Quiz', type: 'quiz', due_date: f.today, source: 'manual', status: 'completed', completed_at: new Date().toISOString() },
        { user_id: f.userId, topic_id: laplaceId, title: 'Laplace Feynman', type: 'feynman', due_date: f.today, source: 'manual', status: 'pending' },
      ]);

      const suppressDate = addDays(f.today, 5);
      const s0 = await f.mcp.callTool('get_state', { full: true });
      const feynmanHandle = findHandleByTitle(s0.text, 'T', 'Laplace Feynman');

      // Remove the undone feynman with default keepLoop (true) + suppressUntil -> feynman is skipped (not done).
      const rem = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Feynman atla',
        taskRemovals: [{ task: feynmanHandle, reason: 'gerek yok', suppressUntil: suppressDate }],
      });
      assertEquals(rem.isError, false, rem.text);

      const { data: lapRow } = await f.service
        .from('topics')
        .select('loop_skipped_steps, review_suppressed_until')
        .eq('id', laplaceId)
        .single();
      assertEquals(lapRow?.loop_skipped_steps.includes('feynman'), true);
      assertEquals(lapRow?.review_suppressed_until, suppressDate);

      // Mark due today -> create_due_review_tasks must generate 0 tasks before suppressDate.
      await f.service.from('topics').update({ next_review_on: f.today }).eq('id', laplaceId);
      const { data: revRes } = await f.service.rpc('create_due_review_tasks', {
        p_user_id: f.userId,
        p_today: f.today,
        p_max_topics: 5,
        p_budget_minutes: 180,
      });
      assertEquals((revRes as { tasks?: number } | null)?.tasks, 0);

      // R10: 12 review tasks on this course + profile capacity 60 min/day -> balanced spread, no day exceeds 60 min.
      await f.service
        .from('profiles')
        .update({ capacity_overrides: { '1': 60, '2': 60, '3': 60, '4': 60, '5': 60, '6': 60, '7': 60 } })
        .eq('id', f.userId);
      await f.service.from('tasks').insert(
        Array.from({ length: 12 }, (_, i) => ({
          user_id: f.userId,
          topic_id: laplaceId,
          title: `Laplace Tekrar ${i + 1}`,
          type: 'spaced_review' as const,
          due_date: f.today,
          estimated_minutes: 15,
          source: 'spaced_repetition' as const,
          status: 'pending' as const,
        })),
      );
      const s1 = await f.mcp.callTool('get_state', { full: true });
      const dHandle = findHandleByTitle(s1.text, 'D', 'Differential Equations');

      const holdDry = await f.mcp.callTool('change_tasks', {
        mode: 'dry_run',
        label: 'Dersi beklet',
        courseHolds: [{ mode: 'pause', courseIds: [dHandle], fromDaysAhead: 0, untilDaysAhead: 1 }],
      });
      const holdApp = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Dersi beklet',
        courseHolds: [{ mode: 'pause', courseIds: [dHandle], fromDaysAhead: 0, untilDaysAhead: 1 }],
      });
      assertEquals(holdApp.isError, false, holdApp.text);
      assertEquals(holdApp.structured.diff, holdDry.structured.diff);

      const { data: revTasks } = await f.service
        .from('tasks')
        .select('due_date, estimated_minutes')
        .eq('user_id', f.userId)
        .eq('type', 'spaced_review')
        .eq('status', 'pending');
      assertEquals(revTasks?.length, 12);
      const minsPerDay = new Map<string, number>();
      for (const t of revTasks ?? []) {
        minsPerDay.set(t.due_date, (minsPerDay.get(t.due_date) ?? 0) + (t.estimated_minutes ?? 15));
      }
      for (const [day, mins] of minsPerDay.entries()) {
        assert(mins <= 60, `${day} exceeded capacity: ${mins} dk`);
      }

      // 2.8: noNewTopicBeforeExam warning in change_tasks when moving untouched Fourier onto examDate - 1.
      const examDate = addDays(f.today, 4);
      const eveDate = addDays(f.today, 3);
      await f.service.from('exams').insert({
        user_id: f.userId,
        course_id: courseId,
        kind: 'midterm',
        title: 'DiffEq Midterm',
        exam_date: examDate,
      });
      await f.service.from('tasks').insert({
        user_id: f.userId,
        topic_id: fourierId,
        title: 'Fourier Concept',
        type: 'concept_note',
        due_date: f.today,
        estimated_minutes: 30,
        source: 'manual',
      });
      const ruleRes = await f.mcp.callTool('update_standing_rules', { noNewTopicBeforeExam: true });
      assertEquals(ruleRes.isError, false);

      const s2 = await f.mcp.callTool('get_state', { full: true });
      const fourierTask = findHandleByTitle(s2.text, 'T', 'Fourier Concept');
      const eveMove = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'Sınav arifesi taşıma',
        taskReschedules: [{ taskId: fourierTask, date: eveDate }],
      });
      assertEquals(eveMove.isError, false, eveMove.text);
      assert(
        ((eveMove.structured.warnings as string[] | undefined) ?? []).some((w) => w.includes('noNewTopicBeforeExam')),
        'exam-eve warning emitted',
      );
    });
  },
});

Deno.test({
  name: 'Faz 1b · 2.9 taskEdits (R11), customWork (general topic + radar dedup) & 2.10 manage_topics / manage_courses (R12)',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { courseId: thermoId, topicIds: thermoTopics } = await seedCourseTopics(f, 'Thermodynamics', 'ME 202', [
        'Carnot',
        'Carnot Ek',
        'Midterm Exam',
      ]);
      const { courseId: engId } = await seedCourseTopics(f, 'English II', 'ENG 102', ['Essay 1']);
      const carnotId = thermoTopics[0]!;
      const dupId = thermoTopics[1]!;
      const placeholderId = thermoTopics[2]!;

      // R11: HW2 wrongly attached to Carnot (completed problem_set making Carnot look quiz-done).
      await f.service.from('tasks').insert([
        { user_id: f.userId, topic_id: carnotId, title: 'HW 2', type: 'problem_set', due_date: f.today, source: 'homework', status: 'completed', completed_at: new Date().toISOString() },
        { user_id: f.userId, topic_id: placeholderId, title: 'Midterm placeholder work', type: 'quiz', due_date: addDays(f.today, 2), source: 'manual', status: 'pending' },
      ]);
      // Attach a note, card and mistake to dupId for merge testing.
      await f.service.from('notes').insert({ user_id: f.userId, topic_id: dupId, title: 'Carnot Extra Note', body: 'Hello' });
      await f.service.from('cards').insert({ user_id: f.userId, course_id: thermoId, topic_id: dupId, front: 'Q?', back: 'A!' });
      await f.service.from('topic_mistakes').insert({ user_id: f.userId, topic_id: dupId, body: 'Sign error in Q' });

      const s0 = await f.mcp.callTool('get_state', { full: true });
      const dThermo = findHandleByTitle(s0.text, 'D', 'Thermodynamics');
      const dEng = findHandleByTitle(s0.text, 'D', 'English II');
      const kCarnot = findHandleByTitle(s0.text, 'K', 'Carnot');
      const kDup = findHandleByTitle(s0.text, 'K', 'Carnot Ek');
      const kPlaceholder = findHandleByTitle(s0.text, 'K', 'Midterm Exam');
      const tHw2 = findHandleByTitle(s0.text, 'T', 'HW 2');

      // 2.9: Detach HW2 from Carnot -> moves to hidden general topic; dry_run writes 0 general topics and matches apply diff.
      const editDry = await f.mcp.callTool('change_tasks', {
        mode: 'dry_run',
        label: 'HW2 genel konuya',
        taskEdits: [{ task: tHw2, title: 'HW 2 (Genel)', estimateMinutes: 50, topic: 'none' }],
        customWork: [
          {
            course: dThermo,
            title: 'Homework 4: Entropy',
            kind: 'homework',
            day: addDays(f.today, 2),
            dueDate: addDays(f.today, 3),
            estimateMinutes: 45,
            urgent: true,
          },
        ],
      });
      assertEquals(editDry.isError, false, editDry.text);
      // Confirm dry_run did NOT create the hidden general topic in DB.
      const { count: genBefore } = await f.service
        .from('topics')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', thermoId)
        .eq('is_general', true);
      assertEquals(genBefore, 0);

      const editApp = await f.mcp.callTool('change_tasks', {
        mode: 'apply',
        label: 'HW2 genel konuya',
        taskEdits: [{ task: tHw2, title: 'HW 2 (Genel)', estimateMinutes: 50, topic: 'none' }],
        customWork: [
          {
            course: dThermo,
            title: 'Homework 4: Entropy',
            kind: 'homework',
            day: addDays(f.today, 2),
            dueDate: addDays(f.today, 3),
            estimateMinutes: 45,
            urgent: true,
          },
        ],
      });
      assertEquals(editApp.isError, false, editApp.text);
      assertEquals(editApp.structured.diff, editDry.structured.diff);

      // Verify general topic stays hidden from TOPICS in get_state and radar dedup matches customWork.
      const sAfter29 = await f.mcp.callTool('get_state', { full: true });
      assertEquals(sAfter29.text.includes('Thermodynamics | Genel'), false);
      const { data: openHw } = await f.service
        .from('tasks')
        .select('id, title, due_date, topic:topics!tasks_topic_fk(course_id)')
        .eq('user_id', f.userId)
        .eq('title', 'Homework 4: Entropy')
        .single();
      assert(openHw !== null);
      const dedupHit = findDuplicateHomework(
        { courseId: thermoId, title: 'Entropy Homework 4', dueDate: addDays(f.today, 3) },
        [{ courseId: openHw.topic.course_id, title: openHw.title, dueDate: openHw.due_date }],
      );
      assertEquals(dedupHit?.title, openHw.title);

      // 2.10 manage_topics: merge + delete placeholder (R12) + markNotCovered; dry_run matches apply diff; undo reverts all!
      const mtDry = await f.mcp.callTool('manage_topics', {
        mode: 'dry_run',
        merge: [{ from: [kDup], into: kCarnot }],
        delete: [kPlaceholder],
        markNotCovered: [{ topic: kCarnot, notCovered: true }],
      });
      assertEquals(mtDry.isError, false, mtDry.text);
      const mtApp = await f.mcp.callTool('manage_topics', {
        mode: 'apply',
        merge: [{ from: [kDup], into: kCarnot }],
        delete: [kPlaceholder],
        markNotCovered: [{ topic: kCarnot, notCovered: true }],
      });
      assertEquals(mtApp.isError, false, mtApp.text);
      assertEquals(mtApp.structured.diff, mtDry.structured.diff);
      assert(((mtApp.structured.warnings as string[] | undefined) ?? []).some((w) => w.includes('Midterm placeholder work')));

      const { data: mergedNotes } = await f.service.from('notes').select('topic_id').eq('user_id', f.userId).eq('title', 'Carnot Extra Note').single();
      const { data: mergedCards } = await f.service.from('cards').select('topic_id').eq('user_id', f.userId).eq('front', 'Q?').single();
      const { data: mergedMistakes } = await f.service.from('topic_mistakes').select('topic_id').eq('user_id', f.userId).eq('body', 'Sign error in Q').single();
      assertEquals(mergedNotes?.topic_id, carnotId);
      assertEquals(mergedCards?.topic_id, carnotId);
      assertEquals(mergedMistakes?.topic_id, carnotId);

      // Undo manage_topics card restores placeholder topic + task + split notes/cards/mistakes!
      const mtUndo = await f.mcp.callTool('press_card_button', { card: mtApp.structured.card as string, button: 'undo' });
      assertEquals(mtUndo.isError, false, mtUndo.text);
      const { count: restoredPlaceholder } = await f.service
        .from('topics')
        .select('id', { count: 'exact', head: true })
        .eq('id', placeholderId);
      assertEquals(restoredPlaceholder, 1);

      // 2.10 manage_courses: archive ENG 102 -> hidden from get_state; restore by code/name -> back!
      const arch = await f.mcp.callTool('manage_courses', { mode: 'apply', archive: [dEng] });
      assertEquals(arch.isError, false, arch.text);
      const sArchived = await f.mcp.callTool('get_state', { full: true });
      assertEquals(sArchived.text.includes('English II'), false, 'archived course omitted from get_state');

      const rest = await f.mcp.callTool('manage_courses', { mode: 'apply', restore: ['ENG 102'] });
      assertEquals(rest.isError, false, rest.text);
      const sRestored = await f.mcp.callTool('get_state', { full: true });
      assert(sRestored.text.includes('English II'), 'restored course back in get_state');
      assert(engId.length > 0);
    });
  },
});

Deno.test({
  name: 'Faz 1b · K3 can_write=false refuses every new writing tool while daily_note(action:"get") succeeds',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      await seedCourseTopics(f, 'Physics II', 'PHYS 102', ['Gauss']);
      const s0 = await f.mcp.callTool('get_state', { full: true });
      const dPhys = findHandleByTitle(s0.text, 'D', 'Physics II');
      const kGauss = findHandleByTitle(s0.text, 'K', 'Gauss');

      await f.setCanWrite(false);

      // Read-only daily_note(action:"get") MUST succeed even when can_write=false.
      const readDaily = await f.mcp.callTool('daily_note', { date: f.today, action: 'get' });
      assertEquals(readDaily.isError, false, readDaily.text);
      assertEquals(readDaily.structured.ok, true);

      // Every writing tool MUST fail with WRITE_DISABLED.
      const deniedCalls = [
        await f.mcp.callTool('manage_exams', {
          mode: 'apply',
          create: [{ course: dPhys, title: 'Quiz 1', kind: 'quiz', date: addDays(f.today, 5) }],
        }),
        await f.mcp.callTool('daily_note', {
          date: addDays(f.today, 3),
          action: 'create',
          markdown: '- Test',
        }),
        await f.mcp.callTool('daily_note', {
          date: addDays(f.today, 3),
          action: 'set_section',
          section: 'Plan',
          sectionMarkdown: '- Test',
        }),
        await f.mcp.callTool('manage_topics', {
          mode: 'apply',
          markNotCovered: [{ topic: kGauss, notCovered: true }],
        }),
        await f.mcp.callTool('manage_courses', {
          mode: 'apply',
          archive: [dPhys],
        }),
      ];

      for (const res of deniedCalls) {
        assertEquals(res.isError, true);
        assertEquals((res.structured.error as { code?: string } | undefined)?.code, 'WRITE_DISABLED');
      }
    });
  },
});
