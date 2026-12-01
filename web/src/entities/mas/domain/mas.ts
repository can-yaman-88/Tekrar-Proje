import type { IsoDate } from '@contracts/enums.contract';
import type {
  MasChecklistItem,
  MasPriority,
  MasGoalStatus,
  MasLinkKind,
  MasMilestoneStatus,
  MasPageStatus,
  MasProjectStatus,
  MasSourceKind,
  MasTaskStatus,
  RadarCategory,
  RadarTriageStatus,
} from '@contracts/mas.contract';
import { addDays, diffInDays } from '@shared/lib/date';

export interface MasProject {
  id: string;
  title: string;
  status: MasProjectStatus;
  color: string | null;
  createdAt: string;
  /** Bağlam çapası: where the student left off. */
  anchorLast: string | null;
  /** Bağlam çapası: the first fifteen minutes of the next sitting. */
  anchorNext: string | null;
  anchorUpdatedAt: string | null;
  /** Dondurulmuş: the day the student means to come back (only while paused). */
  pausedUntil: IsoDate | null;
}

/** A part of a project, as a course has topics: a book, a module, a programme. */
export interface MasProjectPage {
  id: string;
  projectId: string;
  title: string;
  status: MasPageStatus;
  position: number;
  createdAt: string;
  updatedAt: string;
}

/** A page with its own writing (markdown), as its own screen reads it. */
export interface MasProjectPageDetail extends MasProjectPage {
  body: string;
}

/** Hızlı fırlatma rafı: a link the project is worked with. */
export interface MasProjectLink {
  id: string;
  projectId: string;
  label: string;
  url: string;
  kind: MasLinkKind;
  position: number;
}

/** Time the MAS stopwatch measured on a task (and so on its project). */
export interface MasWorkSession {
  id: string;
  /** Empty once the task was deleted. */
  taskId: string | null;
  projectId: string | null;
  startedAt: string;
  endedAt: string | null;
  minutes: number | null;
}

/** The session running now, with the task it runs for. */
export interface RunningMasSession extends MasWorkSession {
  taskTitle: string | null;
  taskEstimate: number | null;
  /** The task's project now (the session's own may be older). */
  taskProjectId: string | null;
}

export interface MasTask {
  id: string;
  /** Empty: an everyday personal job. */
  projectId: string | null;
  title: string;
  note: string | null;
  scheduledDate: IsoDate | null;
  dueDate: IsoDate | null;
  estimatedMinutes: number;
  /** Deep work that comes off the day's study budget (and counts as productive time). */
  consumesCapacity: boolean;
  status: MasTaskStatus;
  completedAt: string | null;
  sourceKind: MasSourceKind;
  sourceRadarId: string | null;
  /** The weekly milestone it serves; done, its minutes count toward the week and the month. */
  milestoneId: string | null;
  /** The project page it belongs to. */
  pageId: string | null;
  /** Günüm: the time of day it is planned for ("HH:MM"), only with a day. */
  startTime: string | null;
  priority: MasPriority;
  /** Small steps of the task. */
  checklist: MasChecklistItem[];
  /** The routine that wrote it, and the routine's day it is for. */
  routineId: string | null;
  routineDate: IsoDate | null;
  createdAt: string;
}

/** Günüm: recurring work, written as one MAS task on each day it comes on (R… to an outside AI). */
export interface MasRoutine {
  id: string;
  projectId: string | null;
  title: string;
  note: string | null;
  /** ISO weekdays, 1 Monday … 7 Sunday. */
  weekdays: number[];
  startTime: string | null;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  priority: MasPriority;
  checklist: MasChecklistItem[];
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  active: boolean;
  createdAt: string;
}

export type NewMasRoutine = Omit<MasRoutine, 'createdAt' | 'active'> & { active?: boolean };
export type MasRoutineChanges = Partial<Omit<MasRoutine, 'id' | 'createdAt'>>;

/** Günüm: a day's intention, evening note and energy; closed once "Günü kapat" was pressed. */
export interface MasDayPlan {
  day: IsoDate;
  intention: string | null;
  reflection: string | null;
  energy: number | null;
  closedAt: string | null;
}

