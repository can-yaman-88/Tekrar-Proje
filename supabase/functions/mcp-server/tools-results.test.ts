import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { LlmProvider, StructuredRequest, StructuredResult } from '../_shared/llm/provider.ts';
import type { CheckinContext } from '../daily-checkin/repository.ts';
import { toolByName } from './tools.ts';
import { findGroupTaskIds, runCheckinExtraction } from './tools-results.ts';

Deno.test('findGroupTaskIds detects group parent tasks and ignores child steps / plain tasks', () => {
  const parents = findGroupTaskIds(
    ['parent-1', 'step-1', 'plain-1'],
    [
      { parent_task_id: 'parent-1' },
      { parent_task_id: 'parent-1' },
      { parent_task_id: 'other-parent' },
    ],
  );
  assertEquals(parents.has('parent-1'), true);
  assertEquals(parents.has('step-1'), false);
  assertEquals(parents.has('plain-1'), false);
  assertEquals(parents.has('other-parent'), false);
});

Deno.test('record_task_results & checkin schemas accept SARTNAME sample calls and enforce bounds', () => {
  const recordDef = toolByName('record_task_results')!;
  assertEquals(recordDef.writes, true);
  assert(
    recordDef.input.safeParse({
      mode: 'apply',
      results: [{ task: 'T1', outcome: 'done', score: { got: 7, max: 10 } }],
    }).success,
  );
  assert(
    recordDef.input.safeParse({
      mode: 'dry_run',
      results: [{ task: 'T2', outcome: 'done', score: { got: 0, max: 5 }, minutes: 25, logTime: true, day: '2026-12-03' }],
      requestId: 'req-abc',
    }).success,
  );
  assertEquals(recordDef.input.safeParse({ mode: 'apply', results: [] }).success, false);
  assertEquals(recordDef.input.safeParse({ mode: 'apply', results: [{ task: 'T1', outcome: 'bad' }] }).success, false);

  const checkinDef = toolByName('checkin')!;
  assertEquals(checkinDef.writes, true);
  assert(checkinDef.input.safeParse({ text: 'Bugün termodinamik testini bitirdim, 10 soruda 8 doğru.' }).success);
  assert(checkinDef.input.safeParse({ text: '/yarını boşalt', mode: 'dry_run', day: 0 }).success);
  assertEquals(checkinDef.input.safeParse({ text: 'ab' }).success, false);
});

Deno.test('runCheckinExtraction runs parallel progress+plan readers for prose and unaliases handles', async () => {
  const seenSchemas: string[] = [];
  const fakeLlm: LlmProvider = {
    name: 'openai',
    generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
      seenSchemas.push(req.schemaName);
      if (req.schemaName === 'checkin_progress') {
        const data = req.schema.parse({
          summary: 'Termo quizi bitti.',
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
        });
        return Promise.resolve({ data, model: 'mock-model', outputTokens: 100 });
      }
      const data = req.schema.parse({
        summary: 'Termo quizi bitti.',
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
      return Promise.resolve({ data, model: 'mock-model', outputTokens: 80 });
    },
  };

  const context: CheckinContext = {
    tasks: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        topicId: '22222222-2222-4222-8222-222222222222',
        title: 'Carnot quiz',
        type: 'quiz',
        status: 'pending',
        dueDate: '2026-12-04',
        targetCount: 10,
        completedCount: 0,
        estimatedMinutes: 30,
        instructions: null,
        source: 'manual',
        parentTaskId: null,
        originExamId: null,
        isPriority: false,
        pinned: false,
      },
    ],
    topics: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        courseId: '33333333-3333-4333-8333-333333333333',
        title: 'Carnot çevrimi',
        courseName: 'Termodinamik',
        weekNumber: 3,
        position: 0,
        srs: { easeFactor: 2.5, intervalDays: 1, repetitions: 0 },
        nextReviewOn: null,
        lastReviewedOn: null,
        loopSteps: [],
      },
    ],
    courses: [{ id: '33333333-3333-4333-8333-333333333333', name: 'Termodinamik' }],
    exams: [],
    openMistakes: [],
    sessionNotes: [],
    sideTasks: [],
    hiddenModules: [],
    studyStyle: 'feynman',
  };

  const result = await runCheckinExtraction({
    llm: fakeLlm,
    logDate: '2026-12-04',
    report: 'Carnot quizini bitirdim, 10 soruda 8 doğru.',
    context,
    commandState: null,
    maxOutputTokens: 4000,
  });

  assertEquals(seenSchemas.sort(), ['checkin_plan', 'checkin_progress']);
  assertEquals(result.model, 'mock-model');
  assertEquals(result.extraction.taskOutcomes.length, 1);
  assertEquals(result.extraction.taskOutcomes[0]?.taskId, '11111111-1111-4111-8111-111111111111');
  assertEquals(result.extraction.taskOutcomes[0]?.correctCount, 8);
});
