import type { IsoDate } from '@contracts/enums.contract';
import { MAS_ROUTINE_DAYS_AHEAD, type MasProposal } from '@contracts/mas.contract';
import { LOOKBACK_WEEKS } from '@domain/capacity';
import { addDays, useToday } from '@shared/lib/date';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { type GoalPlanInput, masRepository, type MilestoneTaskInput } from '../data/mas.repository';
import type {
  ClosedDay,
  FrozenTask,
  MasDayPlan,
  MasDayPlanChanges,
  MasRoutine,
  MasRoutineChanges,
  NewMasRoutine,
  MasGoal,
  MasGoalChanges,
  MasLinkChanges,
  MasPageChanges,
  MasProjectLink,
  MasProjectPage,
  MasProjectPageDetail,
  MasWorkSession,
  NewMasLink,
  NewMasPage,
  RunningMasSession,
  MasMilestoneChanges,
  MasProject,
  MasProjectChanges,
  MasTask,
  MasTaskChanges,
  NewMasProject,
  NewMasTask,
  RadarAlert,
} from '../domain/mas';

export const masKeys = {
  all: ['mas'] as const,
  projects: ['mas', 'projects'] as const,
  tasks: (since: IsoDate) => ['mas', 'tasks', since] as const,
  tasksAll: ['mas', 'tasks'] as const,
  radar: ['mas', 'radar'] as const,
  link: ['mas', 'gmail-link'] as const,
  gmailStatus: ['mas', 'gmail-status'] as const,
  goals: (fromMonth: IsoDate, toMonth: IsoDate) => ['mas', 'goals', fromMonth, toMonth] as const,
  goalsAll: ['mas', 'goals'] as const,
  projectStats: ['mas', 'project-stats'] as const,
  pages: ['mas', 'pages'] as const,
  page: (id: string) => ['mas', 'page', id] as const,
  links: ['mas', 'links'] as const,
  scratchpad: (projectId: string) => ['mas', 'scratchpad', projectId] as const,
  running: ['mas', 'running'] as const,
  sessions: (since: IsoDate) => ['mas', 'sessions', since] as const,
  sessionsAll: ['mas', 'sessions'] as const,
  routines: ['mas', 'routines'] as const,
  routineDays: (today: IsoDate) => ['mas', 'routine-days', today] as const,
  dayPlans: (from: IsoDate, to: IsoDate) => ['mas', 'day-plans', from, to] as const,
  dayPlansAll: ['mas', 'day-plans'] as const,
};

/** One queue for every MAS write: added, then ticked, then moved reaches the server in that order. */
const MAS_SCOPE = { id: 'mas' } as const;

/** The first day the capacity history reads, so the MAS page and the planners share one list. */
export const useMasSince = (): IsoDate => {
  const today = useToday();
  return useMemo(() => addDays(today, -LOOKBACK_WEEKS * 7), [today]);
};

export function useMasProjects() {
  return useQuery({ queryKey: masKeys.projects, queryFn: () => masRepository.listProjects(), staleTime: 30_000 });
}

/**
 * Every open MAS task, and every one scheduled or finished in the last six
 * weeks: the board, the day's pulse and the capacity history all read this.
 * A page looking further back (an old week, an old month) passes its first
 * day and gets the same list reaching back that far.
 */
export function useMasTasks(from: IsoDate | null = null) {
  const window = useMasSince();
  const since = from !== null && from < window ? from : window;
  return useQuery({ queryKey: masKeys.tasks(since), queryFn: () => masRepository.listTasks(since), staleTime: 30_000 });
}

/** Goals of the months from `fromMonth` to `toMonth` (first days), each with its four weeks. */
export function useMasGoals(fromMonth: IsoDate, toMonth: IsoDate) {
  return useQuery({
    queryKey: masKeys.goals(fromMonth, toMonth),
    queryFn: () => masRepository.listGoals(fromMonth, toMonth),
    staleTime: 30_000,
  });
}

export function useMasProjectStats() {
  return useQuery({ queryKey: masKeys.projectStats, queryFn: () => masRepository.projectStats(), staleTime: 30_000 });
}

export function useRadarAlerts() {
  return useQuery({ queryKey: masKeys.radar, queryFn: () => masRepository.listRadar(), staleTime: 30_000 });
}

export function useGmailLink() {
  return useQuery({ queryKey: masKeys.link, queryFn: () => masRepository.gmailLink(), staleTime: 30_000 });
}

