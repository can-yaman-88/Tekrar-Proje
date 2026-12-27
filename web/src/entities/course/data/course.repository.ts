import { BaseRepository } from '@shared/api/repository';
import type { CourseRef } from '../domain/course';
import { toCourseRef } from './course.mapper';

/** When a course's week 1 began; null when neither the syllabus nor the student said. */
export interface CourseTerm {
  id: string;
  termStartDate: string | null;
}

/** What the student types when a course is added or changed by hand. */
export interface CourseDraft {
  name: string;
  code: string | null;
  colorHex: string | null;
}

/** One course with what its own page needs. */
export interface CourseDetail extends CourseRef {
  /** "Konusuz planla": without topics it still gets one general sitting a week. */
  generalStudy: boolean;
}

export interface CourseWithStats extends CourseRef {
  topicCount: number;
  nextExam: { title: string; examDate: string } | null;
}

export class CourseRepository extends BaseRepository {
  /** "Ders ekle": a course without a syllabus. Its week 1 is borrowed from the semester until it gets one. */
  async create(draft: CourseDraft, termStartDate: string | null = null): Promise<string> {
    const userId = await this.requireUserId();
    const row = await this.execute(
      'courses.create',
      this.db
        .from('courses')
        .insert({ user_id: userId, name: draft.name, code: draft.code, color_hex: draft.colorHex, term_start_date: termStartDate })
        .select('id')
        .single(),
    );
    return row.id;
  }

  async update(courseId: string, draft: CourseDraft): Promise<void> {
    await this.execute(
      'courses.update',
      this.db.from('courses').update({ name: draft.name, code: draft.code, color_hex: draft.colorHex }).eq('id', courseId).select('id').single(),
    );
  }

  /** Deleting a course takes its topics, exams, tasks and timetable rows with it. */
  async remove(courseId: string): Promise<void> {
    await this.execute(
      'courses.remove',
      this.db.from('courses').delete().eq('id', courseId).select('id').single(),
    );
  }

  async getById(courseId: string): Promise<CourseDetail> {
    const row = await this.execute(
      'courses.getById',
      this.db.from('courses').select('id, name, code, color_hex, archived_at, general_study').eq('id', courseId).single(),
    );
    return { ...toCourseRef(row), generalStudy: row.general_study };
  }

  async setGeneralStudy(courseId: string, on: boolean): Promise<void> {
    await this.execute('courses.setGeneralStudy', this.db.rpc('set_course_general_study', { p_course_id: courseId, p_on: on }));
  }

  /** Archives or restores a course through undo_batches so the change stays reversible in Geçmiş. */
  async setArchived(courseId: string, archived: boolean, courseName?: string): Promise<void> {
    await this.execute(
      'courses.setArchived',
      this.db.rpc('apply_topic_course_batch', {
        p_kind: 'manage_courses',
        p_label: courseName ? `"${courseName}" ${archived ? 'arşivlendi' : 'arşivden çıkarıldı'}` : archived ? 'Ders arşivlendi' : 'Ders geri getirildi',
        p_actor: 'student',
        p_ops: archived ? { archive: [courseId] } : { restore: [courseId] },
      }),
    );
  }

  /** Every course's term start — a course without one borrows the semester's. */
  async listTerms(): Promise<CourseTerm[]> {
    const rows = await this.execute('courses.listTerms', this.db.from('courses').select('id, term_start_date'));
    return rows.map((row) => ({ id: row.id, termStartDate: row.term_start_date }));
  }

  /** Sets week 1 for the given courses (one semester usually starts on one day for all). */
  async setTermStart(courseIds: readonly string[], termStartDate: string): Promise<void> {
    if (courseIds.length === 0) return;
    await this.execute(
      'courses.setTermStart',
      this.db.from('courses').update({ term_start_date: termStartDate }).in('id', [...courseIds]).select('id'),
    );
  }

  /** Courses plus the counts the Courses screen shows. */
  async listWithStats(today: string): Promise<CourseWithStats[]> {
    const [courses, topics, exams] = await Promise.all([
      this.execute(
        'courses.list',
        this.db.from('courses').select('id, name, code, color_hex, archived_at').order('name', { ascending: true }),
      ),
      // Only what is studied counts: "Dersin tanıtımı" and hidden "Genel" are not syllabus topics.
      this.execute('courses.topicIds', this.db.from('topics').select('id, course_id').eq('in_study_cycle', true).eq('is_general', false)),
      this.execute(
        'courses.nextExams',
        this.db
          .from('exams')
          .select('course_id, title, exam_date')
          .gte('exam_date', today)
          .order('exam_date', { ascending: true }),
      ),
    ]);

    const topicCounts = new Map<string, number>();
    for (const topic of topics) topicCounts.set(topic.course_id, (topicCounts.get(topic.course_id) ?? 0) + 1);

    const nextExams = new Map<string, { title: string; examDate: string }>();
    for (const exam of exams) {
      if (!nextExams.has(exam.course_id)) nextExams.set(exam.course_id, { title: exam.title, examDate: exam.exam_date });
    }

    return courses.map((row) => ({
      ...toCourseRef(row),
      topicCount: topicCounts.get(row.id) ?? 0,
      nextExam: nextExams.get(row.id) ?? null,
    }));
  }
}

export const courseRepository = new CourseRepository();
