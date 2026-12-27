import { z } from 'zod';
import { IsoDateSchema, StudyStepSchema, TaskTypeSchema } from './enums.contract.ts';

// ---------------------------------------------------------------------------
// What the student asked of a week, as planner settings.
//
// The student writes in their own words ("diferansiyele ağırlık ver, cuma
// hafif olsun"); a model maps that onto these fields, and the deterministic
// planner does the rest. The model never touches the schedule itself.
// ---------------------------------------------------------------------------
const WeekdaySchema = z.number().int().min(1).max(7);

export const PlanFillSchema = z.enum(['spread', 'front', 'back']);
export type PlanFill = z.infer<typeof PlanFillSchema>;

export const PlanReviewModeSchema = z.enum(['normal', 'prioritize', 'postpone']);
export type PlanReviewMode = z.infer<typeof PlanReviewModeSchema>;

export const PlanDirectivesSchema = z.object({
  /** Courses that get more of the week: more topics each turn. */
  focusCourseIds: z.array(z.uuid()).max(20),
  /** Courses that get nothing this week. */
  frozenCourseIds: z.array(z.uuid()).max(20),
  /** When not empty, the only courses that get anything. */
  onlyCourseIds: z.array(z.uuid()).max(20),
  /** Topics that must be done this week: first in line, whole loop. */
  pinnedTopicIds: z.array(z.uuid()).max(20),
  /** Topics left out of this week. */
  excludedTopicIds: z.array(z.uuid()).max(50),
  /** Exams whose topics and reviews go first. */
  examFocusIds: z.array(z.uuid()).max(10),
  /** The whole week's load against a normal one: 0.6 light, 1.3 heavy. */
  intensity: z.number().min(0.25).max(2).nullable(),
  dailyMaxMinutes: z.number().int().min(15).max(960).nullable(),
  dailyMaxTasks: z.number().int().min(1).max(20).nullable(),
  /** Only half-finished loops and reviews: no topic is started. */
  noNewTopics: z.boolean(),
  /** A course's new topics stay off the day before its exam; other courses and reviews are not touched. */
  noNewTopicBeforeExam: z.boolean().default(false),
  /** Which end of the week fills first. */
  fill: PlanFillSchema,
  /** Days off this week, ISO weekday (1 = Monday). */
  closedWeekdays: z.array(WeekdaySchema).max(7),
  /** One day's own budget: minutes outright, or a share of the usual. */
  dayBudgets: z
    .array(
      z.object({
        weekday: WeekdaySchema,
        minutes: z.number().int().min(0).max(960).nullable(),
        scale: z.number().min(0).max(3).nullable(),
      }),
    )
    .max(7),
  /** Work may land on any day, not only the days the course is taught. */
  ignoreClassDays: z.boolean(),
  reviews: PlanReviewModeSchema,
  /** Loop steps not planned this week; the steps after them wait too. */
  skipSteps: z.array(StudyStepSchema).max(4),
  /** Share of the week's minutes per course; unnamed courses split the rest. */
  courseShares: z.array(z.object({ courseId: z.uuid(), percent: z.number().int().min(1).max(100) })).max(20),
  maxTopics: z.number().int().min(1).max(25).nullable(),
  minTopics: z.number().int().min(1).max(25).nullable(),
});
export type PlanDirectives = z.infer<typeof PlanDirectivesSchema>;

/** What a request was understood as, in words the student can check. */
export const PlanInterpretationSchema = z.object({
  /** Everything this plan honours, standing directives included. */
  lines: z.array(z.string()),
  /** What this run will keep for every week from now on. */
  standing: z.array(z.string()),
  /** Parts of the request nothing could be done with. */
  warnings: z.array(z.string()),
});
export type PlanInterpretation = z.infer<typeof PlanInterpretationSchema>;

// ---------------------------------------------------------------------------
// Client ⇄ Edge Function
// ---------------------------------------------------------------------------
export const WeeklyPlanActionSchema = z.enum(['generate', 'preview', 'apply']);
export type WeeklyPlanAction = z.infer<typeof WeeklyPlanActionSchema>;

/**
 * replace: the untouched plan work in range makes way for the new plan.
 * add: nothing is removed — the plan goes on top of what is already there.
 */
export const WeeklyPlanModeSchema = z.enum(['replace', 'add']);
export type WeeklyPlanMode = z.infer<typeof WeeklyPlanModeSchema>;

