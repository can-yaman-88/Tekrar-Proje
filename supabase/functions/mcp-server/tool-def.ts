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
  /** Optional predicate for hybrid tools (e.g. daily_note action="get") that are read-only for some argument shapes. */
  readOnlyArgs?: (args: A) => boolean;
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

/** Optional idempotency key (K8): replays the cached outcome when repeated within 7 days. */
export const requestIdField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional idempotency key (1–128 chars). Repeating the same key for this tool within 7 days replays the prior result without repeating writes.');

/** Single day parameter (K11): either an integer offset from today or a YYYY-MM-DD calendar date. */
export const dayField = (what: string) =>
  z.union([z.number().int().min(-365).max(365), z.string().trim().min(1).max(32)]).describe(what);