export function useGmailStatus(enabled = true) {
  return useQuery({ queryKey: masKeys.gmailStatus, queryFn: () => masRepository.gmailStatus(), enabled, staleTime: 60_000, retry: false });
}

// ---------------------------------------------------------------------------
// Writes: shown at once, put back if the server says no.
// ---------------------------------------------------------------------------

function useTaskWrite<TVariables>(mutationFn: (variables: TVariables) => Promise<unknown>, apply: (list: MasTask[], variables: TVariables) => MasTask[]) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshots: [readonly unknown[], MasTask[] | undefined][] }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.tasksAll });
      const snapshots = queryClient.getQueriesData<MasTask[]>({ queryKey: masKeys.tasksAll });
      for (const [key, list] of snapshots) if (list) queryClient.setQueryData<MasTask[]>(key, apply(list, variables));
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      for (const [key, list] of context?.snapshots ?? []) queryClient.setQueryData(key, list);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.tasksAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
      ]),
  });
}

const draftTask = (task: NewMasTask): MasTask => ({
  ...task,
  pageId: task.pageId ?? null,
  startTime: task.scheduledDate ? (task.startTime ?? null) : null,
  priority: task.priority ?? 0,
  checklist: task.checklist ?? [],
  routineId: null,
  routineDate: null,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  createdAt: new Date().toISOString(),
});

export const useCreateMasTask = () =>
  useTaskWrite(
    (task: NewMasTask) => masRepository.createTask(task),
    (list, task) => (list.some((row) => row.id === task.id) ? list : [...list, draftTask(task)]),
  );

export interface UpdateMasTaskVariables {
  id: string;
  changes: MasTaskChanges;
}

export const useUpdateMasTask = () =>
  useTaskWrite(
    ({ id, changes }: UpdateMasTaskVariables) => masRepository.updateTask(id, changes),
    (list, { id, changes }) =>
      list.map((task) =>
        task.id === id
          ? {
              ...task,
              ...changes,
              ...(changes.status !== undefined ? { completedAt: changes.status === 'done' ? new Date().toISOString() : null } : {}),
              // A task with no day has no time.
              ...(changes.scheduledDate === null ? { startTime: null } : {}),
            }
          : task,
      ),
  );

export const useDeleteMasTask = () =>
  useTaskWrite(
    (id: string) => masRepository.deleteTask(id),
    (list, id) => list.filter((task) => task.id !== id),
  );

/** The assistant's proposals the student accepted: new tasks added, moves made — MAS rows only. */
export const useApplyMasProposals = () =>
  useTaskWrite(
    async (proposals: readonly (MasProposal & { newId?: string })[]) => {
      for (const proposal of proposals) {
        if (proposal.kind === 'new_task') {
          await masRepository.createTask({
            id: proposal.newId ?? crypto.randomUUID(),
            projectId: proposal.projectId,
            title: proposal.title,
            note: null,
            scheduledDate: proposal.scheduledDate,
            dueDate: null,
            estimatedMinutes: proposal.estimatedMinutes,
            consumesCapacity: proposal.consumesCapacity,
            milestoneId: proposal.milestoneId ?? null,
          });
        } else {
          await masRepository.updateTask(proposal.taskId, { scheduledDate: proposal.scheduledDate });
        }
      }
    },
    (list, proposals) => {
      let next = list;
      for (const proposal of proposals) {
        if (proposal.kind === 'new_task') {
          next = [
            ...next,
            draftTask({
              id: proposal.newId ?? `draft-${next.length}`,
              projectId: proposal.projectId,
              title: proposal.title,
              note: null,
              scheduledDate: proposal.scheduledDate,
              dueDate: null,
              estimatedMinutes: proposal.estimatedMinutes,
              consumesCapacity: proposal.consumesCapacity,
              milestoneId: proposal.milestoneId ?? null,
            }),
          ];
        } else {
          next = next.map((task) => (task.id === proposal.taskId ? { ...task, scheduledDate: proposal.scheduledDate } : task));
        }
      }
      return next;
    },
  );

/** "Geri al" after "Günlere dağıt": the tasks it made go again, in one write. */
export const useDeleteMasTasks = () =>
  useTaskWrite(
    (ids: readonly string[]) => masRepository.deleteTasks(ids),
    (list, ids) => list.filter((task) => !ids.includes(task.id)),
  );