export type MasDayPlanChanges = Partial<Pick<MasDayPlan, 'intention' | 'reflection' | 'energy'>>;

/** What "Günü kapat" did: tasks moved on, routine tasks skipped. */
export interface ClosedDay {
  moved: number;
  skipped: number;
  to: IsoDate | null;
}

/** A month's aim (M1, M2… to the model) of a project, cut into four weekly milestones. */
export interface MasGoal {
  id: string;
  /** Always set on a database with the project workshop; null only on an older one. */
  projectId: string | null;
  /** Always the first day of the month. */
  monthDate: IsoDate;
  title: string;
  description: string | null;
  targetTotalMinutes: number;
  status: MasGoalStatus;
  strategyNote: string | null;
  createdAt: string;
  /** The four weeks, by week number; empty until the month is cut. */
  milestones: MasMilestone[];
}

/** One of a goal's four weeks (W1, W2… to the model). */
export interface MasMilestone {
  id: string;
  goalId: string;
  weekNumber: 1 | 2 | 3 | 4;
  weekStart: IsoDate;
  weekEnd: IsoDate;
  title: string;
  focusNote: string | null;
  weightPercent: number;
  allocatedMinutes: number;
  isExamWeek: boolean;
  examSummary: string | null;
  status: MasMilestoneStatus;
}

export type MasGoalChanges = Partial<Pick<MasGoal, 'title' | 'description' | 'status' | 'projectId' | 'strategyNote'>>;
export type MasMilestoneChanges = Partial<Pick<MasMilestone, 'title' | 'focusNote' | 'status'>>;

/** A side project's totals, all time: the monthly page's project cards. */
export interface MasProjectStats {
  projectId: string;
  openCount: number;
  doneCount: number;
  openMinutes: number;
  doneMinutes: number;
  goalCount: number;
  /** Minutes the MAS stopwatch measured on the project. */
  measuredMinutes: number;
  /** Finished tasks never timed: their estimates stand in for the time. */
  unmeasuredDoneMinutes: number;
  /** Open tasks with no day: the project's pool. */
  poolCount: number;
  pageCount: number;
  lastWorkedAt: string | null;
}

export interface RadarAlert {
  id: string;
  threadId: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: string;
  category: RadarCategory;
  summary: string;
  triageStatus: RadarTriageStatus;
}

/** What the page may know about the Gmail connection — never a secret. */
export interface GmailLink {
  email: string | null;
  clientHint: string | null;
  clientSetAt: string | null;
  connectedAt: string | null;
  lastScanAt: string | null;
  lastScanFound: number | null;
  lastScanError: string | null;
}

export interface NewMasTask {
  id: string;
  projectId: string | null;
  title: string;
  note: string | null;
  scheduledDate: IsoDate | null;
  dueDate: IsoDate | null;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  milestoneId: string | null;
  /** A page of the project; the task then belongs to the page's project. */
  pageId?: string | null;
  startTime?: string | null;
  priority?: MasPriority;
  checklist?: MasChecklistItem[];
}

export type MasTaskChanges = Partial<Omit<NewMasTask, 'id'>> & { status?: MasTaskStatus };

export interface NewMasProject {
  id: string;
  title: string;
  color: string | null;
}

export type MasProjectChanges = Partial<Pick<MasProject, 'title' | 'status' | 'color' | 'anchorLast' | 'anchorNext'>>;

export interface NewMasPage {
  id: string;
  projectId: string;
  title: string;
  position: number;
}

export type MasPageChanges = Partial<Pick<MasProjectPageDetail, 'title' | 'body' | 'status' | 'position'>>;

export interface NewMasLink {
  id: string;
  projectId: string;
  label: string;
  url: string;
  kind: MasLinkKind;
  position: number;
}

export type MasLinkChanges = Partial<Pick<MasProjectLink, 'label' | 'url' | 'kind' | 'position'>>;

/** A task "Dondur" took off its day, so "Geri al" can put it back. */
export interface FrozenTask {
  id: string;
  scheduledDate: IsoDate;
}

