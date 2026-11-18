import type { Note } from '@entities/note';
import { isHomework, type Task, taskGroupOf } from '@entities/task';

export type StudyKind = 'concept' | 'feynman';

/** Which notes a task is written into: a Concepts task the topic's concept note, a Feynman task its Feynman sheet, a learning card both. */
export function studyKindsOf(task: Pick<Task, 'type' | 'source'>): StudyKind[] {
  if (isHomework(task)) return [];
  const group = taskGroupOf(task);
  if (task.type === 'learning') return ['concept', 'feynman'];
  if (group === 'concepts') return ['concept'];
  if (group === 'feynman') return ['feynman'];
  return [];
}

/** The note this task writes into: one kept on the task, else the topic's newest of that kind. */
export function studyNoteOf(notes: readonly Note[], task: Pick<Task, 'id'> & { topic: { id: string } }, kind: StudyKind): Note | null {
  const live = notes.filter((note) => !note.archivedAt && note.kind === kind);
  return (
    live.find((note) => note.taskId === task.id) ??
    live.filter((note) => note.topicId === task.topic.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
    null
  );
}