export interface DistributeMilestoneVariables {
  milestoneId: string;
  /** The goal's project: the new tasks belong to it. */
  projectId: string | null;
  tasks: readonly MilestoneTaskInput[];
}

/** "Günlere görev olarak dağıt": the tasks show at once, deep work linked to the week. */
export const useDistributeMilestone = () => {
  const queryClient = useQueryClient();
  const write = useTaskWrite(
    ({ milestoneId, tasks }: DistributeMilestoneVariables) => masRepository.distributeMilestone(milestoneId, tasks),
    (list, { milestoneId, projectId, tasks }) => [
      ...list,
      ...tasks
        .filter((task) => !list.some((row) => row.id === task.id))
        .map((task) =>
          draftTask({
            id: task.id,
            projectId,
            title: task.title,
            note: null,
            scheduledDate: task.scheduledDate,
            dueDate: null,
            estimatedMinutes: task.estimatedMinutes,
            consumesCapacity: true,
            milestoneId,
          }),
        ),
    ],
  );
  return {
    ...write,
    mutate: (variables: DistributeMilestoneVariables, options?: Parameters<typeof write.mutate>[1]) =>
      write.mutate(variables, {
        ...options,
        // The week becomes active.
        onSettled: (...args) => {
          void queryClient.invalidateQueries({ queryKey: masKeys.goalsAll });
          options?.onSettled?.(...args);
        },
      }),
  };
};

// --- Monthly goals ------------------------------------------------------------

/** A cached goal list and the months it covers (its key: ['mas', 'goals', from, to]). */
type GoalListRange = { from: string; to: string };

function useGoalWrite<TVariables>(
  mutationFn: (variables: TVariables) => Promise<unknown>,
  apply: (list: MasGoal[], variables: TVariables, range: GoalListRange) => MasGoal[],
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshots: [readonly unknown[], MasGoal[] | undefined][] }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.goalsAll });
      const snapshots = queryClient.getQueriesData<MasGoal[]>({ queryKey: masKeys.goalsAll });
      for (const [key, list] of snapshots) {
        if (!list) continue;
        const range = { from: String(key[2] ?? ''), to: String(key[3] ?? '') };
        queryClient.setQueryData<MasGoal[]>(key, apply(list, variables, range));
      }
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      for (const [key, list] of context?.snapshots ?? []) queryClient.setQueryData(key, list);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.goalsAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
      ]),
  });
}

/** The goal as the lists show it before the server answers. */
function planned(plan: GoalPlanInput, existing: MasGoal | undefined): MasGoal {
  return {
    id: plan.id,
    projectId: plan.projectId,
    monthDate: plan.monthDate,
    title: plan.title.trim(),
    description: plan.description,
    targetTotalMinutes: plan.targetMinutes,
    status: existing?.status ?? 'active',
    strategyNote: plan.strategyNote ?? existing?.strategyNote ?? null,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    milestones: plan.weeks
      ? plan.weeks.map((week) => {
          const old = existing?.milestones.find((one) => one.weekNumber === week.weekNumber);
          return {
            id: old?.id ?? `draft-${plan.id}-${week.weekNumber}`,
            goalId: plan.id,
            weekNumber: week.weekNumber as 1 | 2 | 3 | 4,
            weekStart: week.weekStart,
            weekEnd: week.weekEnd,
            title: week.title,
            focusNote: week.focusNote,
            weightPercent: week.weightPercent,
            allocatedMinutes: week.allocatedMinutes,
            isExamWeek: week.isExamWeek,
            examSummary: week.examSummary,
            status: old?.status ?? 'pending',
          };
        })
      : (existing?.milestones ?? []),
  };
}

/** A goal and its four weeks, saved in one go: a new goal, a month planned again, a week's minutes changed. */
export const useSaveGoalPlan = () =>
  useGoalWrite(
    (plan: GoalPlanInput) => masRepository.saveGoalPlan(plan),
    (list, plan, range) => {
      const existing = list.find((goal) => goal.id === plan.id);
      if (existing) return list.map((goal) => (goal.id === plan.id ? planned(plan, existing) : goal));
      // A new goal shows only in the lists whose months hold it.
      return plan.monthDate >= range.from && plan.monthDate <= range.to ? [...list, planned(plan, undefined)] : list;
    },
  );

