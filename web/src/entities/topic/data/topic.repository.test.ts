import type { TypedSupabaseClient } from '@shared/api/supabase';
import { describe, expect, it } from 'vitest';
import { TopicRepository } from './topic.repository';

const TOPIC = {
  id: 't1',
  course_id: 'c1',
  title: 'Entropi',
  week_number: 3,
  position: 1,
  ease_factor: 2.5,
  interval_days: 6,
  repetitions: 1,
  next_review_on: null,
  last_reviewed_at: null,
  has_advanced_material: false,
  in_study_cycle: true,
  loop_style: null,
  course: { name: 'Termodinamik', code: 'ME201' },
};
type TaskRow = { type: string; status: string; source?: string; parent_task_id?: string | null; is_extra?: boolean };

/** The two rows this read makes, as the database would answer them. */
function repository(preserved: string[], tasks: TaskRow[]) {
  const from = (table: string) => {
    const data =
      table === 'topics'
        ? { ...TOPIC, loop_preserved_steps: preserved }
        : tasks.map((task) => ({ topic_id: 't1', completed_count: 0, source: 'manual', parent_task_id: null, is_extra: false, ...task }));
    const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) };
    for (const step of ['select', 'eq', 'single']) query[step] = () => query;
    return query;
  };
  return new TopicRepository({ from } as unknown as TypedSupabaseClient);
}
const stepsOf = async (preserved: string[], tasks: TaskRow[]) => [...(await repository(preserved, tasks).getDetail('t1')).completedSteps].sort();

describe('konunun biten adımları', () => {
  it('silinen görevden kalan adım da sayılır', async () => {
    expect(await stepsOf(['feynman'], [{ type: 'quiz', status: 'completed' }])).toEqual(['feynman', 'quiz']);
  });

  it('konunun bütün görevlerine bakılır, son kırk göreve değil', async () => {
    const reviews = Array.from({ length: 45 }, () => ({ type: 'spaced_review', status: 'completed' }));
    expect(await stepsOf([], [...reviews, { type: 'quiz', status: 'completed' }, { type: 'feynman', status: 'completed' }])).toEqual(['feynman', 'quiz']);
  });

  it('açık görev, ek çalışma ve ödev adım sayılmaz', async () => {
    expect(
      await stepsOf([], [
        { type: 'quiz', status: 'pending' },
        { type: 'feynman', status: 'completed', is_extra: true },
        { type: 'concept_note', status: 'completed', source: 'homework' },
      ]),
    ).toEqual([]);
  });
});
