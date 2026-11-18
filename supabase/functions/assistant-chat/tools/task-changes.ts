// execute_task_mutations: the step's task changes, applied now or proposed.
//
// apply when the student asked for exactly these changes; propose when the
// idea is the assistant's. Either way the check-in engine plans them, so a
// proposal's card already says what "Uygula" will do, line by line.
import {
  type AssistantStep,
  type AssistantTaskChanges,
  type CheckinProposal,
  hasTaskChanges,
  TASK_CHANGE_FIELDS,
} from '../../_shared/contracts/assistant.contract.ts';
import { resultBlock } from '../prompt.ts';
import { applyRun, dryRun, planChangesAnything } from './checkin-engine.ts';
import type { ToolContext } from './context.ts';

/** The step's task-change fields, with every handle turned back into an id. */
export function resolvedChanges(ctx: Pick<ToolContext, 'handles'>, step: AssistantStep): AssistantTaskChanges {
  const picked = Object.fromEntries(TASK_CHANGE_FIELDS.map((field) => [field, step[field]])) as AssistantTaskChanges;
  return ctx.handles.resolve(picked);
}

export interface TaskChangeOutcome {
  blocks: string[];
  /** Whether rows changed: the next step needs a fresh look at them. */
  wrote: boolean;
}

export async function runTaskChanges(
  ctx: ToolContext,
  step: AssistantStep,
  model: string,
  done: Set<string>,
  stepMoves: NonNullable<CheckinProposal['stepMoves']> = [],
): Promise<TaskChangeOutcome> {
  if (!hasTaskChanges(step) && stepMoves.length === 0) return { blocks: [], wrote: false };
  const changes: CheckinProposal = {
    ...resolvedChanges(ctx, step),
    examPlans: [],
    ...(stepMoves.length > 0 ? { stepMoves: ctx.handles.resolve(stepMoves) } : {}),
  };
  const key = `changes:${JSON.stringify(changes)}`;
  if (done.has(key)) {
    return { blocks: [resultBlock('execute_task_mutations', ['Bu değişiklikler bu cevapta zaten işlendi; tekrar istenmez.'])], wrote: false };
  }
  done.add(key);
  const apply = step.taskChangeMode === 'apply';
  const label = (step.taskChangeLabel ?? '').trim().slice(0, 120) || 'Görev değişikliği';
  const deps = { service: ctx.service, user: ctx.user, userId: ctx.userId };

  try {
    const outcome = await ctx.answer.run(
      'execute_task_mutations',
      apply ? `${label} uygulanıyor` : `${label} önerisi hazırlanıyor`,
      [],
      async () => {
        if (!apply) {
          const run = await dryRun(deps, ctx.today, changes, label);
          if (!planChangesAnything(run.plan)) {
            return {
              value: {
                lines: ['Planlayıcı bu değişikliklerle yapılacak bir şey bulmadı.', ...run.plan.notes.map((note) => `Not: ${note}`)],
                wrote: false,
              },
              detail: 'değişiklik yok',
              tone: 'warning' as const,
            };
          }
          ctx.answer.addCard({
            type: 'change_set',
            id: ctx.answer.nextCardId('changes'),
            status: 'proposed',
            label,
            lines: run.lines.slice(0, 100),
            dailyLogId: null,
            proposal: { reportDate: ctx.today, changes },
            error: null,
          });
          return {
            value: {
              lines: [
                `Öneri kartı gösterildi, henüz uygulanmadı (${run.lines.length} değişiklik):`,
                ...run.lines.map((line) => `${line.kind}: ${line.text}`),
                ...(run.plan.droppedReferences > 0 ? [`${run.plan.droppedReferences} tanınmayan tutamaç atlandı.`] : []),
              ],
              wrote: false,
            },
            detail: `${run.lines.length} değişiklik önerildi`,
          };
        }
        const run = await applyRun({ ...deps, model }, ctx.today, changes, label);
        ctx.answer.addCard({
          type: 'change_set',
          id: ctx.answer.nextCardId('changes'),
          status: 'applied',
          label,
          lines: run.lines.slice(0, 100),
          dailyLogId: run.dailyLogId,
          proposal: null,
          error: null,
        });
        for (const family of ['tasks', 'checkins', 'capacity', 'topics'] as const) ctx.invalidate.add(family);
        return {
          value: {
            lines: [
              `Uygulandı (${run.lines.length} değişiklik); kartındaki "Geri al" hepsini geri alır:`,
              ...run.lines.map((line) => `${line.kind}: ${line.text}`),
              ...(run.plan.droppedReferences > 0 ? [`${run.plan.droppedReferences} tanınmayan tutamaç atlandı.`] : []),
            ],
            wrote: true,
          },
          detail: `${run.lines.length} değişiklik uygulandı`,
        };
      },
    );
    return { blocks: [resultBlock('execute_task_mutations', outcome.lines)], wrote: outcome.wrote };
  } catch (error) {
    return {
      blocks: [resultBlock('execute_task_mutations', [`Değişiklik yapılamadı: ${error instanceof Error ? error.message : String(error)}`])],
      wrote: false,
    };
  }
}
