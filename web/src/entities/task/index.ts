export { taskRepository, type FinishedTaskRecord, type NewTask, type StatusChangeOptions } from './data/task.repository';
export {
  cardGroupsOf,
  EDITABLE_TASK_STATUSES,
  guessTaskGroup,
  isDeadlineWork,
  isHomework,
  isMixedSet,
  isOpen,
  isOverdue,
  isReviewTask,
  newTaskKind,
  nextStatusOnToggle,
  priorityScore,
  progressRatio,
  relabelTask,
  TASK_GROUPS,
  TASK_STATUS_LABEL,
  TASK_TYPE_BY_GROUP,
  taskGroupLabel,
  taskGroupOf,
  taskLabelOf,
  withStatus,
  workMinutes,
  type EditableTaskType,
  type TaskGroup,
} from './domain/task.rules';
export type { Task, TaskGroupModel, TaskPatch, TaskSource, TaskStatus, TaskType } from './domain/task.types';
export { taskKeys, taskMutationKeys } from './model/task.keys';
export {
  useBacklog,
  useCompletedSince,
  useCreateTasks,
  useFinishedCounts,
  useFinishedTaskPages,
  useMissionTasks,
  useTask,
  useTaskSteps,
  useTopicTasks,
  useWeekTasks,
  useWeekWork,
} from './model/task.queries';

export { useTaskGroupOptions } from './model/useTaskGroupOptions';
export { toTaskCardModel, type DailyShare, type SubtaskRow, type TaskCardModel } from './model/task.view-model';
export { TaskCard, type TaskCardProps } from './ui/TaskCard';
export { TaskCardSkeleton } from './ui/TaskCardSkeleton';