export interface UpdateMasGoalVariables {
  id: string;
  changes: MasGoalChanges;
}

export const useUpdateMasGoal = () =>
  useGoalWrite(
    ({ id, changes }: UpdateMasGoalVariables) => masRepository.updateGoal(id, changes),
    (list, { id, changes }) => list.map((goal) => (goal.id === id ? { ...goal, ...changes } : goal)),
  );

export const useDeleteMasGoal = () => {
  const queryClient = useQueryClient();
  const write = useGoalWrite(
    (id: string) => masRepository.deleteGoal(id),
    (list, id) => list.filter((goal) => goal.id !== id),
  );
  return {
    ...write,
    mutate: (id: string, options?: Parameters<typeof write.mutate>[1]) =>
      write.mutate(id, {
        ...options,
        // Its tasks lose their link.
        onSettled: (...args) => {
          void queryClient.invalidateQueries({ queryKey: masKeys.tasksAll });
          options?.onSettled?.(...args);
        },
      }),
  };
};

export interface UpdateMasMilestoneVariables {
  id: string;
  changes: MasMilestoneChanges;
}

export const useUpdateMasMilestone = () =>
  useGoalWrite(
    ({ id, changes }: UpdateMasMilestoneVariables) => masRepository.updateMilestone(id, changes),
    (list, { id, changes }) =>
      list.map((goal) =>
        goal.milestones.some((week) => week.id === id)
          ? { ...goal, milestones: goal.milestones.map((week) => (week.id === id ? { ...week, ...changes } : week)) }
          : goal,
      ),
  );

/** "4 haftaya böl" on the server: nothing is written until the plan is saved. */
export const useMasBreakdown = () => useMutation({ mutationFn: (input: Parameters<typeof masRepository.breakdown>[0]) => masRepository.breakdown(input) });

/** Names for the tasks a milestone is spread into. */
export const useMilestoneTaskNames = () =>
  useMutation({ mutationFn: (input: Parameters<typeof masRepository.milestoneTaskNames>[0]) => masRepository.milestoneTaskNames(input) });

function useProjectWrite<TVariables>(
  mutationFn: (variables: TVariables) => Promise<unknown>,
  apply: (list: MasProject[], variables: TVariables) => MasProject[],
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: MasProject[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.projects });
      const snapshot = queryClient.getQueryData<MasProject[]>(masKeys.projects);
      if (snapshot) queryClient.setQueryData<MasProject[]>(masKeys.projects, apply(snapshot, variables));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.projects, context.snapshot);
    },
    // A deleted project leaves its tasks unassigned: both lists are read again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: masKeys.all }),
  });
}

export const useCreateMasProject = () =>
  useProjectWrite(
    (project: NewMasProject) => masRepository.createProject(project),
    (list, project) => [
      ...list,
      {
        ...project,
        status: 'active',
        createdAt: new Date().toISOString(),
        anchorLast: null,
        anchorNext: null,
        anchorUpdatedAt: null,
        pausedUntil: null,
      },
    ],
  );

export interface UpdateMasProjectVariables {
  id: string;
  changes: MasProjectChanges;
}

export const useUpdateMasProject = () =>
  useProjectWrite(
    ({ id, changes }: UpdateMasProjectVariables) => masRepository.updateProject(id, changes),
    (list, { id, changes }) => list.map((project) => (project.id === id ? { ...project, ...changes } : project)),
  );

export const useDeleteMasProject = () =>
  useProjectWrite(
    (id: string) => masRepository.deleteProject(id),
    (list, id) => list.filter((project) => project.id !== id),
  );

export interface FreezeMasProjectVariables {
  id: string;
  until: IsoDate | null;
  next: string | null;
}

/** "Dondur": shown asleep at once; answers with the tasks taken off their days (for "Geri al"). */
export const useFreezeMasProject = () => {
  const queryClient = useQueryClient();
  return useMutation<FrozenTask[], Error, FreezeMasProjectVariables, { snapshot: MasProject[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn: ({ id, until, next }) => masRepository.freezeProject(id, until, next),
    onMutate: async ({ id, until, next }) => {
      await queryClient.cancelQueries({ queryKey: masKeys.projects });
      const snapshot = queryClient.getQueryData<MasProject[]>(masKeys.projects);
      if (snapshot) {
        queryClient.setQueryData<MasProject[]>(
          masKeys.projects,
          snapshot.map((project) =>
            project.id === id ? { ...project, status: 'paused', pausedUntil: until, anchorNext: next?.trim() || project.anchorNext } : project,
          ),
        );
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.projects, context.snapshot);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: masKeys.all }),
  });
};

