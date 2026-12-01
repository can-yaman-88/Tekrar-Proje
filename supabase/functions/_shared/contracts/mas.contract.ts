// MAS (Merkezi Asistan Sistemi): side projects, everyday jobs and the
// read-only Gmail radar — and the two Edge Functions behind them:
//
//   mas-gmail-radar  connect Gmail (gmail.readonly), scan the inbox, keep the
//                    mails that wait for a reply or must not be missed
//   mas-manage       the MAS page's command box: reads the MAS lists and the
//                    study load (read-only) and proposes MAS tasks; the app
//                    writes what the student accepts
//
// The model only ever sees short handles. On the MAS side: P1… projects,
// G1… MAS tasks, E1… radar alerts, M1… monthly goals, W1… weekly milestones,
// and — read-only — T1… study tasks and S1… exams. The radar's candidates are
// K1… for one scan only. "Notlardan görev çıkar" numbers a project's pages
// 1, 2… for one answer only.
import { z } from 'zod';

const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const MasProjectStatusSchema = z.enum(['active', 'paused', 'completed']);
export type MasProjectStatus = z.infer<typeof MasProjectStatusSchema>;

export const MasTaskStatusSchema = z.enum(['todo', 'done', 'skipped']);
export type MasTaskStatus = z.infer<typeof MasTaskStatusSchema>;

export const MasSourceKindSchema = z.enum(['manual', 'gmail']);
export type MasSourceKind = z.infer<typeof MasSourceKindSchema>;

export const RadarCategorySchema = z.enum(['needs_reply', 'important_unread']);
export type RadarCategory = z.infer<typeof RadarCategorySchema>;

export const RadarTriageStatusSchema = z.enum(['pending', 'converted', 'dismissed']);
export type RadarTriageStatus = z.infer<typeof RadarTriageStatusSchema>;

export const MasGoalStatusSchema = z.enum(['active', 'completed', 'archived']);
export type MasGoalStatus = z.infer<typeof MasGoalStatusSchema>;

export const MasMilestoneStatusSchema = z.enum(['pending', 'active', 'completed']);
export type MasMilestoneStatus = z.infer<typeof MasMilestoneStatusSchema>;

/** A project page: still being worked on, or done (a book read, a module shipped). */
export const MasPageStatusSchema = z.enum(['active', 'done']);
export type MasPageStatus = z.infer<typeof MasPageStatusSchema>;

/** What a quick link opens: the repo, the design, the live site, the docs, anything else. */
export const MasLinkKindSchema = z.enum(['repo', 'design', 'live', 'docs', 'other']);
export type MasLinkKind = z.infer<typeof MasLinkKindSchema>;

/** A MAS task's estimate: 15 minutes unless said otherwise, kept to 5–480 in code. */
export const MAS_DEFAULT_MINUTES = 15;
export const MAS_MIN_MINUTES = 5;
export const MAS_MAX_MINUTES = 480;
export const MAS_TITLE_MAX = 200;
export const MAS_NOTE_MAX = 2000;
export const MAS_PROJECT_TITLE_MAX = 120;
export const RADAR_SUMMARY_MAX = 300;
/** The command box: one or two sentences to the assistant, never an essay. */
export const MAS_ASSIST_TEXT_MAX = 600;

/** A monthly goal: a title, a short description, and the deep work it should take. */
export const MAS_GOAL_TITLE_MAX = 160;
export const MAS_GOAL_DESCRIPTION_MAX = 1000;
export const MAS_GOAL_DEFAULT_MINUTES = 360;
export const MAS_GOAL_MIN_MINUTES = 15;
export const MAS_GOAL_MAX_MINUTES = 12_000;
export const MAS_MILESTONE_TITLE_MAX = 200;
export const MAS_MILESTONE_NOTE_MAX = 500;
export const MAS_STRATEGY_NOTE_MAX = 1000;
export const MAS_EXAM_SUMMARY_MAX = 500;
/** "Günlere dağıt" makes two to four tasks (one when there is very little left). */
export const MAS_MILESTONE_MAX_TASKS = 4;