export const WeeklyPlanRequestSchema = z.object({
  /**
   * preview: plan and show, write nothing. apply: write a preview (runId).
   * generate: both at once — the Monday job, and app versions from before
   * previews existed.
   */
  action: WeeklyPlanActionSchema.default('generate'),
  /** Defaults to the caller's current week (Monday). */
  weekStart: IsoDateSchema.optional(),
  /**
   * The phone's own date. Planning starts here, so a plan made mid-week never
   * lands on a day already behind; the server's UTC date is only a fallback,
   * and near midnight in Turkey it is still yesterday.
   */
  today: IsoDateSchema.optional(),
  /** What the student wants of this week, in their own words. */
  request: z.string().trim().max(1000).optional(),
  /** Plan only this day of the week again; the rest of the week stays. */
  day: IsoDateSchema.optional(),
  /** "Üstüne ekle": plan on top of the week without removing anything. */
  mode: WeeklyPlanModeSchema.default('replace'),
  /**
   * Whether a model may reword the planned work. false plans without any AI,
   * for the site's "Haftayı planla": no key needed, nothing charged. A
   * request in words still needs the model to read it.
   */
  phrase: z.boolean().default(true),
  /** apply: the preview to write. */
  runId: z.uuid().optional(),
  /** Only honoured for service-role callers (the cron job). */
  userId: z.uuid().optional(),
});
export type WeeklyPlanRequest = z.input<typeof WeeklyPlanRequestSchema>;

export const WeeklyPlanTaskSchema = z.object({
  title: z.string(),
  type: TaskTypeSchema,
  step: StudyStepSchema,
  dueDate: IsoDateSchema,
  courseLabel: z.string(),
  topicTitle: z.string(),
  estimatedMinutes: z.number().int().nullable(),
  /** Why the planner chose it. */
  reason: z.string().default(''),
});
export type WeeklyPlanTask = z.infer<typeof WeeklyPlanTaskSchema>;

/** A task the plan replaces (or replaced): untouched generated work. */
export const PlanRemovedTaskSchema = z.object({
  title: z.string(),
  dueDate: IsoDateSchema,
  courseLabel: z.string(),
});
export type PlanRemovedTask = z.infer<typeof PlanRemovedTaskSchema>;

export const PlanCourseMinutesSchema = z.object({ courseLabel: z.string(), minutes: z.number().int() });
export type PlanCourseMinutes = z.infer<typeof PlanCourseMinutesSchema>;

export const WeeklyPlanResponseSchema = z.object({
  /** The run behind this plan; null when there was nothing to plan. */
  runId: z.uuid().nullable().default(null),
  /** preview: nothing written yet. applied: written. empty: nothing to do. */
  status: z.enum(['preview', 'applied', 'empty']).default('applied'),
  /** add when the plan only adds — asked for, or read from "diğer görevlere dokunma". */
  mode: WeeklyPlanModeSchema.default('replace'),
  weekStart: IsoDateSchema,
  weekEnd: IsoDateSchema,
  /** The one day planned again, when only one was. */
  day: IsoDateSchema.nullable().default(null),
  /** Rows written (or to be written), learning containers included. */
  created: z.number().int(),
  /** Rows replaced (or to be replaced). */
  replaced: z.number().int(),
  tasks: z.array(WeeklyPlanTaskSchema),
  /** The untouched generated tasks this plan takes the place of. */
  removed: z.array(PlanRemovedTaskSchema).default([]),
  /** Open cards in range the plan leaves as they are: check-ins, homework, touched work. */
  kept: z.number().int().default(0),
  /** Those cards by name: what the plan saw and planned around. */
  existing: z.array(PlanRemovedTaskSchema).default([]),
  courseMinutes: z.array(PlanCourseMinutesSchema).default([]),
  interpretation: PlanInterpretationSchema.default({ lines: [], standing: [], warnings: [] }),
  /** e.g. "no topics to schedule", "capacity full" */
  notes: z.array(z.string()),
  /** Minutes budgeted per ISO weekday (1 = Monday) for this plan. */
  capacityByWeekday: z.record(z.string(), z.number()),
  /** Weekdays whose budget came from real history rather than the default. */
  learnedWeekdays: z.array(z.number().int()),
});
export type WeeklyPlanResponse = z.infer<typeof WeeklyPlanResponseSchema>;

export const WeeklyPlanApplyResponseSchema = z.object({
  runId: z.uuid(),
  status: z.literal('applied'),
  created: z.number().int(),
  replaced: z.number().int(),
});
export type WeeklyPlanApplyResponse = z.infer<typeof WeeklyPlanApplyResponseSchema>;

/** What weekly_plan_runs.summary holds, for the history list. */
export const PlanRunSummarySchema = z.object({
  tasks: z.number().int().default(0),
  removed: z.array(PlanRemovedTaskSchema).default([]),
  kept: z.number().int().default(0),
  courseMinutes: z.array(PlanCourseMinutesSchema).default([]),
  notes: z.array(z.string()).default([]),
});
export type PlanRunSummary = z.infer<typeof PlanRunSummarySchema>;

