// What every tool of the outside AI is made of, shared by tools.ts and the
// files that hold its larger families.
import { z } from 'zod';
import type { CallDeps, CallOutcome, CallPlan, CallScope } from './run.ts';

export interface ToolAnnotations {
  title: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef<A = unknown> {
  name: string;
  description: string;
  input: z.ZodType<A>;
  annotations: ToolAnnotations;
  /** Changes the student's plan, tasks, mistake book, notes or files: refused when the connection's writing is off. */
  writes: boolean;
  plan(args: A, deps: CallDeps): Promise<CallPlan> | CallPlan;
  run(scope: CallScope, args: A, plan: CallPlan): Promise<CallOutcome>;
}

export const tool = <S extends z.ZodType>(def: Omit<ToolDef<z.infer<S>>, 'input'> & { input: S }): ToolDef<z.infer<S>> =>
  def as ToolDef<z.infer<S>>;

export const handle = (what: string) => z.string().min(2).max(12).describe(what);

export function basePlan(shows: string | null, label: string, about = ''): CallPlan {
  return { shows, label, refs: [], files: [], about, drafts: new Map() };
}

export const joined = (blocks: readonly string[]): string => blocks.join('\n\n').trim();

/** A list of the same row kind, as the writing tools take them. */
export const handles = (what: string, max: number) => z.array(handle(what)).max(max).optional();
