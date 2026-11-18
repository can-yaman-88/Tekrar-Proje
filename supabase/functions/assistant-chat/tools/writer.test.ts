import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { QuizDraftSchema } from '../../_shared/contracts/assistant.contract.ts';
import type { ToolContext } from './context.ts';
import { DraftNeededError, type OutsideWriter, write } from './writer.ts';

const request = { system: 'SYSTEM', user: 'USER', schema: QuizDraftSchema, schemaName: 'quiz', reserveMs: 0 };
const ctxWith = (outside: OutsideWriter) => ({ outside, deadline: 0 }) as unknown as ToolContext;

Deno.test('an outside AI\'s draft is taken instead of a model call, checked against the writer\'s schema', async () => {
  const draft = { title: 'Carnot', questions: [{ topicId: 'K1', prompt: 'Verim?', choices: ['a', 'b'], answerIndex: 0, answer: 'a', explanation: 'çünkü' }] };
  const result = await write(ctxWith({ drafts: new Map([['quiz', draft]]), asked: [] }), request);
  assertEquals(result.data.title, 'Carnot');
  assertEquals(result.model, 'outside');
});

Deno.test('without a draft, the writer\'s brief is kept for the outside AI and nothing is written', async () => {
  const outside: OutsideWriter = { drafts: new Map(), asked: [] };
  await assertRejects(() => write(ctxWith(outside), request), DraftNeededError);
  assertEquals(outside.asked.map((brief) => [brief.schemaName, brief.system, brief.user]), [['quiz', 'SYSTEM', 'USER']]);
});

Deno.test('a draft of the wrong shape is refused with where it went wrong', async () => {
  await assertRejects(
    () => write(ctxWith({ drafts: new Map([['quiz', { title: 'x', questions: 'none' }]]), asked: [] }), request),
    Error,
    'questions',
  );
});