/** The project workshop (/projects): the anchor, the scratchpad, pages and links. */
export const MAS_ANCHOR_MAX = 500;
export const MAS_SCRATCHPAD_MAX = 50_000;
export const MAS_PAGE_TITLE_MAX = 160;
export const MAS_PAGE_BODY_MAX = 100_000;
export const MAS_PAGES_PER_PROJECT = 100;
export const MAS_LINK_LABEL_MAX = 60;
export const MAS_LINK_URL_MAX = 2000;
export const MAS_LINKS_PER_PROJECT = 20;
/** "Notlardan görev çıkar": at most this many tasks from one scratchpad, read up to this many characters. */
export const MAS_SCRATCH_MAX_TASKS = 12;
export const MAS_SCRATCH_TEXT_MAX = 20_000;
/** A MAS stopwatch session longer than this was forgotten (the database stops counting at 12 hours). */
export const MAS_SESSION_MAX_MINUTES = 720;

// ---------------------------------------------------------------------------
// Günüm: MAS as a day planner (/projects/day)
// ---------------------------------------------------------------------------

/** A task's priority: 0 none, 1 low, 2 medium, 3 high. */
export const MasPrioritySchema = z.number().int().min(0).max(3);
export type MasPriority = 0 | 1 | 2 | 3;

/** A time of day, "HH:MM" (24 hours). */
export const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** A small step of a task; a task (or a routine) holds at most 30. */
export const MAS_CHECKLIST_MAX = 30;
export const MAS_CHECKLIST_TEXT_MAX = 200;
export const MasChecklistItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().min(1).max(MAS_CHECKLIST_TEXT_MAX),
  done: z.boolean(),
});
export type MasChecklistItem = z.infer<typeof MasChecklistItemSchema>;

/** ISO weekdays a routine comes on: 1 Monday … 7 Sunday. */
export const MasWeekdaySchema = z.number().int().min(1).max(7);
export const MAS_ROUTINES_MAX = 50;
/** How many days ahead a routine's tasks are written. */
export const MAS_ROUTINE_DAYS_AHEAD = 14;
export const MAS_INTENTION_MAX = 500;
export const MAS_REFLECTION_MAX = 2000;

// ---------------------------------------------------------------------------
// mas-gmail-radar
// ---------------------------------------------------------------------------
export const GmailRadarRequestSchema = z.discriminatedUnion('action', [
  /** Is there a client to connect with, and is a token in place? */
  z.object({ action: z.literal('status') }),
  /** The consent screen's address, for a redirect back to `redirectUri` (the MAS page). */
  z.object({ action: z.literal('connect'), redirectUri: z.url() }),
  /** The consent screen came back: trade its code for a refresh token. */
  z.object({
    action: z.literal('exchange'),
    code: z.string().min(4).max(2000),
    state: z.string().min(16).max(200),
    redirectUri: z.url(),
  }),
  /** Read the last week of the primary inbox and keep what matters. */
  z.object({ action: z.literal('scan') }),
]);
export type GmailRadarRequest = z.infer<typeof GmailRadarRequestSchema>;

export const GmailStatusResponseSchema = z.object({
  /** Where the OAuth client comes from: the student's own, the deployment's, or none yet. */
  clientSource: z.enum(['own', 'deployment', 'none']),
  connected: z.boolean(),
  email: z.string().nullable(),
  lastScanAt: z.string().nullable(),
});
export type GmailStatusResponse = z.infer<typeof GmailStatusResponseSchema>;

export const GmailConnectResponseSchema = z.object({ authUrl: z.url() });
export type GmailConnectResponse = z.infer<typeof GmailConnectResponseSchema>;

export const GmailExchangeResponseSchema = z.object({ email: z.string().nullable() });
export type GmailExchangeResponse = z.infer<typeof GmailExchangeResponseSchema>;