// ---------------------------------------------------------------------------
// LLM: the student's words, read into settings. References (C1, T7, E2), not
// ids: a reference the model invents is simply not found, where an invented
// uuid would look real. generate-weekly-plan/directives.ts resolves them.
// ---------------------------------------------------------------------------
const RawDirectivesSchema = z.object({
  focusCourses: z.array(z.string()).describe('Course refs (C1…) to give MORE of the week ("ağırlık ver").'),
  frozenCourses: z.array(z.string()).describe('Course refs to leave out entirely ("koyma", "dondur").'),
  onlyCourses: z.array(z.string()).describe('Course refs when the student says ONLY these ("sadece fizik"). Else [].'),
  pinnedTopics: z.array(z.string()).describe('Topic refs (T1…) that must be done this week ("mutlaka bitir").'),
  excludedTopics: z.array(z.string()).describe('Topic refs to leave out this week.'),
  examFocus: z.array(z.string()).describe('Exam refs (E1…) to prepare for ("vizeye hazırlan").'),
  intensityPercent: z
    .number()
    .int()
    .nullable()
    .describe('Whole-week load vs. a normal week: light ≈ 60, very light ≈ 40, heavy ≈ 130, very heavy ≈ 160. null if not said.'),
  dailyMaxMinutes: z.number().int().nullable().describe('"günde en fazla 90 dakika" → 90. null if not said.'),
  dailyMaxTasks: z.number().int().nullable().describe('"günde en fazla 3 görev" → 3. null if not said.'),
  noNewTopics: z.boolean().describe('true for "yeni konu açma", "sadece yarım kalanlar".'),
  noNewTopicBeforeExam: z
    .boolean()
    .describe('true for "sınavdan önceki gün yeni konu koyma", "sınav arifesinde yeni konu olmasın". Only the day before an exam.'),
  fill: z
    .enum(['spread', 'front', 'back'])
    .describe('front: pile work at the start of the week; back: towards the end; spread: default.'),
  closedWeekdays: z.array(z.number().int()).describe('ISO weekdays (1 = Pazartesi … 7 = Pazar) with NO study.'),
  dayBudgets: z
    .array(
      z.object({
        weekday: z.number().int().describe('ISO weekday, 1 = Pazartesi … 7 = Pazar.'),
        minutes: z.number().int().nullable().describe('"perşembe 3 saatim var" → 180. null when only light/heavy.'),
        percent: z.number().int().nullable().describe('"cuma hafif olsun" → 50, "cuma yoğun çalışırım" → 150. null when minutes given.'),
      }),
    )
    .describe('One weekday\'s own amount of study.'),
  ignoreClassDays: z.boolean().describe('true for "ders günlerine bağlı kalma", "boş günlere dağıt".'),
  reviews: z
    .enum(['normal', 'prioritize', 'postpone'])
    .describe('prioritize: "tekrar ağırlıklı", "tekrarları öne al"; postpone: "tekrarları ertele/bırak".'),
  skipSteps: z
    .array(z.enum(['concept_note', 'feynman', 'quiz', 'advanced_problems']))
    .describe('Loop steps the student does not want this week ("quiz koyma" → quiz).'),
  courseShares: z
    .array(z.object({ course: z.string(), percent: z.number().int() }))
    .describe('"fizik %50, kimya %20" → [{C?, 50}, {C?, 20}].'),
  maxTopics: z.number().int().nullable().describe('"en fazla 6 konu" → 6.'),
  minTopics: z.number().int().nullable().describe('"en az 8 konu" → 8.'),
});
export const DirectiveParseSchema = z.object({
  thisWeek: RawDirectivesSchema.describe('What the student wants of THIS week.'),
  everyWeek: RawDirectivesSchema.describe(
    'ONLY what the student says should hold every week from now on ("her hafta", "artık hep", "bundan sonra"). All empty/null/false/default otherwise.',
  ),
  addOnly: z
    .boolean()
    .describe(
      'true when the student says existing tasks must stay: "diğer görevlere dokunma", "mevcutları silme", ' +
        '"üstüne ekle", "sadece ekle". false otherwise.',
    ),
  unmatched: z
    .array(z.string())
    .describe(
      'Short Turkish phrases for parts of the request that name a course, topic or exam not in the lists, or ask for ' +
        'something no field covers. The student reads them: write names, never refs (C1, T12, E2).',
    ),
});
export type DirectiveParse = z.infer<typeof DirectiveParseSchema>;

// ---------------------------------------------------------------------------
// LLM phrasing only. The schedule itself is decided by code; the model just
// writes the Turkish title and a one-line instruction for each chosen slot.
// ---------------------------------------------------------------------------
export const PlanPhrasingSchema = z.object({
  tasks: z.array(
    z.object({
      index: z.number().int().describe('Index of the slot being phrased, copied from the SLOTS list.'),
      instructions: z.string().describe('One concrete sentence in Turkish on how to attack it.'),
    }),
  ),
});
export type PlanPhrasing = z.infer<typeof PlanPhrasingSchema>;
