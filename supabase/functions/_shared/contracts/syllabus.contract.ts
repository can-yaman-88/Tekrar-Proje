import { z } from 'zod';
import { ExamKindSchema, IsoDateSchema } from './enums.contract.ts';

// ---------------------------------------------------------------------------
// Client ⇄ Edge Function
// ---------------------------------------------------------------------------
export const SyllabusIngestRequestSchema = z.object({
  uploadId: z.uuid(),
  /**
   * The student goes over the exams and hand-ins that were found before any of
   * them is written (the site). false writes the exams at once, as the phone
   * app expects.
   */
  review: z.boolean().default(false),
  /** The course it is for, when the student picked one: its topics go there, whatever name the document gives it. */
  courseId: z.uuid().optional(),
});
export type SyllabusIngestRequest = z.infer<typeof SyllabusIngestRequestSchema>;

/** Hand-ins a syllabus names. Labs and quizzes are not among them. */
export const DeadlineKindSchema = z.enum(['homework', 'project', 'presentation', 'other']);
export type DeadlineKind = z.infer<typeof DeadlineKindSchema>;

/** An exam read off a syllabus, waiting for the student's yes. */
export const FoundExamSchema = z.object({
  kind: ExamKindSchema,
  title: z.string(),
  /** null: the document gives no date that could be read. */
  date: IsoDateSchema.nullable(),
  /** The day was worked out from a week number, not written in the document. */
  estimated: z.boolean().default(false),
  weightPercent: z.number().nullable().default(null),
  topicWeeks: z.array(z.number().int()).default([]),
});
export type FoundExam = z.infer<typeof FoundExamSchema>;

export const FoundDeadlineSchema = z.object({
  kind: DeadlineKindSchema,
  title: z.string(),
  date: IsoDateSchema.nullable(),
  estimated: z.boolean().default(false),
  weightPercent: z.number().nullable().default(null),
});
export type FoundDeadline = z.infer<typeof FoundDeadlineSchema>;

/** What syllabus_uploads.findings holds until the student settles it. */
export const SyllabusFindingsSchema = z.object({
  exams: z.array(FoundExamSchema).default([]),
  deadlines: z.array(FoundDeadlineSchema).default([]),
});
export type SyllabusFindings = z.infer<typeof SyllabusFindingsSchema>;

export const SyllabusIngestResponseSchema = z.object({
  uploadId: z.uuid(),
  courseId: z.uuid(),
  courseName: z.string(),
  topicsAdded: z.number().int(),
  /**
   * Titles of the topics just added that start outside the study loop
   * (course introduction, exam week…). Defaults to empty so an app newer than
   * its backend still reads the answer.
   */
  outOfCycleTopics: z.array(z.string()).default([]),
  examsAdded: z.number().int(),
  /** Exams and hand-ins that wait for the student's yes; null when there is nothing to go over. */
  findings: SyllabusFindingsSchema.nullable().default(null),
  /** Things the parser dropped or could not read — shown to the user. */
  warnings: z.array(z.string()),
});
export type SyllabusIngestResponse = z.infer<typeof SyllabusIngestResponseSchema>;

// ---------------------------------------------------------------------------
// LLM structured output (no constraint keywords — see llm/json-schema.ts)
// ---------------------------------------------------------------------------
export const SyllabusExtractionSchema = z.object({
  course: z.object({
    name: z.string().describe('Course name as written in the syllabus, e.g. "Thermodynamics".'),
    code: z.string().nullable().describe('Course code such as "ME 204", else null.'),
    termStartDate: z
      .string()
      .nullable()
      .describe(
        'YYYY-MM-DD of the FIRST teaching week, when the schedule dates its weeks ' +
          '("Week 1 (Sep 28)"). null when the document gives no dates at all.',
      ),
  }),
  topics: z
    .array(
      z.object({
        title: z.string().describe('One week-by-week topic, e.g. "Carnot cycle and entropy".'),
        weekNumber: z.number().int().nullable().describe('Week number in the schedule, else null.'),
        isStudyContent: z
          .boolean()
          .describe(
            'false only for rows with no subject matter to study: course introduction or syllabus overview, ' +
              'exam weeks, holidays, project presentations, general review sessions. true otherwise, ' +
              'and true when unsure.',
          ),
      }),
    )
    .describe('Week-by-week schedule, in document order.'),
  exams: z.array(
    z.object({
      kind: ExamKindSchema,
      title: z.string().describe('e.g. "Midterm 1".'),
      date: z
        .string()
        .nullable()
        .describe('Exam date as YYYY-MM-DD. Use the academic year implied by the document. null if absent.'),
      weekNumber: z
        .number()
        .int()
        .nullable()
        .describe(
          'Week number when the syllabus places the exam by week instead of a date ' +
            '("Midterm: 8. hafta"). null when a real date is given.',
        ),
      weightPercent: z.number().nullable().describe('Share of the final grade, 0–100, else null.'),
      coversWeeks: z.array(z.number().int()).describe('Week numbers the exam covers, empty if not stated.'),
    }),
  ),
  deadlines: z
    .array(
      z.object({
        kind: DeadlineKindSchema.describe('homework: assignments and problem sets; project: projects and reports; presentation; other.'),
        title: z.string().describe('As the document names it, e.g. "Homework 3" or "Project proposal".'),
        date: z.string().nullable().describe('Due date as YYYY-MM-DD, in the academic year the document implies. null if absent.'),
        weekNumber: z.number().int().nullable().describe('Week number when it is due "in week 6" with no date, else null.'),
        weightPercent: z.number().nullable().describe('Share of the final grade of this ONE item, 0–100, else null.'),
      }),
    )
    .describe('Work handed in by a deadline. One entry per hand-in; empty when the document names none.'),
});
export type SyllabusExtraction = z.infer<typeof SyllabusExtractionSchema>;