export const GmailScanResponseSchema = z.object({
  /** Threads the query returned. */
  scanned: z.number().int().min(0),
  /** Threads still waiting on someone other than the student, new to the radar. */
  candidates: z.number().int().min(0),
  /** New alerts written. */
  added: z.number().int().min(0),
  /** Pending reply alerts the student has since answered, taken off the list. */
  answered: z.number().int().min(0),
  /** Why nothing new was kept: nothing new to read, or the model could not be asked; null when it was. */
  skipped: z.enum(['no_candidates', 'model_failed']).nullable(),
});
export type GmailScanResponse = z.infer<typeof GmailScanResponseSchema>;

// ---------------------------------------------------------------------------
// mas-manage
// ---------------------------------------------------------------------------
export const MasManageRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assist'),
    text: z.string().min(1).max(MAS_ASSIST_TEXT_MAX),
    /** The student's own calendar day. */
    today: IsoDateSchema,
  }),
  /**
   * "4 haftaya böl": the month cut into four weeks around the exams, and a
   * milestone named for each. Nothing is written; the app saves the plan.
   */
  z.object({
    action: z.literal('breakdown'),
    today: IsoDateSchema,
    /** Any day of the goal's month (the first, as stored). */
    monthDate: IsoDateSchema,
    title: z.string().min(1).max(MAS_GOAL_TITLE_MAX),
    description: z.string().max(MAS_GOAL_DESCRIPTION_MAX).nullable(),
    projectId: z.uuid().nullable(),
    targetMinutes: z.number().int().min(MAS_GOAL_MIN_MINUTES).max(MAS_GOAL_MAX_MINUTES),
  }),
  /**
   * "Günlere görev olarak dağıt": the app chose the days and the minutes from
   * the week's free capacity; this names a task for each. Nothing is written.
   */
  z.object({
    action: z.literal('milestone_tasks'),
    today: IsoDateSchema,
    milestoneId: z.uuid(),
    slots: z
      .array(z.object({ date: IsoDateSchema, minutes: z.number().int().min(MAS_MIN_MINUTES).max(MAS_MAX_MINUTES) }))
      .min(1)
      .max(MAS_MILESTONE_MAX_TASKS),
  }),
  /**
   * "Notlardan görev çıkar": the project's scratchpad as it is on screen,
   * read for tasks the pool should hold. Nothing is written; the app adds
   * the ones the student ticks.
   */
  z.object({
    action: z.literal('scratch_tasks'),
    today: IsoDateSchema,
    projectId: z.uuid(),
    text: z.string().min(1).max(MAS_SCRATCH_TEXT_MAX),
  }),
]);
export type MasManageRequest = z.infer<typeof MasManageRequestSchema>;

/** A new MAS task the assistant proposes; written only when the student accepts it. */
export const MasNewTaskProposalSchema = z.object({
  kind: z.literal('new_task'),
  title: z.string().min(1).max(MAS_TITLE_MAX),
  projectId: z.uuid().nullable(),
  projectTitle: z.string().nullable(),
  scheduledDate: IsoDateSchema.nullable(),
  estimatedMinutes: z.number().int().min(MAS_MIN_MINUTES).max(MAS_MAX_MINUTES),
  consumesCapacity: z.boolean(),
  /** The weekly milestone it serves (W… to the model); missing from an older function's answer. */
  milestoneId: z.uuid().nullable().default(null),
  milestoneTitle: z.string().nullable().default(null),
});

/** An open MAS task moved to another day; again only when the student accepts it. */
export const MasMoveProposalSchema = z.object({
  kind: z.literal('move_task'),
  taskId: z.uuid(),
  taskTitle: z.string(),
  scheduledDate: IsoDateSchema,
});

export const MasProposalSchema = z.discriminatedUnion('kind', [MasNewTaskProposalSchema, MasMoveProposalSchema]);
export type MasProposal = z.infer<typeof MasProposalSchema>;

