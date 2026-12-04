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
import { ThreadHandles } from '../handles.ts';
import { resultBlock } from '../prompt.ts';
import { applyRun, type DailyLogActor, dryRun, type EngineRun, planChangesAnything } from './checkin-engine.ts';
import type { ToolContext } from './context.ts';
import { buildTaskDiff, type TaskDiff } from './task-diff.ts';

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
        if (run.plan.examChanges.length > 0 || run.plan.examScopes.length > 0) ctx.invalidate.add('exams');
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

export type TaskChangeMode = 'apply' | 'propose' | 'dry_run';

export interface ExecutedTaskChanges {
  mode: TaskChangeMode;
  run: EngineRun;
  diff: TaskDiff[];
  warnings: string[];
  cardId: string | null;
  dailyLogId: string | null;
  empty: boolean;
}

/**
 * Structured task-change runner shared by MCP tools (K5, 2.1, 2.4, R7).
 * - Never swallows errors.
 * - Uses cloned handles on dry_run/propose so dry_run followed by apply
 *   produces the exact same TaskDiff[] without leaking phantom handles.
 * - Never creates a card or marks success when the planner produces nothing.
 */
export async function executeTaskChanges(
  ctx: ToolContext,
  input: {
    mode: TaskChangeMode;
    label: string;
    changes: CheckinProposal;
    model: string;
    actor?: DailyLogActor;
  },
): Promise<ExecutedTaskChanges> {
  const deps = { service: ctx.service, user: ctx.user, userId: ctx.userId };
  const label = input.label.trim().slice(0, 120) || 'Görev değişikliği';

  if (input.mode === 'dry_run') {
    const run = await dryRun(deps, ctx.today, input.changes, label);
    const previewHandles = ThreadHandles.from(ctx.handles.toStored());
    const diff = buildTaskDiff(run.plan, run.tasks, previewHandles);
    return {
      mode: 'dry_run',
      run,
      diff,
      warnings: [...run.plan.notes],
      cardId: null,
      dailyLogId: null,
      empty: !planChangesAnything(run.plan),
    };
  }

  if (input.mode === 'propose') {
    const run = await dryRun(deps, ctx.today, input.changes, label);
    const previewHandles = ThreadHandles.from(ctx.handles.toStored());
    const diff = buildTaskDiff(run.plan, run.tasks, previewHandles);
    if (!planChangesAnything(run.plan)) {
      return {
        mode: 'propose',
        run,
        diff,
        warnings: [...run.plan.notes],
        cardId: null,
        dailyLogId: null,
        empty: true,
      };
    }
    const cardId = ctx.answer.nextCardId('changes');
    ctx.answer.addCard({
      type: 'change_set',
      id: cardId,
      status: 'proposed',
      label,
      lines: run.lines.slice(0, 100),
      dailyLogId: null,
      proposal: { reportDate: ctx.today, changes: input.changes },
      error: null,
    });
    return {
      mode: 'propose',
      run,
      diff,
      warnings: [...run.plan.notes],
      cardId,
      dailyLogId: null,
      empty: false,
    };
  }

  // apply: plan first so an empty plan writes nothing and leaves no daily_logs row (R7).
  const preRun = await dryRun(deps, ctx.today, input.changes, label);
  if (!planChangesAnything(preRun.plan)) {
    return {
      mode: 'apply',
      run: preRun,
      diff: [],
      warnings: [...preRun.plan.notes],
      cardId: null,
      dailyLogId: null,
      empty: true,
    };
  }
  const run = await applyRun({ ...deps, model: input.model, actor: input.actor }, ctx.today, input.changes, label);
  const diff = buildTaskDiff(run.plan, run.tasks, ctx.handles);
  const cardId = ctx.answer.nextCardId('changes');
  ctx.answer.addCard({
    type: 'change_set',
    id: cardId,
    status: 'applied',
    label,
    lines: run.lines.slice(0, 100),
    dailyLogId: run.dailyLogId,
    proposal: null,
    error: null,
  });
  for (const family of ['tasks', 'checkins', 'capacity', 'topics'] as const) ctx.invalidate.add(family);
  if (run.plan.examChanges.length > 0 || run.plan.examScopes.length > 0) ctx.invalidate.add('exams');
  return {
    mode: 'apply',
    run,
    diff,
    warnings: [...run.plan.notes, ...(run.logTime?.warnings ?? [])],
    cardId,
    dailyLogId: run.dailyLogId,
    empty: false,
  };
}
