import { addMonths, monthStartOf } from '@domain/mas-goals';
import {
  masWorkshopReady,
  projectHandles,
  useMasGoals,
  useMasProjects,
  useMasProjectStats,
  useMasSessions,
  useMasTasks,
  type MasProject,
} from '@entities/mas';
import { addDays, localDateOf, useToday, weekStartOf } from '@shared/lib/date';
import { useMemo, useState } from 'react';
import { projectCards } from './projects';

/** Projeler: every side project at a glance — where it was left, this month's goal, the time it took. */
export function useProjectsPage() {
  const today = useToday();
  const thisMonth = monthStartOf(today);
  const projects = useMasProjects();
  const stats = useMasProjectStats();
  const goals = useMasGoals(addMonths(thisMonth, -1), thisMonth);
  const tasks = useMasTasks(addMonths(thisMonth, -1));
  // Sessions of this week, and a margin so a task finished this week finds the sessions that timed it.
  const sessions = useMasSessions(addDays(weekStartOf(today), -14));
  const [dialog, setDialog] = useState<{ open: boolean; project: MasProject | null }>({ open: false, project: null });

  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const handles = useMemo(() => projectHandles(projectList), [projectList]);
  const groups = useMemo(
    () =>
      projectCards({
        projects: projectList,
        stats: stats.data ?? [],
        goals: goals.data ?? [],
        tasks: tasks.data ?? [],
        sessions: sessions.data ?? [],
        handles,
        today,
        localDate: localDateOf,
      }),
    [goals.data, handles, projectList, sessions.data, stats.data, tasks.data, today],
  );

  return {
    today,
    isLoading: projects.isPending,
    error: projects.error ?? null,
    retry: () => void projects.refetch(),
    projects: projectList,
    groups,
    total: projectList.length,
    workshopMissing: masWorkshopReady() === false,
    dialog,
    newProject: () => setDialog({ open: true, project: null }),
    editProject: (project: MasProject) => setDialog({ open: true, project }),
    closeDialog: () => setDialog({ open: false, project: null }),
  };
}

export type ProjectsPageModel = ReturnType<typeof useProjectsPage>;