export const PROJECT_STATUS_LABEL: Record<MasProjectStatus, string> = {
  active: 'Aktif',
  paused: 'Dondurulmuş',
  completed: 'Tamamlandı',
};

export const PAGE_STATUS_LABEL: Record<MasPageStatus, string> = {
  active: 'Sürüyor',
  done: 'Bitti',
};

export const LINK_KIND_LABEL: Record<MasLinkKind, string> = {
  repo: 'Kod deposu',
  design: 'Tasarım',
  live: 'Canlı',
  docs: 'Belge',
  other: 'Bağlantı',
};

export { guessLinkKind, linkLabelOf, normaliseLinkUrl } from '@domain/mas';

export const GOAL_STATUS_LABEL: Record<MasGoalStatus, string> = {
  active: 'Aktif',
  completed: 'Tamamlandı',
  archived: 'Arşivde',
};

export const MILESTONE_STATUS_LABEL: Record<MasMilestoneStatus, string> = {
  pending: 'Bekliyor',
  active: 'Sürüyor',
  completed: 'Tamamlandı',
};

export const RADAR_CATEGORY_LABEL: Record<RadarCategory, string> = {
  needs_reply: 'Yanıt bekliyor',
  important_unread: 'Önemli',
};

/** Neon accents a project can wear; the first free one is offered for a new project. */
export const PROJECT_COLORS = ['#39ff88', '#2de2e6', '#e8ff5a', '#ff5fd2', '#a78bff', '#ffa94d'] as const;

export function nextProjectColor(projects: readonly Pick<MasProject, 'color'>[]): string {
  const used = new Set(projects.map((project) => project.color));
  return PROJECT_COLORS.find((color) => !used.has(color)) ?? PROJECT_COLORS[projects.length % PROJECT_COLORS.length] ?? PROJECT_COLORS[0];
}