/** Wakes the project; `restore` puts frozen tasks back on their days ("Geri al"). */
export const useThawMasProject = () =>
  useProjectWrite(
    ({ id, restore }: { id: string; restore: readonly FrozenTask[] | null }) => masRepository.thawProject(id, restore),
    (list, { id }) => list.map((project) => (project.id === id ? { ...project, status: 'active', pausedUntil: null } : project)),
  );

/** The scratchpad, read when the project's room opens. */
export function useMasScratchpad(projectId: string | null) {
  return useQuery({
    queryKey: masKeys.scratchpad(projectId ?? ''),
    queryFn: () => masRepository.scratchpad(projectId ?? ''),
    enabled: projectId !== null,
    staleTime: 60_000,
  });
}

/** Saves the scratchpad as typed (the page debounces); the cache follows at once. */
export const useSaveScratchpad = () => {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, { projectId: string; text: string }>({
    scope: { id: 'mas-scratchpad' },
    mutationFn: ({ projectId, text }) => masRepository.saveScratchpad(projectId, text),
    onMutate: ({ projectId, text }) => {
      queryClient.setQueryData(masKeys.scratchpad(projectId), text);
    },
  });
};

/** "Notlardan görev çıkar": the model reads the scratchpad; nothing is written. */
export const useMasScratchTasks = () =>
  useMutation({ mutationFn: (input: Parameters<typeof masRepository.scratchTasks>[0]) => masRepository.scratchTasks(input) });

/** Several tasks at once (the scratchpad's, ticked): shown at once, put back if the server says no. */
export const useCreateMasTasks = () =>
  useTaskWrite(
    (tasks: readonly NewMasTask[]) => masRepository.createTasks(tasks),
    (list, tasks) => [...list, ...tasks.filter((task) => !list.some((row) => row.id === task.id)).map(draftTask)],
  );

// --- Project pages -------------------------------------------------------------

export function useMasPages() {
  return useQuery({ queryKey: masKeys.pages, queryFn: () => masRepository.listPages(), staleTime: 30_000 });
}

export function useMasPage(id: string | null) {
  return useQuery({
    queryKey: masKeys.page(id ?? ''),
    queryFn: () => masRepository.getPage(id ?? ''),
    enabled: id !== null,
    staleTime: 30_000,
  });
}

function usePageWrite<TVariables>(
  mutationFn: (variables: TVariables) => Promise<unknown>,
  apply: (list: MasProjectPage[], variables: TVariables) => MasProjectPage[],
  touches?: (variables: TVariables) => string | null,
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: MasProjectPage[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.pages });
      const snapshot = queryClient.getQueryData<MasProjectPage[]>(masKeys.pages);
      if (snapshot) queryClient.setQueryData<MasProjectPage[]>(masKeys.pages, apply(snapshot, variables));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.pages, context.snapshot);
    },
    onSettled: (_data, _error, variables) => {
      const id = touches?.(variables);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.pages }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
        id ? queryClient.invalidateQueries({ queryKey: masKeys.page(id) }) : null,
      ]);
    },
  });
}

export const useCreateMasPage = () =>
  usePageWrite(
    (page: NewMasPage) => masRepository.createPage(page),
    (list, page) => {
      const now = new Date().toISOString();
      return list.some((row) => row.id === page.id)
        ? list
        : [...list, { ...page, title: page.title.trim(), status: 'active', createdAt: now, updatedAt: now }];
    },
  );

export interface UpdateMasPageVariables {
  id: string;
  changes: MasPageChanges;
}

/** A page's title, status or place in the list, or its writing (kept in the page's own cache at once). */
export const useUpdateMasPage = () => {
  const queryClient = useQueryClient();
  const write = usePageWrite(
    ({ id, changes }: UpdateMasPageVariables) => masRepository.updatePage(id, changes),
    (list, { id, changes }) => {
      const { body: _body, ...listed } = changes;
      return list.map((page) => (page.id === id ? { ...page, ...listed } : page));
    },
    // The writing is the page's own: its cache is set, not read again under the student's fingers.
    ({ id, changes }) => (changes.body === undefined ? id : null),
  );
  return {
    ...write,
    mutate: (variables: UpdateMasPageVariables, options?: Parameters<typeof write.mutate>[1]) => {
      queryClient.setQueryData<MasProjectPageDetail | null>(masKeys.page(variables.id), (page) =>
        page ? { ...page, ...variables.changes } : page,
      );
      write.mutate(variables, options);
    },
  };
};