export const MasAssistResponseSchema = z.object({
  /** One to three Turkish sentences; mentions the study load when it should shape the plan. */
  reply: z.string(),
  proposals: z.array(MasProposalSchema),
  /** The study load the reply was given, as the app can show it next to the answer. */
  academic: z.object({
    todayOpenMinutes: z.number().int().min(0),
    examsSoon: z.array(z.object({ title: z.string(), date: IsoDateSchema })),
  }),
  source: z.enum(['model', 'unavailable']),
});
export type MasAssistResponse = z.infer<typeof MasAssistResponseSchema>;

/** One of a goal's four weeks, as the planner cut and named it. */
export const MasPlannedWeekSchema = z.object({
  weekNumber: z.number().int().min(1).max(4),
  weekStart: IsoDateSchema,
  weekEnd: IsoDateSchema,
  weightPercent: z.number().int().min(0).max(100),
  allocatedMinutes: z.number().int().min(0),
  isExamWeek: z.boolean(),
  examSummary: z.string().nullable(),
  title: z.string().min(1).max(MAS_MILESTONE_TITLE_MAX),
  focusNote: z.string().max(MAS_MILESTONE_NOTE_MAX).nullable(),
});
export type MasPlannedWeek = z.infer<typeof MasPlannedWeekSchema>;

export const MasBreakdownResponseSchema = z.object({
  weeks: z.array(MasPlannedWeekSchema).length(4),
  strategyNote: z.string().max(MAS_STRATEGY_NOTE_MAX),
  /** model: the weeks were named by the model; deterministic: by the calendar alone. */
  source: z.enum(['model', 'deterministic']),
});
export type MasBreakdownResponse = z.infer<typeof MasBreakdownResponseSchema>;

export const MasMilestoneTasksResponseSchema = z.object({
  tasks: z.array(
    z.object({
      date: IsoDateSchema,
      minutes: z.number().int().min(MAS_MIN_MINUTES).max(MAS_MAX_MINUTES),
      title: z.string().min(1).max(MAS_TITLE_MAX),
    }),
  ),
  source: z.enum(['model', 'deterministic']),
});
export type MasMilestoneTasksResponse = z.infer<typeof MasMilestoneTasksResponseSchema>;

/** A task drawn from the scratchpad, for the pool: the student ticks the ones to keep. */
export const MasScratchTaskSchema = z.object({
  title: z.string().min(1).max(MAS_TITLE_MAX),
  minutes: z.number().int().min(MAS_MIN_MINUTES).max(MAS_MAX_MINUTES),
  /** The project page it belongs to, when the notes say so. */
  pageId: z.uuid().nullable(),
  note: z.string().max(MAS_NOTE_MAX).nullable(),
});
export type MasScratchTask = z.infer<typeof MasScratchTaskSchema>;

export const MasScratchTasksResponseSchema = z.object({
  tasks: z.array(MasScratchTaskSchema).max(MAS_SCRATCH_MAX_TASKS),
  /** model: read by the model · deterministic: its checkbox lines only ("- [ ] …", "TODO: …"). */
  source: z.enum(['model', 'deterministic']),
});
export type MasScratchTasksResponse = z.infer<typeof MasScratchTasksResponseSchema>;

// ---------------------------------------------------------------------------
// LLM drafts. Plain strings, enums, booleans and nullable numbers only: no
// bounds on the wire (the guard drops them anyway) — every value is clamped
// and every handle checked in code after the answer comes back.
// ---------------------------------------------------------------------------
export const RadarTriageDraftSchema = z.object({
  picks: z
    .array(
      z.object({
        handle: z.string().describe('The candidate handle exactly as given (K1, K2…).'),
        category: RadarCategorySchema.describe(
          'needs_reply: a person is waiting for the student\'s answer or action. ' +
            'important_unread: an announcement the student must not miss (deadline, registration, exam, payment, account security).',
        ),
        summary: z
          .string()
          .describe('ONE short Turkish sentence (under 140 characters): why it matters or what reply it waits for. No greeting, no handle.'),
      }),
    )
    .describe(
      'Only the candidates that need a reply or are important; leave out newsletters, promotions, notifications, ' +
        'receipts and anything that asks nothing of the student. Empty when nothing qualifies.',
    ),
});
export type RadarTriageDraft = z.infer<typeof RadarTriageDraftSchema>;

