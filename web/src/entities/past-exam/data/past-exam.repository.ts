import { ApiErrorResponseSchema } from '@contracts/http.contract';
import {
  type PastExamAnalyzeResponse,
  PastExamAnalyzeResponseSchema,
  type PastExamKind,
  PastExamKindSchema,
  PastExamStatusSchema,
  type PastQuestionKind,
  PastQuestionKindSchema,
} from '@contracts/past-exam.contract';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';
import type { CourseTopicRef } from '../domain/analysis';
import type { PastPaper, PastQuestion } from '../domain/past-exam';

/** Splitting a scanned paper reads it with a vision model first: give it time. */
const ANALYZE_TIMEOUT_MS = 160_000;
const AnalyzeResultSchema = z.union([PastExamAnalyzeResponseSchema, ApiErrorResponseSchema]);

const PAPER_SELECT =
  'id, title, course_id, mime_type, storage_path, no_handwriting, created_at, course:courses!attachments_course_fk(name, code), paper:past_exam_papers!past_exam_papers_attachment_fk(label, exam_kind, exam_year, status, error, method, pages, question_count, started_at, analyzed_at)';

export interface PaperChanges {
  label?: string | null;
  examKind?: PastExamKind | null;
  examYear?: number | null;
}

export interface QuestionChanges {
  number?: string;
  body?: string;
  points?: number | null;
  kind?: PastQuestionKind;
  topicId?: string | null;
}

class PastExamRepository extends BaseRepository {
  /**
   * Every past exam file — the student's own "Sınav" files of the library and
   * any file sent for analysis — with how its analysis went. A practice exam
   * the assistant wrote and saved, or one Not otomasyonu wrote, is filed as
   * "Sınav" too, but it is not a past paper: it shows here only once the
   * student sends it for analysis.
   */
  async listPapers(): Promise<PastPaper[]> {
    const [exams, analysed] = await Promise.all([
      this.execute(
        'past_exam.listPapers',
        this.db
          .from('attachments')
          .select(PAPER_SELECT)
          .eq('kind', 'file')
          .eq('category', 'exam')
          .not('origin', 'in', '(assistant_doc,automation)')
          .order('created_at', { ascending: false })
          .limit(500),
      ),
      this.execute('past_exam.listAnalysed', this.db.from('past_exam_papers').select('attachment_id').limit(1000)),
    ]);
    // A file analysed once stays on the page even when it was filed as another kind later.
    const missing = analysed.map((row) => row.attachment_id).filter((id) => !exams.some((row) => row.id === id));
    const others = missing.length
      ? await this.execute('past_exam.listOthers', this.db.from('attachments').select(PAPER_SELECT).in('id', missing))
      : [];
    return [...exams, ...others]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((row) => {
        const paper = row.paper;
        return {
          attachmentId: row.id,
          title: row.title,
          courseId: row.course_id,
          courseLabel: row.course ? (row.course.code ?? row.course.name) : null,
          mimeType: row.mime_type,
          storagePath: row.storage_path,
          noHandwriting: row.no_handwriting,
          createdAt: row.created_at,
          analysis: paper
            ? {
                label: paper.label,
                examKind: PastExamKindSchema.safeParse(paper.exam_kind).data ?? null,
                examYear: paper.exam_year,
                status: PastExamStatusSchema.safeParse(paper.status).data ?? 'failed',
                error: paper.error,
                method: paper.method === 'text' || paper.method === 'ocr' ? paper.method : null,
                pages: paper.pages,
                questionCount: paper.question_count,
                startedAt: paper.started_at,
                analyzedAt: paper.analyzed_at,
              }
            : null,
        } satisfies PastPaper;
      });
  }

  async listQuestions(): Promise<PastQuestion[]> {
    const rows = await this.execute(
      'past_exam.listQuestions',
      this.db
        .from('past_exam_questions')
        .select('id, attachment_id, position, number, body, points, kind, topic_id, concepts, page, topic:topics!past_exam_questions_topic_fk(title)')
        .order('attachment_id', { ascending: true })
        .order('position', { ascending: true })
        .limit(5000),
    );
    return rows.map((row) => ({
      id: row.id,
      attachmentId: row.attachment_id,
      position: row.position,
      number: row.number,
      body: row.body,
      points: row.points === null ? null : Number(row.points),
      kind: PastQuestionKindSchema.safeParse(row.kind).data ?? 'other',
      topicId: row.topic_id,
      topicTitle: row.topic?.title ?? null,
      concepts: row.concepts,
      page: row.page,
    }));
  }