export const useDeleteMasPage = () => {
  const queryClient = useQueryClient();
  const write = usePageWrite(
    (id: string) => masRepository.deletePage(id),
    (list, id) => list.filter((page) => page.id !== id),
  );
  return {
    ...write,
    mutate: (id: string, options?: Parameters<typeof write.mutate>[1]) =>
      write.mutate(id, {
        ...options,
        // Its tasks and files leave the page.
        onSettled: (...args) => {
          void queryClient.invalidateQueries({ queryKey: masKeys.tasksAll });
          options?.onSettled?.(...args);
        },
      }),
  };
};

// --- Quick links ----------------------------------------------------------------

export function useMasLinks() {
  return useQuery({ queryKey: masKeys.links, queryFn: () => masRepository.listLinks(), staleTime: 60_000 });
}

function useLinkWrite<TVariables>(
  mutationFn: (variables: TVariables) => Promise<unknown>,
  apply: (list: MasProjectLink[], variables: TVariables) => MasProjectLink[],
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: MasProjectLink[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.links });
      const snapshot = queryClient.getQueryData<MasProjectLink[]>(masKeys.links);
      if (snapshot) queryClient.setQueryData<MasProjectLink[]>(masKeys.links, apply(snapshot, variables));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.links, context.snapshot);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: masKeys.links }),
  });
}

export const useCreateMasLink = () =>
  useLinkWrite(
    (link: NewMasLink) => masRepository.createLink(link),
    (list, link) => (list.some((row) => row.id === link.id) ? list : [...list, link]),
  );

export const useUpdateMasLink = () =>
  useLinkWrite(
    ({ id, changes }: { id: string; changes: MasLinkChanges }) => masRepository.updateLink(id, changes),
    (list, { id, changes }) => list.map((link) => (link.id === id ? { ...link, ...changes } : link)),
  );

export const useDeleteMasLink = () =>
  useLinkWrite(
    (id: string) => masRepository.deleteLink(id),
    (list, id) => list.filter((link) => link.id !== id),
  );

// --- The MAS stopwatch -----------------------------------------------------------

export function useRunningMasSession() {
  return useQuery({ queryKey: masKeys.running, queryFn: () => masRepository.runningSession(), staleTime: 15_000, refetchOnWindowFocus: true });
}

/** Sessions started since a day: a project's telemetry and a task's estimate against the clock. */
export function useMasSessions(since: IsoDate) {
  return useQuery({ queryKey: masKeys.sessions(since), queryFn: () => masRepository.listSessions(since), staleTime: 30_000 });
}

const settleClock = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: masKeys.running }),
    queryClient.invalidateQueries({ queryKey: masKeys.sessionsAll }),
    queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
  ]);

export interface StartMasSessionVariables {
  id: string;
  taskId: string;
  taskTitle: string;
  taskEstimate: number;
  projectId: string | null;
  startedAt: string;
}

/** The clock starts at once on screen; the row follows. */
export const useStartMasSession = () => {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, StartMasSessionVariables, { previous: RunningMasSession | null | undefined }>({
    scope: MAS_SCOPE,
    mutationFn: ({ id, taskId, startedAt }) => masRepository.startSession(id, taskId, startedAt),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.running });
      const previous = queryClient.getQueryData<RunningMasSession | null>(masKeys.running);
      const draft: RunningMasSession = {
        id: variables.id,
        taskId: variables.taskId,
        projectId: variables.projectId,
        startedAt: variables.startedAt,
        endedAt: null,
        minutes: null,
        taskTitle: variables.taskTitle,
        taskEstimate: variables.taskEstimate,
        taskProjectId: variables.projectId,
      };
      queryClient.setQueryData<RunningMasSession | null>(masKeys.running, draft);
      return { previous };
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData(masKeys.running, context?.previous ?? null);
    },
    onSettled: () => settleClock(queryClient),
  });
};