export const MasAssistDraftSchema = z.object({
  reply: z
    .string()
    .describe(
      'One to three short Turkish sentences to the student (sen). When the STUDY LOAD should shape the plan ' +
        '(an exam within two days, a full study day), say so plainly — e.g. "Yarın Fizik vizen var, bugün yan projeye ağır iş koymayalım." ' +
        'Never promise to change study tasks: you cannot.',
    ),
  newTasks: z
    .array(
      z.object({
        title: z.string().describe('Short Turkish task title.'),
        projectHandle: z.string().nullable().describe('P… of the project it belongs to; null for an everyday personal job.'),
        milestoneHandle: z
          .string()
          .nullable()
          .describe('W… of the weekly milestone it serves (use its project too); null when it serves none.'),
        inDays: z.number().nullable().describe('Day to schedule it: 0 = today, 1 = tomorrow…; null for no day.'),
        minutes: z.number().nullable().describe('Estimated minutes; null when unknown.'),
        consumesCapacity: z
          .boolean()
          .nullable()
          .describe('true for deep project work that takes study time, false for a small routine job; null to follow the project.'),
      }),
    )
    .describe('MAS tasks to propose. Empty when the student only asked a question.'),
  moves: z
    .array(
      z.object({
        taskHandle: z.string().describe('G… of an OPEN MAS task.'),
        inDays: z.number().describe('Day to move it to: 0 = today, 1 = tomorrow…'),
      }),
    )
    .describe('Open MAS tasks to move to another day. Never a T… study task.'),
});
export type MasAssistDraft = z.infer<typeof MasAssistDraftSchema>;

export const MasBreakdownDraftSchema = z.object({
  strategyNote: z
    .string()
    .describe(
      'One or two Turkish sentences (sen): how the month is split and why — name the exam weeks and say the load is lighter there. No numbers you were not given.',
    ),
  weeks: z
    .array(
      z.object({
        weekNumber: z.number().describe('1, 2, 3 or 4 — the week exactly as numbered in WEEKS.'),
        title: z
          .string()
          .describe('The week\'s milestone: a concrete, checkable result in Turkish, under 80 characters (e.g. "Ana sayfa ve iletişim formu yayında").'),
        focusNote: z.string().describe('One short Turkish sentence: what to do that week. In an exam week, only small steps.'),
      }),
    )
    .describe('Exactly one entry for each of the four weeks, in order, each building on the one before.'),
});
export type MasBreakdownDraft = z.infer<typeof MasBreakdownDraftSchema>;

export const MasMilestoneTasksDraftSchema = z.object({
  tasks: z
    .array(
      z.object({
        part: z.number().describe('The part number exactly as given in PARTS (1, 2…).'),
        title: z
          .string()
          .describe('A short Turkish task title (under 70 characters) for that part: a concrete step toward the milestone, in order.'),
      }),
    )
    .describe('One title for each part in PARTS, in order.'),
});
export type MasMilestoneTasksDraft = z.infer<typeof MasMilestoneTasksDraftSchema>;

export const MasScratchDraftSchema = z.object({
  tasks: z
    .array(
      z.object({
        title: z.string().describe('A short Turkish task title (under 70 characters): one concrete, doable step.'),
        minutes: z.number().nullable().describe('Estimated minutes (5–480); null when the notes give no clue.'),
        pageNumber: z.number().nullable().describe('The number of the PAGE it belongs to, exactly as listed; null for none.'),
        note: z.string().nullable().describe('At most one short Turkish sentence of detail from the notes (a command, a file name); null for none.'),
      }),
    )
    .describe(
      'Work the notes say still has to be done, as tasks for the project\'s pool. Leave out ideas without an action, ' +
        'what is already done, and anything matching an EXISTING TASK. Empty when the notes hold no task.',
    ),
});
export type MasScratchDraft = z.infer<typeof MasScratchDraftSchema>;
