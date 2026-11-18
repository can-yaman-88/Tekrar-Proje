// Okul radarı: the student's Moodle and the Edge Function behind it (lms-sync).
//
//   probe    what the school's Moodle says about itself before anyone logs in:
//            its real address, its name, and how it wants its users to log in
//   login    username + password traded for the Moodle app's own key
//            (login/token.php) — the password is used once and never kept
//   connect  a key the student brought: the moodlemobile://token=… link the
//            school's single sign-on ends on, or the key itself
//   calendar Moodle's calendar export link ("Takvimi dışa aktar"), for schools
//            that refuse the app's key from outside servers: deadlines and
//            course events only — no announcements, no files
//   status   the connection, as far as it is safe to show
//   courses  the courses Moodle lists for the student, refreshed
//   sync     new and changed assignments, announcements and course events of
//            the matched courses, read once and kept with a suggestion
//   apply    the ticked suggestions, run as one "/okul" check-in
//
// The key (or the calendar link) lives in Vault and never comes back to the app. A model sees the
// updates as L1, L2…, their files as F1…, courses as D1…, topics as K1… and
// exams as S1… for one reading only, and answers in the check-in's own
// "what should change" shapes (plannedWork, examChanges, examScopes).
import { z } from 'zod';
import { CheckinChangeSchema, CheckinExtractionSchema } from './daily-checkin.contract.ts';
import { IsoDateSchema } from './enums.contract.ts';

/** The web service every Moodle app login goes through. */
export const LMS_SERVICE = 'moodle_mobile_app';
export const LMS_SITE_URL_MAX = 300;
/** Announcements older than this are not news any more; assignments count from their deadline. */
export const LMS_LOOKBACK_DAYS = 14;
/** Course events (an exam date the teacher put in the calendar) this far ahead are read. */
export const LMS_HORIZON_DAYS = 120;
/** Updates read by the model in one sync; the rest wait for the next. */
export const LMS_MAX_READ = 15;
/** A teacher's files kept per update. */
export const LMS_MAX_FILES = 3;
/** A sync that ran this recently is not repeated when the app opens. */
export const LMS_AUTO_SYNC_HOURS = 6;

export const LmsLoginTypeSchema = z.enum(['app', 'browser', 'embedded']);
export type LmsLoginType = z.infer<typeof LmsLoginTypeSchema>;

/** What the radar reads with: the Moodle app's key, or Moodle's calendar export link. */
export const LmsSourceSchema = z.enum(['app', 'calendar']);
export type LmsSource = z.infer<typeof LmsSourceSchema>;

/** Courses a calendar link has named, kept so a quiet course stays matchable. */
export const LMS_MAX_COURSES = 60;

export const LmsEventKindSchema = z.enum(['assignment', 'announcement', 'event']);
export type LmsEventKind = z.infer<typeof LmsEventKindSchema>;

export const LmsEventStatusSchema = z.enum(['pending', 'applied', 'dismissed']);
export type LmsEventStatus = z.infer<typeof LmsEventStatusSchema>;

export const LmsCourseSchema = z.object({
  id: z.number().int().positive(),
  shortname: z.string(),
  fullname: z.string(),
});
export type LmsCourse = z.infer<typeof LmsCourseSchema>;

/** A "… ile giriş yap" button of the site (Microsoft, Google…): its OAuth issuer id when Moodle gives one. */
export const LmsProviderSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string(),
});
export type LmsProvider = z.infer<typeof LmsProviderSchema>;

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------
const SiteUrlSchema = z.string().trim().min(4).max(LMS_SITE_URL_MAX);

