import { STUDY_STYLE } from '@domain/study-style';
import { useStudyStyle } from '@entities/profile';
import { useMemo } from 'react';
import { STEP_BY_GROUP, TASK_GROUPS, type TaskGroup, taskGroupLabel } from '../domain/task.rules';

export interface TaskGroupOption {
  value: TaskGroup;
  label: string;
  /** False for a step the student's study style does not ask for: a filter shows it only when there is such a task. */
  isUsual: boolean;
}

/** The labels a task can carry, in the student's own study style: what every picker and filter lists. */
export function useTaskGroupOptions(): readonly TaskGroupOption[] {
  const style = useStudyStyle();
  return useMemo(
    () =>
      TASK_GROUPS.map((value) => ({
        value,
        label: taskGroupLabel(value, style),
        // Reviews sit under the questions' label, whatever they ask for.
        isUsual: value === 'homework' || value === 'quiz' || STUDY_STYLE[style].loop.includes(STEP_BY_GROUP[value]),
      })),
    [style],
  );
}