/** Stops the clock: gone from the screen at once; the session with its minutes comes back. */
export const useStopMasSession = () => {
  const queryClient = useQueryClient();
  return useMutation<MasWorkSession, Error, { id: string; endedAt: string }, { previous: RunningMasSession | null | undefined }>({
    scope: MAS_SCOPE,
    mutationFn: ({ id, endedAt }) => masRepository.stopSession(id, endedAt),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: masKeys.running });
      const previous = queryClient.getQueryData<RunningMasSession | null>(masKeys.running);
      queryClient.setQueryData(masKeys.running, null);
      return { previous };
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData(masKeys.running, context?.previous ?? null);
    },
    onSettled: () => settleClock(queryClient),
  });
};

/** "Vazgeç (kaydetme)": the session goes without a trace. */
export const useDiscardMasSession = () => {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, string, { previous: RunningMasSession | null | undefined }>({
    scope: MAS_SCOPE,
    mutationFn: (id) => masRepository.deleteSession(id),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: masKeys.running });
      const previous = queryClient.getQueryData<RunningMasSession | null>(masKeys.running);
      queryClient.setQueryData(masKeys.running, null);
      return { previous };
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData(masKeys.running, context?.previous ?? null);
    },
    onSettled: () => settleClock(queryClient),
  });
};

// --- Radar -------------------------------------------------------------------

function useRadarWrite<TVariables>(mutationFn: (variables: TVariables) => Promise<unknown>, leaves: (variables: TVariables) => string | null) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: RadarAlert[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.radar });
      const snapshot = queryClient.getQueryData<RadarAlert[]>(masKeys.radar);
      const gone = leaves(variables);
      if (snapshot && gone) queryClient.setQueryData<RadarAlert[]>(masKeys.radar, snapshot.filter((alert) => alert.id !== gone));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.radar, context.snapshot);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: masKeys.all }),
  });
}

export interface ConvertRadarVariables {
  radarId: string;
  taskId: string;
  scheduledDate: IsoDate | null;
}

export const useConvertRadar = () =>
  useRadarWrite(
    ({ radarId, taskId, scheduledDate }: ConvertRadarVariables) => masRepository.convertRadar(radarId, taskId, scheduledDate),
    ({ radarId }) => radarId,
  );

export interface DismissRadarVariables {
  radarId: string;
  undo?: boolean;
}

export const useDismissRadar = () =>
  useRadarWrite(
    ({ radarId, undo = false }: DismissRadarVariables) => masRepository.dismissRadar(radarId, undo),
    ({ radarId, undo }) => (undo ? null : radarId),
  );

// --- Gmail connection ------------------------------------------------------

function useGmailWrite<TVariables, TResult>(mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation<TResult, Error, TVariables>({
    mutationFn,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.link }),
        queryClient.invalidateQueries({ queryKey: masKeys.gmailStatus }),
        queryClient.invalidateQueries({ queryKey: masKeys.radar }),
      ]),
  });
}

export const useSetGmailClient = () =>
  useGmailWrite(({ clientId, clientSecret }: { clientId: string; clientSecret: string }) => masRepository.setGmailClient(clientId, clientSecret));

export const useClearGmail = () => useGmailWrite((forgetClient: boolean) => masRepository.clearGmail(forgetClient));

export const useGmailExchange = () =>
  useGmailWrite(({ code, state, redirectUri }: { code: string; state: string; redirectUri: string }) =>
    masRepository.gmailExchange(code, state, redirectUri),
  );

export const useScanGmail = () => useGmailWrite(() => masRepository.scanGmail());

export const useGmailConnect = () => useMutation({ mutationFn: (redirectUri: string) => masRepository.gmailConnectUrl(redirectUri) });

export const useMasAssist = () =>
  useMutation({ mutationFn: ({ text, today }: { text: string; today: IsoDate }) => masRepository.assist(text, today) });

// --- Günüm: routines and the day ----------------------------------------------

export function useMasRoutines() {
  return useQuery({ queryKey: masKeys.routines, queryFn: () => masRepository.listRoutines(), staleTime: 30_000 });
}

/**
 * Writes the routines' tasks for the next two weeks once per page load and
 * day (and after a routine changes); the task lists are read again only when
 * something new was written.
 */
