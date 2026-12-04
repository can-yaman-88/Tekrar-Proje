import type { IsoDate } from '@contracts/enums.contract';
import { toCourseRef } from '@entities/course';
import { BaseRepository } from '@shared/api/repository';
import type { Exam, NewExam } from '../domain/exam';

const EXAM_SELECT =
  'id, kind, title, exam_date, start_time, course:courses!exams_course_fk(id, name, code, color_hex, archived_at), exam_topics(count)';

type ExamRow = {
  id: string;
  kind: Exam['kind'];
  title: string;
  exam_date: string;
  start_time: string | null;
  course: { id: string; name: string; code: string | null; color_hex: string | null; archived_at?: string | null };
  exam_topics: { count: number }[];
};

const toExam = (row: ExamRow): Exam => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  examDate: row.exam_date,
  startTime: row.start_time,
  course: toCourseRef(row.course),
  topicCount: row.exam_topics[0]?.count ?? 0,
});

export class ExamRepository extends BaseRepository {
  /** Returns the new exam's id, so its topics can be linked right after. */
  async create(exam: NewExam): Promise<string> {
    const userId = await this.requireUserId();
    const row = await this.execute(
      'exams.create',
      this.db
        .from('exams')
        .insert({
          user_id: userId,
          course_id: exam.courseId,
          kind: exam.kind,
          title: exam.title,
          exam_date: exam.examDate,
        })
        .select('id')
        .single(),
    );
    return row.id;
  }

  /** The topics an exam covers, out-of-loop ones included. */
  async listTopicIds(examId: string): Promise<string[]> {
    const rows = await this.execute(
      'exams.listTopicIds',
      this.db.from('exam_topics').select('topic_id').eq('exam_id', examId),
    );
    return rows.map((row) => row.topic_id);
  }

  /** Replaces the whole list; only topics of the exam's own course are taken. */
  async setTopics(examId: string, topicIds: readonly string[]): Promise<number> {
    const count = await this.execute(
      'exams.setTopics',
      this.db.rpc('set_exam_topics', { p_exam_id: examId, p_topic_ids: [...new Set(topicIds)] }),
    );
    return typeof count === 'number' ? count : 0;
  }

  async updateDate(examId: string, examDate: string): Promise<void> {
    await this.execute(
      'exams.updateDate',
      this.db.from('exams').update({ exam_date: examDate }).eq('id', examId).select('id').single(),
    );
  }

  async remove(examId: string): Promise<void> {
    await this.execute('exams.remove', this.db.from('exams').delete().eq('id', examId).select('id').single());
  }

  /** Every exam of one course, past ones included (the course page shows both). */
  async listForCourse(courseId: string): Promise<Exam[]> {
    const rows = await this.execute(
      'exams.listForCourse',
      this.db
        .from('exams')
        .select(EXAM_SELECT)
        .eq('course_id', courseId)
        .order('exam_date', { ascending: true }),
    );
    return rows.map(toExam);
  }

  /** Exams from today on, nearest first. */
  /** Exams from `from` to `to` (inclusive), nearest first — the MAS pages read them, never write. */
  async listBetween(from: IsoDate, to: IsoDate): Promise<Exam[]> {
    const rows = await this.execute(
      'exams.listBetween',
      this.db
        .from('exams')
        .select(EXAM_SELECT)
        .gte('exam_date', from)
        .lte('exam_date', to)
        .order('exam_date', { ascending: true })
        .limit(60),
    );
    return rows.filter((row) => !row.course.archived_at).map(toExam);
  }

  async listUpcoming(today: IsoDate, limit = 8): Promise<Exam[]> {
    const rows = await this.execute(
      'exams.listUpcoming',
      this.db
        .from('exams')
        .select(EXAM_SELECT)
        .gte('exam_date', today)
        .order('exam_date', { ascending: true })
        .limit(limit * 2),
    );
    return rows.filter((row) => !row.course.archived_at).slice(0, limit).map(toExam);
  }
}

export const examRepository = new ExamRepository();

