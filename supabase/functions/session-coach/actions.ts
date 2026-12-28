// The three things session-coach answers, with the model and the rate limit
// handed in — so the tests can run them against a scripted model.
//
// None of them may leave the student waiting on an error: the app shows its
// own briefing card and its own question whatever happens here. A refusal, a
// timeout or an unusable answer becomes "nothing to add" (briefing, label)
// or the template question.
import {
  CoachBriefingDraftSchema,
  CoachLabelDraftSchema,
  CoachQuestionDraftSchema,
  type DebriefCause,
  type DebriefQuestionResponse,
  type DebriefTrigger,
  type SessionBriefingResponse,
} from '../_shared/contracts/session-coach.contract.ts';
import { chipsFor, hasCoachHistory, templateQuestion } from '../_shared/domain/session-coach.ts';
import type { Logger } from '../_shared/http.ts';
import type { LlmProvider } from '../_shared/llm/provider.ts';
import {
  BRIEFING_SYSTEM,
  briefingPrompt,
  cleanBriefing,
  cleanLabel,
  cleanQuestion,
  type CoachContext,
  historyOf,
  LABEL_SYSTEM,
  labelPrompt,
  QUESTION_SYSTEM,
  questionPrompt,
  stepOf,
} from './coach.ts';
import type { CoachBase } from './load.ts';

export interface CoachDeps {
  /** The student's model with their key; may throw when there is no key at all. */
  llm: () => LlmProvider;
  /** Counts the call against the student's allowance; false once it is used up. */
  allow: () => Promise<boolean>;
  log: Pick<Logger, 'info' | 'error'>;
}

/** Room for a thinking model's reasoning and a few lines of JSON. */
const MAX_OUTPUT_TOKENS = 4_000;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Kokpit: a focus note when the topic has a history; nothing — and no model call — when it has none. */
export async function briefing(ctx: CoachContext, deps: CoachDeps): Promise<SessionBriefingResponse> {
  const history = historyOf(ctx);
  const nothing = (reason: SessionBriefingResponse['reason']): SessionBriefingResponse => ({
    note: null,
    focusMistakeIds: [],
    reason,
    history,
  });
  if (!hasCoachHistory(history)) return nothing('no_history');
  if (!(await deps.allow())) return nothing('unavailable');

  try {
    const { prompt, handles } = briefingPrompt(ctx);
    const result = await deps.llm().generateStructured({
      system: BRIEFING_SYSTEM,
      user: prompt,
      schema: CoachBriefingDraftSchema,
      schemaName: 'coach_briefing',
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
    const clean = cleanBriefing(result.data, handles);
    deps.log.info('briefing_written', { model: result.model, chars: clean.note?.length ?? 0, focus: clean.focusMistakeIds.length });
    return clean.note === null ? nothing('unavailable') : { note: clean.note, focusMistakeIds: clean.focusMistakeIds, reason: 'ok', history };
  } catch (error) {
    deps.log.error('briefing_failed', { message: messageOf(error) });
    return nothing('unavailable');
  }
}

export interface QuestionInput {
  trigger: DebriefTrigger;
  estimateMinutes: number | null;
  actualMinutes: number;
}

/** Yarış Mühendisi: one question that leaves the diagnosis to the student, and the chips to answer with. */
export async function question(base: CoachBase, input: QuestionInput, deps: CoachDeps): Promise<DebriefQuestionResponse> {
  const step = stepOf(base.task);
  const template: DebriefQuestionResponse = { question: templateQuestion(step, input.trigger, base.studyStyle), chips: chipsFor(step), source: 'template' };
  if (!(await deps.allow())) return template;
  try {
    const result = await deps.llm().generateStructured({
      system: QUESTION_SYSTEM,
      user: questionPrompt(base, input.trigger, input.estimateMinutes, input.actualMinutes),
      schema: CoachQuestionDraftSchema,
      schemaName: 'coach_question',
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
    const asked = cleanQuestion(result.data.question);
    deps.log.info('question_written', { model: result.model, usable: asked !== null });
    return asked === null ? template : { question: asked, chips: chipsFor(step, result.data.chips), source: 'model' };
  } catch (error) {
    deps.log.error('question_failed', { message: messageOf(error) });
    return template;
  }
}

export interface LabelInput {
  topic: string;
  course: string;
  cause: DebriefCause | null;
  body: string;
}

/** A 2–4 word label for the student's sentence; null when none could be had. The sentence is only read. */
export async function label(input: LabelInput, deps: CoachDeps): Promise<string | null> {
  if (!(await deps.allow())) return null;
  try {
    const result = await deps.llm().generateStructured({
      system: LABEL_SYSTEM,
      user: labelPrompt(input),
      schema: CoachLabelDraftSchema,
      schemaName: 'coach_label',
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
    return cleanLabel(result.data.label);
  } catch (error) {
    deps.log.error('label_failed', { message: messageOf(error) });
    return null;
  }
}
