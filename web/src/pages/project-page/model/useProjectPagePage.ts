import type { IsoDate } from '@contracts/enums.contract';
import { useFileLibrary, useLibraryPlaces, type FolderRef } from '@entities/attachment';
import {
  measuredByTask,
  useMasPage,
  useMasPages,
  useMasProjects,
  useMasSessions,
  useMasTasks,
  useUpdateMasPage,
  useUpdateMasTask,
  type MasTask,
} from '@entities/mas';
import { useWeekTasks } from '@entities/task';
import { useCapacityBudget } from '@features/capacity';
import { useLibraryActions } from '@features/file-library';
import { splitProjectTasks, useAutosave, usePageActions } from '@features/mas-project-room';
import type { MasTaskDefaults } from '@features/mas-task-form';
import { weekLoads } from '@features/mas-week-load';
import { projectPath } from '@shared/config';
import { addDays, formatDayShort, formatMinutes, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

type TaskDialog = { open: false } | { open: true; task: MasTask | null; defaults: MasTaskDefaults };

/** A page of a project — like a course's topic: its own writing, its files and its tasks. */
export function useProjectPagePage(projectId: string, pageId: string) {
  const today = useToday();
  const navigate = useNavigate();
  const weekStart = weekStartOf(today);
  const page = useMasPage(pageId);
  const projects = useMasProjects();
  const pages = useMasPages();
  const tasks = useMasTasks(addDays(today, -60));
  const sessions = useMasSessions(addDays(today, -60));
  const library = useFileLibrary();
  const places = useLibraryPlaces(today);
  const capacity = useCapacityBudget();
  const studyTasks = useWeekTasks(weekStart, addDays(weekStart, 6));
  const update = useUpdateMasPage();
  const updateTask = useUpdateMasTask();
  const pageActions = usePageActions();

  const detail = page.data ?? null;
  const project = (projects.data ?? []).find((one) => one.id === projectId) ?? null;
  const siblings = useMemo(
    () =>
      (pages.data ?? [])
        .filter((one) => one.projectId === projectId)
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
    [pages.data, projectId],
  );
  const index = siblings.findIndex((one) => one.id === pageId);
  const listed = siblings[index] ?? null;
  const taskList = useMemo(() => tasks.data ?? [], [tasks.data]);
  const split = useMemo(() => splitProjectTasks(taskList, projectId, pageId), [pageId, projectId, taskList]);
  const measured = useMemo(() => measuredByTask(sessions.data ?? []), [sessions.data]);
  const files = useMemo(() => (library.data ?? []).filter((file) => file.projectPageId === pageId), [library.data, pageId]);

  // The page's writing, saved as typed.
  const save = useCallback(
    (body: string) =>
      new Promise<void>((resolve, reject) => update.mutate({ id: pageId, changes: { body } }, { onSuccess: () => resolve(), onError: reject })),
    [pageId, update],
  );
  const body = useAutosave(detail ? detail.body : null, save);

  // Files: uploaded and linked into this page's folder of the library.
  const folder = useMemo<FolderRef>(() => ({ kind: 'projectPage', id: pageId }), [pageId]);
  const fileActions = useLibraryActions({ folder, places: places.data });

  // "Gün seç": this week's days ahead, each with its free time.
  const loads = useMemo(
    () => weekLoads({ weekStart, budgetByWeekday: capacity.budgetByWeekday, studyTasks: studyTasks.data ?? [], masTasks: taskList, exams: [] }),
    [capacity.budgetByWeekday, studyTasks.data, taskList, weekStart],
  );
  const daysAhead = useMemo(() => loads.map((day) => day.date).filter((date) => date >= today), [loads, today]);
  const dayLabel = useCallback(
    (date: IsoDate) => {
      const free = loads.find((day) => day.date === date)?.pulse.freeMinutes;
      return free === undefined || !capacity.isReady ? formatDayShort(date) : `${formatDayShort(date)} · ${free > 0 ? `${formatMinutes(free)} boş` : 'dolu'}`;
    },
    [capacity.isReady, loads],
  );

  const [taskDialog, setTaskDialog] = useState<TaskDialog>({ open: false });

  return {
    today,
    projectId,
    pageId,
    page: detail,
    listed,
    project,
    projects: projects.data ?? [],
    allPages: pages.data ?? [],
    previous: index > 0 ? (siblings[index - 1] ?? null) : null,
    next: index >= 0 ? (siblings[index + 1] ?? null) : null,
    isLoading: page.isPending || projects.isPending,
    notFound: !page.isPending && detail === null,
    error: page.error ?? null,
    retry: () => void page.refetch(),
    body,
    rename: (title: string) => (listed ? pageActions.rename(listed, title) : undefined),
    toggleDone: () => (listed ? pageActions.toggleDone(listed) : undefined),
    remove: async () => {
      if (listed && (await pageActions.deletePage(listed))) navigate(projectPath(projectId), { replace: true });
    },
    split,
    measured,
    tasksLoading: tasks.isPending,
    daysAhead,
    dayLabel,
    setStatus: (task: MasTask, status: MasTask['status']) => updateTask.mutate({ id: task.id, changes: { status } }, { onError }),
    moveTo: (task: MasTask, scheduledDate: IsoDate | null) => updateTask.mutate({ id: task.id, changes: { scheduledDate } }, { onError }),
    files,
    filesLoading: library.isPending,
    places: places.data,
    fileActions,
    taskDialog,
    openTask: (task: MasTask | null, defaults: MasTaskDefaults = {}) => setTaskDialog({ open: true, task, defaults }),
    closeTask: () => setTaskDialog({ open: false }),
  };
}

export type ProjectPageModel = ReturnType<typeof useProjectPagePage>;