export function useEnsureMasRoutines(enabled = true) {
  const today = useToday();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: masKeys.routineDays(today),
    queryFn: async () => {
      const written = await masRepository.ensureRoutineTasks(today, MAS_ROUTINE_DAYS_AHEAD);
      if (written > 0) await queryClient.invalidateQueries({ queryKey: masKeys.tasksAll });
      return written;
    },
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

function useRoutineWrite<TVariables>(mutationFn: (variables: TVariables) => Promise<unknown>, apply: (list: MasRoutine[], variables: TVariables) => MasRoutine[]) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: MasRoutine[] | undefined }>({
    scope: MAS_SCOPE,
    mutationFn: async (variables) => {
      await mutationFn(variables);
      // The routine's days follow at once, written or taken away.
      await masRepository.ensureRoutineTasks(null, MAS_ROUTINE_DAYS_AHEAD);
    },
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: masKeys.routines });
      const snapshot = queryClient.getQueryData<MasRoutine[]>(masKeys.routines);
      if (snapshot) queryClient.setQueryData<MasRoutine[]>(masKeys.routines, apply(snapshot, variables));
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot) queryClient.setQueryData(masKeys.routines, context.snapshot);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.routines }),
        queryClient.invalidateQueries({ queryKey: masKeys.tasksAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
      ]),
  });
}

export const useCreateMasRoutine = () =>
  useRoutineWrite(
    (routine: NewMasRoutine) => masRepository.createRoutine(routine),
    (list, routine) => (list.some((row) => row.id === routine.id) ? list : [...list, { ...routine, active: routine.active ?? true, createdAt: new Date().toISOString() }]),
  );

export interface UpdateMasRoutineVariables {
  id: string;
  changes: MasRoutineChanges;
}

export const useUpdateMasRoutine = () =>
  useRoutineWrite(
    ({ id, changes }: UpdateMasRoutineVariables) => masRepository.updateRoutine(id, changes),
    (list, { id, changes }) => list.map((routine) => (routine.id === id ? { ...routine, ...changes } : routine)),
  );

export const useDeleteMasRoutine = () =>
  useRoutineWrite(
    (id: string) => masRepository.deleteRoutine(id),
    (list, id) => list.filter((routine) => routine.id !== id),
  );

export function useMasDayPlans(from: IsoDate, to: IsoDate) {
  return useQuery({ queryKey: masKeys.dayPlans(from, to), queryFn: () => masRepository.listDayPlans(from, to), staleTime: 30_000 });
}

/** A day's intention, evening note or energy, as typed: the cache follows at once. */
export const useSaveDayPlan = () => {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, { day: IsoDate; changes: MasDayPlanChanges }>({
    scope: { id: 'mas-day-plan' },
    mutationFn: ({ day, changes }) => masRepository.saveDayPlan(day, changes),
    onMutate: ({ day, changes }) => {
      for (const [key, list] of queryClient.getQueriesData<MasDayPlan[]>({ queryKey: masKeys.dayPlansAll })) {
        if (!list) continue;
        const from = String(key[2] ?? '');
        const to = String(key[3] ?? '');
        if (day < from || day > to) continue;
        const known = list.some((plan) => plan.day === day);
        queryClient.setQueryData<MasDayPlan[]>(
          key,
          known
            ? list.map((plan) => (plan.day === day ? { ...plan, ...changes } : plan))
            : [...list, { day, intention: null, reflection: null, energy: null, closedAt: null, ...changes }],
        );
      }
    },
  });
};

export interface CloseMasDayVariables {
  day: IsoDate;
  moveTo?: IsoDate | null;
  toPool?: boolean;
  reflection?: string | null;
  energy?: number | null;
}

export const useCloseMasDay = () => {
  const queryClient = useQueryClient();
  return useMutation<ClosedDay, Error, CloseMasDayVariables>({
    scope: MAS_SCOPE,
    mutationFn: ({ day, ...options }) => masRepository.closeDay(day, options),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.tasksAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.dayPlansAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
      ]),
  });
};

export const useReopenMasDay = () => {
  const queryClient = useQueryClient();
  return useMutation<number, Error, IsoDate>({
    scope: MAS_SCOPE,
    mutationFn: (day) => masRepository.reopenDay(day),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: masKeys.tasksAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.dayPlansAll }),
        queryClient.invalidateQueries({ queryKey: masKeys.projectStats }),
      ]),
  });
};

export const useRevertMasChangeSet = () => {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, string>({
    scope: MAS_SCOPE,
    mutationFn: (batchId) => masRepository.revertChangeSet(batchId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: masKeys.all }),
  });
};
