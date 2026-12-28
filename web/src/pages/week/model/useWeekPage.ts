import { useCapacityBudget } from '@features/capacity';
import { useStudyStyle } from '@entities/profile';
import { useDayBudgets, useSetDayBudget } from '@entities/day-budget';
import { isMixedSet, useWeekWork } from '@entities/task';
import { useMixedSet } from '@features/mixed-set';
import { useToggleTaskStatus } from '@features/task-toggle-status';
import { addDays, formatLongDate, formatMinutes, isoWeekday, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { localStore } from '@shared/lib/storage';
import type { TaskGroupFilterValue } from '@widgets/task-group-filter';
import { useCallback, useMemo, useState } from 'react';
import { buildWeekBoard, dayLoad, type DayLoad, type WeekDay } from './weekBoard';

/** How far back and ahead the week view goes. */
const MIN_OFFSET = -4;
const MAX_OFFSET = 8;

/** Pano: seven columns side by side. Liste: the days one under another. */
export type WeekView = 'board' | 'list';
const VIEW_KEY = 'tekrar.week-view';
const isWeekView = (value: unknown): value is WeekView => value === 'board' || value === 'list';

/** Seven columns are comfortable from about this width on; below it the list is the better start. */
const BOARD_FITS = '(min-width: 1440px)';
const boardFits = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(BOARD_FITS).matches;

const offsetLabel = (offset: number): string => {
  if (offset === 0) return 'Bu hafta';
  if (offset === 1) return 'Gelecek hafta';
  if (offset === -1) return 'Geçen hafta';
  return offset > 0 ? `${offset} hafta sonra` : `${-offset} hafta önce`;
};

export interface WeekDayView extends WeekDay {
  load: DayLoad;
  /** The day's own budget in minutes when the student set one (H6); null when the weekday's usual number holds. */
  ownBudget: number | null;
}

/** The whole week at a glance: which day carries what, how full each day is, filtered by label. */
export function useWeekPage() {
  const today = useToday();
  const studyStyle = useStudyStyle();
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState<TaskGroupFilterValue>('all');
  const [view, setView] = useState<WeekView>(() => localStore.get(VIEW_KEY, boardFits() ? 'board' : 'list', isWeekView));

  const weekStart = useMemo(() => addDays(weekStartOf(today), offset * 7), [today, offset]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);
  // Due this week, or finished this week though due another day (H3).
  const query = useWeekWork(weekStart, weekEnd);
  const capacity = useCapacityBudget();
  const toggleStatus = useToggleTaskStatus();
  const mixedSet = useMixedSet();
  const dayBudgets = useDayBudgets(weekStart, weekEnd);
  const setDayBudget = useSetDayBudget();

  const tasks = useMemo(() => query.data ?? [], [query.data]);
  const board = useMemo(() => buildWeekBoard(tasks, weekStart, today, filter, studyStyle), [filter, studyStyle, tasks, today, weekStart]);
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);

  // The planner's own budget for each day; only comparable with the whole day's work.
  // A day's own budget (H6) replaces the weekday's number, as it does for the planners.
  const { isReady, budgetByWeekday, reservedByDate } = capacity;
  const ownBudgets = dayBudgets.data;
  const days = useMemo(
    (): WeekDayView[] =>
      board.days.map((day) => {
        const own = ownBudgets?.[day.date];
        const usual = Math.max(0, (budgetByWeekday[isoWeekday(day.date)] ?? 0) - (reservedByDate[day.date] ?? 0));
        const budget = filter !== 'all' ? null : own !== undefined ? own : isReady ? usual : null;
        return { ...day, load: dayLoad(day, budget), ownBudget: own ?? null };
      }),
    [board.days, budgetByWeekday, filter, isReady, ownBudgets, reservedByDate],
  );

  const { mutate: saveDayBudget } = setDayBudget;
  const onSetBudget = useCallback(
    (date: string, minutes: number | null) =>
      saveDayBudget(
        { day: date, minutes },
        {
          onSuccess: () =>
            showToast(
              minutes === null
                ? 'Günün olağan bütçesi geri geldi.'
                : minutes === 0
                  ? 'Bu gün çalışma yok olarak kaydedildi; planlar bu günü boş bırakır.'
                  : `Bu günün bütçesi ${formatMinutes(minutes)} olarak kaydedildi; planlar bunu kullanır.`,
              'success',
            ),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    [saveDayBudget],
  );

  const { toggle } = toggleStatus;
  const { openFor: openMixedSet } = mixedSet;
  const onToggle = useCallback(
    (taskId: string) => {
      const task = taskById.get(taskId);
      if (!task) return;
      if (isMixedSet(task)) openMixedSet(task);
      else toggle(task);
    },
    [openMixedSet, taskById, toggle],
  );

  const chooseView = useCallback((next: WeekView) => {
    setView(next);
    localStore.set(VIEW_KEY, next);
  }, []);

  const totalMinutes = board.days.reduce((sum, day) => sum + day.minutes, 0);

  return {
    isLoading: query.isPending,
    error: query.data === undefined && query.isError ? describeError(query.error) : null,
    retry: () => void query.refetch(),
    weekStart,
    /** Plans exist for this week and the next; the tidier works on today and after. */
    planWeek: offset === 0 ? ('this' as const) : offset === 1 ? ('next' as const) : null,
    canShape: offset >= 0,
    header: {
      rangeLabel: `${formatLongDate(weekStart)} – ${formatLongDate(weekEnd)}`,
      offsetLabel: offsetLabel(offset),
      progressLabel: `${board.done}/${board.total} tamam${totalMinutes > 0 ? ` · ${formatMinutes(totalMinutes)} iş` : ''}`,
      progress: board.total === 0 ? 0 : board.done / board.total,
      canGoBack: offset > MIN_OFFSET,
      canGoForward: offset < MAX_OFFSET,
      isCurrentWeek: offset === 0,
      onPrevious: () => setOffset((value) => Math.max(MIN_OFFSET, value - 1)),
      onNext: () => setOffset((value) => Math.min(MAX_OFFSET, value + 1)),
      onThisWeek: () => setOffset(0),
    },
    view: { value: view, onChange: chooseView },
    filter: { value: filter, counts: board.counts, onChange: setFilter },
    days,
    isEmpty: board.total === 0,
    onToggle,
    onSetBudget,
    budgetPending: setDayBudget.isPending,
    pendingId: toggleStatus.pendingTaskId,
    rating: toggleStatus.rating,
    mixedSet,
  };
}

export type WeekPageModel = ReturnType<typeof useWeekPage>;