/** "Ayşe Yılmaz <ayse@uni.edu>" → "Ayşe Yılmaz"; a bare address stays as it is. */
export function senderName(sender: string): string {
  const name = sender.replace(/<[^>]*>/g, '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
  return name || sender.replace(/[<>]/g, '').trim();
}

export const isOpenMasTask = (task: Pick<MasTask, 'status'>): boolean => task.status === 'todo';

/** Open and finished tasks of a project, for its card. */
export function projectCounts(projectId: string, tasks: readonly MasTask[]): { open: number; done: number; openMinutes: number } {
  let open = 0;
  let done = 0;
  let openMinutes = 0;
  for (const task of tasks) {
    if (task.projectId !== projectId) continue;
    if (task.status === 'todo') {
      open += 1;
      openMinutes += task.estimatedMinutes;
    } else if (task.status === 'done') done += 1;
  }
  return { open, done, openMinutes };
}

export type MasDaySection = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'undated';

export const MAS_DAY_SECTION_LABEL: Record<MasDaySection, string> = {
  overdue: 'Gecikmiş',
  today: 'Bugün',
  tomorrow: 'Yarın',
  week: 'Bu hafta',
  later: 'Daha sonra',
  undated: 'Günü belirsiz',
};

const SECTION_ORDER: readonly MasDaySection[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'undated'];

export function daySectionOf(task: Pick<MasTask, 'scheduledDate' | 'status'>, today: IsoDate): MasDaySection {
  if (task.scheduledDate === null) return 'undated';
  const offset = diffInDays(today, task.scheduledDate);
  if (offset < 0) return task.status === 'todo' ? 'overdue' : 'today';
  if (offset === 0) return 'today';
  if (offset === 1) return 'tomorrow';
  if (offset <= 6) return 'week';
  return 'later';
}

/**
 * Today's and the coming days' MAS tasks, in sections. Finished tasks stay in
 * today's list (struck through) so the day's work stays visible; older finished
 * or skipped ones leave the board.
 */
export function groupMasTasks(
  tasks: readonly MasTask[],
  today: IsoDate,
  projectId: string | null = null,
): { section: MasDaySection; tasks: MasTask[] }[] {
  const sections = new Map<MasDaySection, MasTask[]>();
  for (const task of tasks) {
    if (projectId !== null && task.projectId !== projectId) continue;
    const visible =
      task.status === 'todo' ||
      (task.scheduledDate !== null && task.scheduledDate >= today) ||
      (task.status === 'done' && task.completedAt !== null && task.completedAt.slice(0, 10) >= addDays(today, -1));
    if (!visible) continue;
    const section = daySectionOf(task, today);
    sections.set(section, [...(sections.get(section) ?? []), task]);
  }
  const byDay = (a: MasTask, b: MasTask) =>
    Number(a.status !== 'todo') - Number(b.status !== 'todo') ||
    (a.scheduledDate ?? '9999').localeCompare(b.scheduledDate ?? '9999') ||
    a.createdAt.localeCompare(b.createdAt);
  return SECTION_ORDER.filter((section) => sections.has(section)).map((section) => ({
    section,
    tasks: [...(sections.get(section) ?? [])].sort(byDay),
  }));
}

// ---------------------------------------------------------------------------
// Effort: the time a project took — measured, or estimated where nothing was measured.
// ---------------------------------------------------------------------------

/** A project's time of all time: what the stopwatch measured, plus the estimates of finished tasks never timed. */
export const totalEffort = (stats: Pick<MasProjectStats, 'measuredMinutes' | 'unmeasuredDoneMinutes'>): number =>
  stats.measuredMinutes + stats.unmeasuredDoneMinutes;

/**
 * A project's time between two days (the student's own calendar): sessions
 * started in it, plus finished tasks of those days that no session timed.
 */
export function effortBetween({
  projectId,
  tasks,
  sessions,
  from,
  to,
  localDate,
}: {
  projectId: string | null;
  tasks: readonly MasTask[];
  sessions: readonly MasWorkSession[];
  from: IsoDate;
  to: IsoDate;
  localDate: (timestamp: string) => IsoDate;
}): { measured: number; estimated: number; total: number } {
  const ofProject = (id: string | null) => projectId === null || id === projectId;
  // A session under a minute measured nothing: the task's estimate still stands.
  const timed = new Set(sessions.flatMap((session) => (session.taskId && session.endedAt && (session.minutes ?? 0) > 0 ? [session.taskId] : [])));
  let measured = 0;
  for (const session of sessions) {
    if (session.minutes === null || !ofProject(session.projectId)) continue;
    const day = localDate(session.startedAt);
    if (day >= from && day <= to) measured += session.minutes;
  }
  let estimated = 0;
  for (const task of tasks) {
    if (task.status !== 'done' || task.completedAt === null || timed.has(task.id) || !ofProject(task.projectId)) continue;
    const day = localDate(task.completedAt);
    if (day >= from && day <= to) estimated += task.estimatedMinutes;
  }
  return { measured, estimated, total: measured + estimated };
}

/** Measured minutes on each task, from closed sessions. */
export function measuredByTask(sessions: readonly MasWorkSession[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const session of sessions) {
    if (!session.taskId || session.minutes === null) continue;
    out.set(session.taskId, (out.get(session.taskId) ?? 0) + session.minutes);
  }
  return out;
}

/** "5 gün önce", "bugün", "dün" — how long ago the project was last worked on. */
export function lastWorkedLabel(lastWorkedAt: string | null, today: IsoDate, localDate: (timestamp: string) => IsoDate): string | null {
  if (!lastWorkedAt) return null;
  const days = diffInDays(localDate(lastWorkedAt), today);
  if (days <= 0) return 'bugün';
  if (days === 1) return 'dün';
  if (days < 7) return `${days} gün önce`;
  if (days < 30) return `${Math.floor(days / 7)} hafta önce`;
  return `${Math.floor(days / 30)} ay önce`;
}

/** P1… for the projects as the command box numbers them: not finished ones, oldest first. */
export function projectHandles(projects: readonly MasProject[]): Map<string, string> {
  return new Map(
    projects
      .filter((project) => project.status !== 'completed')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((project, index) => [project.id, `P${index + 1}`]),
  );
}