export const LmsRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('probe'), siteUrl: SiteUrlSchema }),
  z.object({
    action: z.literal('login'),
    siteUrl: SiteUrlSchema,
    username: z.string().trim().min(1).max(200),
    password: z.string().min(1).max(500),
  }),
  z.object({
    action: z.literal('connect'),
    siteUrl: SiteUrlSchema,
    /** The moodlemobile://token=… link, its base64 part, or a 32-character key. */
    token: z.string().trim().min(16).max(4000),
  }),
  z.object({
    action: z.literal('calendar'),
    /** The address Moodle's "Takvim URL'sini al" gives (calendar/export_execute.php?userid=…&authtoken=…). */
    url: z.string().trim().min(20).max(2048),
  }),
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('courses') }),
  z.object({ action: z.literal('sync'), today: IsoDateSchema }),
  z.object({ action: z.literal('apply'), today: IsoDateSchema, eventIds: z.array(z.uuid()).min(1).max(20) }),
]);
export type LmsRequest = z.infer<typeof LmsRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------
export const LmsProbeResponseSchema = z.object({
  /** The site's own address (wwwroot): what every later call uses. */
  siteUrl: z.string(),
  siteName: z.string().nullable(),
  loginType: LmsLoginTypeSchema,
  /** The SSO launch page (admin/tool/mobile/launch.php), before the passport is added. */
  launchUrl: z.string(),
  providers: z.array(LmsProviderSchema),
  /** false: the site has the mobile app turned off — no key can be had. null: it did not say. */
  mobileService: z.boolean().nullable(),
  /** The site is under maintenance (its message), or null. */
  maintenance: z.string().nullable(),
});
export type LmsProbeResponse = z.infer<typeof LmsProbeResponseSchema>;

export const LmsStatusResponseSchema = z.object({
  connected: z.boolean(),
  /** Null before the first connection (or from a server older than the calendar link). */
  source: LmsSourceSchema.nullable().default(null),
  siteUrl: z.string().nullable(),
  siteName: z.string().nullable(),
  fullname: z.string().nullable(),
  loginType: LmsLoginTypeSchema.nullable(),
  connectedAt: z.string().nullable(),
  lastSyncAt: z.string().nullable(),
  lastSyncError: z.string().nullable(),
  courses: z.array(LmsCourseSchema),
});
export type LmsStatusResponse = z.infer<typeof LmsStatusResponseSchema>;

export const LmsSyncResponseSchema = z.object({
  /** Items Moodle listed for the matched courses (inside the window). */
  scanned: z.number().int(),
  added: z.number().int(),
  /** Seen before, changed in Moodle since: back in the inbox. */
  updated: z.number().int(),
  /** Teacher's files kept in the library this time. */
  files: z.number().int(),
  /** Left for the next sync (more than LMS_MAX_READ were new). */
  deferred: z.number().int(),
  /** The model could not be asked: suggestions were made without it. */
  modelFailed: z.boolean(),
  /** Matched courses: 0 means there was nothing to read. */
  matchedCourses: z.number().int(),
  notes: z.array(z.string()),
});
export type LmsSyncResponse = z.infer<typeof LmsSyncResponseSchema>;

export const LmsApplyResponseSchema = z.object({
  /** The "/okul" check-in, undone in Geçmiş → Değerlendirmeler. Null when nothing could be applied. */
  dailyLogId: z.uuid().nullable(),
  summary: z.string(),
  changes: z.array(CheckinChangeSchema),
  applied: z.number().int(),
  /** School files given to the tasks they belong to. */
  filed: z.number().int(),
  createdTaskIds: z.array(z.uuid()),
});
export type LmsApplyResponse = z.infer<typeof LmsApplyResponseSchema>;

// ---------------------------------------------------------------------------
// What an update suggests (lms_events.proposal): real ids, the check-in's shapes
// ---------------------------------------------------------------------------
export const LmsChangesSchema = z.object({
  plannedWork: CheckinExtractionSchema.shape.plannedWork,
  examChanges: CheckinExtractionSchema.shape.examChanges,
  examScopes: CheckinExtractionSchema.shape.examScopes,
  taskNotes: CheckinExtractionSchema.shape.taskNotes,
});
export type LmsChanges = z.infer<typeof LmsChangesSchema>;

export const EMPTY_LMS_CHANGES: LmsChanges = { plannedWork: [], examChanges: [], examScopes: [], taskNotes: [] };

export const LMS_SUMMARY_MAX = 300;
export const LMS_LINE_MAX = 300;

export const LmsProposalSchema = z.object({
  /** One sentence: what the update says. */
  summary: z.string().max(LMS_SUMMARY_MAX),
  /** "👉 Öneri" lines, one per change; empty = for information only. */
  lines: z.array(z.string().max(LMS_LINE_MAX)).max(6),
  changes: LmsChangesSchema,
});
export type LmsProposal = z.infer<typeof LmsProposalSchema>;