  /** A course's topics in syllabus order: what questions can be tied to, and what the analysis counts against. */
  async courseTopics(courseId: string): Promise<CourseTopicRef[]> {
    const rows = await this.execute(
      'past_exam.courseTopics',
      this.db
        .from('topics')
        .select('id, title, week_number, position')
        .eq('course_id', courseId)
        .order('week_number', { ascending: true, nullsFirst: false })
        .order('position', { ascending: true }),
    );
    return rows.map((row) => ({ id: row.id, title: row.title, weekNumber: row.week_number, position: row.position }));
  }

  /** The paper read and split into its questions, now. */
  async analyze(attachmentId: string): Promise<PastExamAnalyzeResponse> {
    const result = await invokeEdgeFunction('past-exam', { action: 'analyze', attachmentId }, AnalyzeResultSchema, undefined, ANALYZE_TIMEOUT_MS);
    if ('error' in result) {
      throw new AppError(
        result.error.code === 'rate_limited' ? 'rate_limited' : result.error.code === 'conflict' ? 'conflict' : 'server',
        result.error.message,
        { requestId: result.error.requestId },
      );
    }
    return result;
  }

  async updatePaper(attachmentId: string, changes: PaperChanges): Promise<void> {
    await this.execute(
      'past_exam.updatePaper',
      this.db
        .from('past_exam_papers')
        .update({
          ...(changes.label !== undefined ? { label: changes.label?.replace(/\s+/g, ' ').trim().slice(0, 120) || null } : {}),
          ...(changes.examKind !== undefined ? { exam_kind: changes.examKind } : {}),
          ...(changes.examYear !== undefined ? { exam_year: changes.examYear } : {}),
        })
        .eq('attachment_id', attachmentId)
        .select('attachment_id'),
    );
  }

  /** The analysis goes; the file stays in the library. */
  async removeAnalysis(attachmentId: string): Promise<void> {
    await this.execute('past_exam.removeAnalysis', this.db.from('past_exam_papers').delete().eq('attachment_id', attachmentId));
  }

  async updateQuestion(id: string, changes: QuestionChanges): Promise<void> {
    await this.execute(
      'past_exam.updateQuestion',
      this.db
        .from('past_exam_questions')
        .update({
          ...(changes.number !== undefined ? { number: changes.number.trim().slice(0, 12) } : {}),
          ...(changes.body !== undefined ? { body: changes.body.trim().slice(0, 8000) } : {}),
          ...(changes.points !== undefined ? { points: changes.points } : {}),
          ...(changes.kind !== undefined ? { kind: changes.kind } : {}),
          ...(changes.topicId !== undefined ? { topic_id: changes.topicId } : {}),
        })
        .eq('id', id)
        .select('id'),
    );
  }

  async addQuestion(input: {
    attachmentId: string;
    position: number;
    number: string;
    body: string;
    topicId: string | null;
    points?: number | null;
    kind?: PastQuestionKind;
  }): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'past_exam.addQuestion',
      this.db.from('past_exam_questions').insert({
        user_id: userId,
        attachment_id: input.attachmentId,
        position: Math.min(199, Math.max(0, input.position)),
        number: input.number.trim().slice(0, 12),
        body: input.body.trim().slice(0, 8000),
        topic_id: input.topicId,
        points: input.points ?? null,
        kind: input.kind ?? 'other',
      }),
    );
  }

  /** Questions named by id, as the assistant's chips name them: "2023 Vize 1 · Soru 3". */
  async questionRefs(ids: readonly string[]): Promise<{ id: string; label: string; detail: string }[]> {
    if (ids.length === 0) return [];
    const rows = await this.execute(
      'past_exam.questionRefs',
      this.db
        .from('past_exam_questions')
        .select(
          'id, number, topic:topics!past_exam_questions_topic_fk(title), paper:past_exam_papers!past_exam_questions_paper_fk(label, attachment:attachments!past_exam_papers_attachment_fk(title, course:courses!attachments_course_fk(name, code)))',
        )
        .in('id', [...ids]),
    );
    return rows.map((row) => {
      const paper = row.paper?.label?.trim() || row.paper?.attachment?.title || 'Sınav';
      const course = row.paper?.attachment?.course;
      return {
        id: row.id,
        label: `${paper} · Soru ${row.number}`,
        detail: row.topic?.title ?? (course ? (course.code ?? course.name) : 'çıkmış soru'),
      };
    });
  }

  async removeQuestion(id: string): Promise<void> {
    await this.execute('past_exam.removeQuestion', this.db.from('past_exam_questions').delete().eq('id', id));
  }
}

export const pastExamRepository = new PastExamRepository();
