import type { TypedSupabaseClient } from '@shared/api/supabase';
import { expect, it } from 'vitest';
import { ProgressRepository } from './progress.repository';

const topic = (id: string, courseId: string, name: string, archivedAt: string | null) => ({
  id, course_id: courseId, title: id, ease_factor: 2.5, repetitions: 0, next_review_on: null, loop_preserved_steps: [], loop_style: null,
  in_study_cycle: true, course: { id: courseId, name, code: null, archived_at: archivedAt },
});
const TOPICS = [topic('entropi', 'c1', 'Termodinamik', null), topic('kinematik', 'c2', 'Fizik I', '2026-06-20T10:00:00Z')];

/** Answers the reads as the database would: `eq` and `is` filter, a dot reaches into the joined course. */
function repository() {
  const from = (table: string) => {
    let rows: Record<string, unknown>[] = table === 'topics' ? TOPICS : [];
    const at = (row: Record<string, unknown>, path: string) =>
      path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], row);
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    for (const step of ['select', 'gte', 'in', 'order', 'limit', 'range', 'not', 'or']) query[step] = () => query;
    for (const step of ['eq', 'is']) {
      query[step] = (path: string, value: unknown) => {
        rows = rows.filter((row) => at(row, path) === value);
        return query;
      };
    }
    return query;
  };
  return new ProgressRepository({ from } as unknown as TypedSupabaseClient);
}

it('arşivlenen ders Gidişat’ta sayılmaz', async () => {
  const courses = await repository().loadCourses('2026-12-28', 'standard');
  expect(courses.map((course) => course.courseLabel)).toEqual(['Termodinamik']);
});
