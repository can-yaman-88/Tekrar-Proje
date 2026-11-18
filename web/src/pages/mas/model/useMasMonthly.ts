import type { IsoDate } from '@contracts/enums.contract';
import { monthEndOf, monthStartOf, mondayOf } from '@domain/mas-goals';
import { useExamsBetween } from '@entities/exam';
import { useMasGoals, useMasProjects, useMasProjectStats, useMasTasks, type MasMilestone } from '@entities/mas';
import { useGoalPlanner } from '@features/mas-goal-planner';
import { masWeekPath } from '@shared/config';
import { localDateOf, useToday } from '@shared/lib/date';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { goalCards, goalMonths, monthFromParam, monthOverview, progressByMilestone, shiftMonth } from './mas-plan';
import { useMasShell } from './useMasShell';

/**
 * MAS · Aylık: the month at a glance (time gone against work done, and a
 * verdict against the plan), its goals with their four weeks, and the side
 * projects with their totals.
 */
export function useMasMonthly() {
  const today = useToday();
  const shell = useMasShell();
  const [params, setParams] = useSearchParams();
  const monthDate = monthFromParam(params.get('month'), today);
  const monthEnd = monthEndOf(monthDate);

  const projects = useMasProjects();
  const stats = useMasProjectStats();
  const tasks = useMasTasks(monthDate);
  const exams = useExamsBetween(monthDate, monthEnd);
  // The month before too: a project without a goal this month is offered last month's.
  const months = goalMonths(today, shiftMonth(monthDate, -1), monthDate);
  const goals = useMasGoals(months.from, months.to);
  const planner = useGoalPlanner();
  const [showArchived, setShowArchived] = useState(false);

  const masTasks = useMemo(() => tasks.data ?? [], [tasks.data]);
  const goalList = useMemo(() => goals.data ?? [], [goals.data]);
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const projectById = useMemo(() => new Map(projectList.map((project) => [project.id, project])), [projectList]);

  const progress = useMemo(() => progressByMilestone(goalList, masTasks), [goalList, masTasks]);
  const cards = useMemo(
    () => goalCards(goalList.filter((goal) => goal.monthDate === monthDate), progress, shell.handles, projectById, today),
    [goalList, monthDate, progress, projectById, shell.handles, today],
  );
  const overview = useMemo(
    () => monthOverview({ monthDate, today, cards, tasks: masTasks, projects: projectList, exams: exams.data ?? [], localDate: localDateOf }),
    [cards, exams.data, masTasks, monthDate, projectList, today],
  );
  const withoutGoal = useMemo(() => {
    const previous = shiftMonth(monthDate, -1);
    const live = (projectId: string, month: string) =>
      goalList.find((goal) => goal.projectId === projectId && goal.monthDate === month && goal.status !== 'archived') ?? null;
    return projectList
      .filter((project) => project.status === 'active' && !live(project.id, monthDate))
      .map((project) => ({ project, handle: shell.projectHandles.get(project.id) ?? null, carry: live(project.id, previous) }));
  }, [goalList, monthDate, projectList, shell.projectHandles]);

  const goTo = useCallback(
    (month: IsoDate | null) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (month === null || month === monthStartOf(today)) next.delete('month');
          else next.set('month', month.slice(0, 7));
          return next;
        },
        { replace: true },
      ),
    [setParams, today],
  );

  /** "Haftalık planda aç ›": the Monday of the week, or of today when the week holds it. */
  const weekLink = useCallback(
    (week: Pick<MasMilestone, 'weekStart' | 'weekEnd'>) => masWeekPath(mondayOf(week.weekStart <= today && today <= week.weekEnd ? today : week.weekStart)),
    [today],
  );

  const active = cards.filter((card) => card.goal.status !== 'archived');
  const archived = cards.filter((card) => card.goal.status === 'archived');

  return {
    today,
    shell,
    monthDate,
    monthEnd,
    isThisMonth: monthDate === monthStartOf(today),
    /** Goals are planned for this month and the months ahead, not for one already over. */
    canPlan: monthEnd >= today,
    previous: () => goTo(shiftMonth(monthDate, -1)),
    next: () => goTo(shiftMonth(monthDate, 1)),
    thisMonth: () => goTo(null),
    isLoading: goals.isPending || tasks.isPending,
    error: goals.error ?? tasks.error ?? projects.error ?? null,
    retry: () => {
      void goals.refetch();
      void tasks.refetch();
      void projects.refetch();
    },
    overview,
    cards: showArchived ? [...active, ...archived] : active,
    archivedCount: archived.length,
    showArchived,
    toggleArchived: () => setShowArchived((current) => !current),
    planner,
    weekLink,
    projects: projectList,
    withoutGoal,
    projectsLoading: projects.isPending || stats.isPending,
  };
}

export type MasMonthlyModel = ReturnType<typeof useMasMonthly>;
