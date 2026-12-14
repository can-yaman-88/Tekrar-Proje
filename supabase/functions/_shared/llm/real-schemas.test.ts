// Every schema that actually goes out over the wire, checked against the
// guards that stand in front of it.
//
// This test exists because the guards were once tuned on synthetic schemas
// alone: the depth limit sat exactly on the real schemas' depth, so every AI
// call failed before a request was ever sent. A guard is only as good as the
// input it was measured against, so the real schemas are the input here.
import { assertEquals } from 'jsr:@std/assert@1';
import {
  AssistantStepSchema,
  assistantStepSchemaFor,
  DEFAULT_ASSISTANT_CAPABILITIES,
  FeynmanReviewDraftSchema,
  QuizDraftSchema,
  ResearchPlanDraftSchema,
  ResearchSynthesisDraftSchema,
  StudyMaterialDraftSchema,
} from '../contracts/assistant.contract.ts';
import { EngineeringCardsDraftSchema, FlashcardDraftSchema } from '../contracts/cards.contract.ts';
import { CheckinCommandSchema, CheckinPlanSchema, CheckinProgressSchema } from '../contracts/daily-checkin.contract.ts';
import { MasAssistDraftSchema, MasBreakdownDraftSchema, MasMilestoneTasksDraftSchema, MasScratchDraftSchema, RadarTriageDraftSchema } from '../contracts/mas.contract.ts';
import { NoteReviewDraftSchema } from '../contracts/note-coach.contract.ts';
import { PastExamDraftSchema } from '../contracts/past-exam.contract.ts';
import { CoachBriefingDraftSchema, CoachLabelDraftSchema, CoachQuestionDraftSchema } from '../contracts/session-coach.contract.ts';
import { SyllabusExtractionSchema } from '../contracts/syllabus.contract.ts';
import { DirectiveParseSchema, PlanPhrasingSchema } from '../contracts/weekly-plan.contract.ts';
import { z } from 'zod';
import { toStrictJsonSchema, type JsonValue } from './json-schema.ts';

const WIRE_SCHEMAS = {
  // The check-in goes out as two readers' schemas; the merged one never does.
  checkin_progress: CheckinProgressSchema,
  checkin_plan: CheckinPlanSchema,
  // A "/" command: the plan reader's schema and study steps.
  checkin_command: CheckinCommandSchema,
  syllabus_extraction: SyllabusExtractionSchema,
  plan_phrasing: PlanPhrasingSchema,
  week_directives: DirectiveParseSchema,
  // The assistant: its step with every toggle on (the largest), and with none.
  assistant_step: AssistantStepSchema,
  assistant_step_read_only: assistantStepSchemaFor({ capabilities: DEFAULT_ASSISTANT_CAPABILITIES, final: false }),
  study_material: StudyMaterialDraftSchema,
  quiz: QuizDraftSchema,
  feynman_review: FeynmanReviewDraftSchema,
  research_plan: ResearchPlanDraftSchema,
  research_synthesis: ResearchSynthesisDraftSchema,
  flashcards: FlashcardDraftSchema,
  // The card writer: mistake-book cards, quiz twins, a bad card rewritten or split.
  engineering_cards: EngineeringCardsDraftSchema,
  past_exam: PastExamDraftSchema,
  // Kokpit and Yarış Mühendisi: the focus note, the debrief question, a note's label.
  coach_briefing: CoachBriefingDraftSchema,
  note_review: NoteReviewDraftSchema,
  coach_question: CoachQuestionDraftSchema,
  coach_label: CoachLabelDraftSchema,
  // MAS: the Gmail radar's triage of candidate mails, and the command box's proposals.
  radar_triage: RadarTriageDraftSchema,
  mas_assist: MasAssistDraftSchema,
  // MAS goals: a month's four weeks named, and a milestone's tasks named.
  mas_breakdown: MasBreakdownDraftSchema,
  mas_milestone_tasks: MasMilestoneTasksDraftSchema,
  mas_scratch_tasks: MasScratchDraftSchema,
} as const;

/** Depth 0 is the root, matching the guard's own counting. */
function measure(node: JsonValue, depth = 0): { depth: number; nodes: number } {
  if (node === null || typeof node !== 'object') return { depth, nodes: 1 };
  let maxDepth = depth;
  let nodes = 1;
  for (const child of Object.values(node)) {
    const inner = measure(child as JsonValue, depth + 1);
    maxDepth = Math.max(maxDepth, inner.depth);
    nodes += inner.nodes;
  }
  return { depth: maxDepth, nodes };
}

for (const [name, schema] of Object.entries(WIRE_SCHEMAS)) {
  Deno.test(`${name} passes the portability guard`, () => {
    const wire = toStrictJsonSchema(schema);
    assertEquals(wire['type'], 'object');
  });

  Deno.test(`${name} keeps room under the guard limits`, () => {
    const size = measure(toStrictJsonSchema(schema));
    // Not a tight assertion: it fails only if a schema grows to where the
    // limits are within reach, which is the moment to revisit them.
    assertEquals(
      size.depth <= 10,
      true,
      `${name} is ${size.depth} levels deep; the guard allows 14, so the margin is nearly gone`,
    );
    // Revisited 14 Dec 2026 (H6): the check-in schemas sat at ~790–800 nodes and
    // a day's own budget plus taking a waiver back added ~50. 900 still leaves a
    // quarter of the guard's 1200 free.
    assertEquals(
      size.nodes <= 900,
      true,
      `${name} has ${size.nodes} nodes; the guard allows 1200, so the margin is nearly gone`,
    );
  });
}

// MAS drafts carry no bounds and no composition even before the wire
// conversion strips them: every limit lives in code (mas-gmail-radar,
// mas-manage), where it is applied the same way whatever the provider.
const BOUND_OR_COMPOSITION = new Set([
  '$ref',
  'allOf',
  'oneOf',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
]);

function keywordsIn(node: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) keywordsIn(item, found);
  } else if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (BOUND_OR_COMPOSITION.has(key)) found.add(key);
      keywordsIn(value, found);
    }
  }
  return found;
}

const MAS_DRAFTS = {
  radar_triage: RadarTriageDraftSchema,
  mas_assist: MasAssistDraftSchema,
  mas_breakdown: MasBreakdownDraftSchema,
  mas_milestone_tasks: MasMilestoneTasksDraftSchema,
  mas_scratch_tasks: MasScratchDraftSchema,
};

for (const [name, schema] of Object.entries(MAS_DRAFTS)) {
  Deno.test(`${name} has no bounds, $ref, allOf or oneOf`, () => {
    assertEquals([...keywordsIn(z.toJSONSchema(schema, { target: 'draft-7' }))], []);
  });
}