/** A file of an update, as Moodle listed it; `attachmentId` once kept in the library. */
export const LmsFileSchema = z.object({
  name: z.string(),
  mime: z.string().nullable(),
  size: z.number().int().nullable(),
  /** Opens in a browser signed in to Moodle (never carries the key). */
  url: z.string().nullable(),
  attachmentId: z.uuid().nullable(),
});
export type LmsFile = z.infer<typeof LmsFileSchema>;

// ---------------------------------------------------------------------------
// The model's reading of the new updates
// ---------------------------------------------------------------------------
const ReadPlannedWorkSchema = z.object({
  topicId: z
    .string()
    .nullable()
    .describe('Handle from TOPICS (K…) of the same course the work is about; null when no topic clearly fits.'),
  title: z.string().describe('Short Turkish, action-first title, e.g. "Ödev 3: Gauss yasası soruları".'),
  type: z
    .enum(['problem_set', 'concept_review', 'derivation', 'spaced_review', 'mock_exam'])
    .describe('problem_set for homework and question sets; concept_review for a reading or a report.'),
  problemCount: z.number().int().nullable().describe('Number of questions if the update or its file states or lists them, else null.'),
  isHomework: z.boolean().describe('true for work the teacher gave (ödev, proje, rapor, teslim). Always true for an ASSIGNMENT.'),
  dueInDays: z.number().int().nullable().describe('Deadline counted from TODAY (0 = today). null when dueDate is used or none is given.'),
  dueDate: z.string().nullable().describe('YYYY-MM-DD deadline. For an ASSIGNMENT copy its DUE line. null when none.'),
  instructions: z.string().nullable().describe('One Turkish sentence on how to attack it, else null.'),
  subtasks: z.array(z.string()).describe('Parts the update spells out ("1-8 sorular, grafik, rapor"); never invent parts.'),
  fileIds: z.array(z.string()).describe('Handles (F…) of this update\'s own files that hold the work.'),
});

const ReadExamChangeSchema = z.object({
  action: z.enum(['insert', 'update', 'delete']).describe('insert = an exam not in EXAMS; update = its date/title changed; delete = called off.'),
  examId: z.string().nullable().describe('Handle from EXAMS (S…) for update and delete; null for insert.'),
  courseId: z.string().nullable().describe('Handle from COURSES (D…) for insert; null otherwise.'),
  kind: z.enum(['midterm', 'final', 'quiz', 'other']).nullable().describe('vize = midterm, final, quiz; null to keep it.'),
  title: z.string().nullable().describe('Short Turkish title, e.g. "Fizik II Vize 2"; null to keep the existing one.'),
  dateInDays: z.number().int().nullable().describe('Exam day counted from TODAY; null when exactDate is used.'),
  exactDate: z.string().nullable().describe('YYYY-MM-DD when the update names a calendar date. An insert needs this or dateInDays.'),
});

const ReadExamScopeSchema = z.object({
  examId: z.string().describe('Handle from EXAMS (S…).'),
  fromWeek: z.number().int().nullable().describe('First teaching week it covers ("ilk 6 hafta" = 1); else null.'),
  untilWeek: z.number().int().nullable().describe('Last teaching week it covers ("ilk 6 hafta" = 6); else null.'),
  topicIds: z.array(z.string()).describe('Topics named one by one (K… handles); else empty.'),
  replace: z.boolean().describe('true when this is the whole list; false when adding to it.'),
});

export const LmsReadingSchema = z.object({
  items: z
    .array(
      z.object({
        item: z.string().describe('Handle from UPDATES (L1, L2…). One entry per update, none skipped.'),
        summary: z
          .string()
          .describe('One plain Turkish sentence (≤ 140 characters) saying what the update says, e.g. "2. vize 18 Kasım\'a ertelendi; ilk 6 haftayı kapsıyor."'),
        plannedWork: z.array(ReadPlannedWorkSchema).describe('Homework or other work given to the student. Empty when there is none.'),
        examChanges: z.array(ReadExamChangeSchema).describe('An exam announced, moved, renamed or called off. Empty otherwise.'),
        examScopes: z.array(ReadExamScopeSchema).describe('Which weeks or topics an exam in EXAMS covers. Empty otherwise.'),
      }),
    )
    .describe('Every update in UPDATES, in order.'),
});
export type LmsReading = z.infer<typeof LmsReadingSchema>;
