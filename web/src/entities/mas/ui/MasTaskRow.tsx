import type { IsoDate } from '@contracts/enums.contract';
import { checklistProgress, timeRangeLabel } from '@domain/mas-day';
import { cn } from '@shared/lib/cn';
import { addDays, formatDayShort, formatMinutes, formatShortDate } from '@shared/lib/date';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@shared/ui';
import {
  CalendarArrowUp,
  CalendarDays,
  Check,
  Clock,
  FileText,
  Inbox,
  ListChecks,
  Mail,
  MoreHorizontal,
  Pencil,
  Repeat,
  SkipForward,
  Target,
  Undo2,
  Zap,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { MasProject, MasTask } from '../domain/mas';
import { projectInk } from './projectInk';

export interface MasTaskRowProps {
  task: MasTask;
  project: MasProject | undefined;
  today: IsoDate;
  showDate: boolean;
  /** "W2 · Projeler sayfası" when the task serves a milestone the page knows. */
  milestone: { handle: string | null; title: string } | null;
  onStatus: (task: MasTask, status: MasTask['status']) => void;
  onMove: (task: MasTask, date: IsoDate | null) => void;
  onEdit: (task: MasTask) => void;
  /** The week's days, for "Güne taşı" on the weekly board and "Gün seç" in a project's pool. */
  weekDays?: readonly IsoDate[];
  /** How a day is named in "Güne taşı" (e.g. with its free time); the short date by default. */
  dayLabel?: (date: IsoDate) => string;
  /** The page of its project, shown in the project's room. */
  page?: { title: string } | null;
  /** The project's own room shows no project name on its rows. */
  showProject?: boolean;
  /** Measured minutes against the estimate, when the stopwatch ran on it. */
  measuredMinutes?: number | null;
  /** The stopwatch's button (features/mas-timer), beside the minutes. */
  timer?: ReactNode;
  /** Günüm shows the time of day first; other lists show it among the details. */
  showTime?: boolean;
}

const PRIORITY_MARK = ['', '!', '!!', '!!!'] as const;

/** One MAS task (G1… to the assistant): tick, open, move, skip — and, given the button, time it. */
export function MasTaskRow({
  task,
  project,
  today,
  showDate,
  milestone,
  onStatus,
  onMove,
  onEdit,
  weekDays,
  dayLabel = formatDayShort,
  page = null,
  showProject = true,
  measuredMinutes = null,
  timer = null,
  showTime = true,
}: MasTaskRowProps) {
  const steps = checklistProgress(task.checklist ?? []);
  const done = task.status === 'done';
  const skipped = task.status === 'skipped';
  const tomorrow = addDays(today, 1);
  const open = task.status === 'todo';
  const otherDays = (weekDays ?? []).filter((day) => day !== task.scheduledDate && day !== today && day !== tomorrow);
  return (
    <div className={cn('group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-hover/60', (done || skipped) && 'opacity-60')}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `${task.title}: geri al` : `${task.title}: bitti`}
        onClick={() => onStatus(task, done ? 'todo' : 'done')}
        className={cn(
          'grid size-5 shrink-0 place-items-center rounded-md border transition-colors',
          done ? 'border-primary bg-primary text-on-primary neon-ring' : 'border-border-strong hover:border-primary',
        )}
      >
        {done ? <Check className="size-3.5" aria-hidden /> : null}
      </button>
      <button type="button" onClick={() => onEdit(task)} className="min-w-0 flex-1 text-left">
        <span className={cn('flex items-center gap-1.5 truncate text-sm text-fg', (done || skipped) && 'line-through decoration-fg-subtle')}>
          {task.priority > 0 ? (
            <span
              className={cn('shrink-0 font-mono text-xs font-bold', task.priority === 3 ? 'text-danger' : task.priority === 2 ? 'text-warning' : 'text-fg-muted')}
              aria-label={`öncelik ${task.priority}`}
            >
              {PRIORITY_MARK[task.priority]}
            </span>
          ) : null}
          <span className="truncate">{task.title}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
          {showTime && task.startTime ? (
            <span className="inline-flex items-center gap-1 font-mono text-primary tabular-nums">
              <Clock className="size-3" aria-hidden />
              {timeRangeLabel(task.startTime, task.estimatedMinutes)}
            </span>
          ) : null}
          {task.routineId ? (
            <span className="inline-flex items-center gap-1" title="Rutinden">
              <Repeat className="size-3" aria-hidden /> rutin
            </span>
          ) : null}
          {steps.total > 0 ? (
            <span className={cn('inline-flex items-center gap-1 tabular-nums', steps.done === steps.total && 'text-primary')}>
              <ListChecks className="size-3" aria-hidden /> {steps.done}/{steps.total}
            </span>
          ) : null}
          {project && showProject ? (
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: projectInk(project.color) }} aria-hidden />
              {project.title}
            </span>
          ) : project || milestone ? null : (
            <span>günlük iş</span>
          )}
          {page ? (
            <span className="inline-flex max-w-[12rem] items-center gap-1 truncate">
              <FileText className="size-3 shrink-0" aria-hidden />
              {page.title}
            </span>
          ) : null}
          {milestone ? (
            <span className="inline-flex max-w-[14rem] items-center gap-1 truncate text-primary" title={milestone.title}>
              <Target className="size-3 shrink-0" aria-hidden />
              {milestone.handle ?? 'hafta hedefi'}
              <span className="sr-only">: {milestone.title}</span>
            </span>
          ) : null}
          {task.sourceKind === 'gmail' ? (
            <span className="inline-flex items-center gap-1">
              <Mail className="size-3" aria-hidden /> Gmail
            </span>
          ) : null}
          {showDate && task.scheduledDate ? <span>{formatShortDate(task.scheduledDate)}</span> : null}
          {task.dueDate ? <span className="text-warning">son gün {formatShortDate(task.dueDate)}</span> : null}
          {skipped ? <span>atlandı</span> : null}
        </span>
      </button>
      <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-fg-muted tabular-nums">
        {task.consumesCapacity ? <Zap className="size-3.5 text-primary" aria-label="akademik kapasiteden düşer" /> : null}
        {measuredMinutes ? (
          <span
            title={`Ölçülen ${formatMinutes(measuredMinutes)} · tahmin ${formatMinutes(task.estimatedMinutes)}`}
            className={cn(measuredMinutes > task.estimatedMinutes * 1.25 && 'text-warning')}
          >
            {formatMinutes(measuredMinutes)} / {formatMinutes(task.estimatedMinutes)}
          </span>
        ) : (
          formatMinutes(task.estimatedMinutes)
        )}
      </span>
      {timer}
      <Menu
        label={`${task.title} işlemleri`}
        trigger={(props) => (
          <button
            {...props}
            aria-label={`${task.title} işlemleri`}
            className="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle opacity-70 group-hover:opacity-100 hover:bg-surface-hover hover:text-fg"
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </button>
        )}
      >
        <MenuItem icon={Pencil} onSelect={() => onEdit(task)}>
          Düzenle
        </MenuItem>
        {open && task.scheduledDate !== today ? (
          <MenuItem icon={CalendarArrowUp} onSelect={() => onMove(task, today)}>
            Bugüne al
          </MenuItem>
        ) : null}
        {open && task.scheduledDate !== tomorrow ? (
          <MenuItem icon={CalendarArrowUp} onSelect={() => onMove(task, tomorrow)}>
            Yarına al
          </MenuItem>
        ) : null}
        {open && (otherDays.length > 0 || (weekDays && task.scheduledDate !== null)) ? (
          <>
            <MenuSeparator />
            <MenuLabel>Güne taşı</MenuLabel>
            {otherDays.map((day) => (
              <MenuItem key={day} icon={CalendarDays} onSelect={() => onMove(task, day)}>
                {dayLabel(day)}
              </MenuItem>
            ))}
            {weekDays && task.scheduledDate !== null ? (
              <MenuItem icon={Inbox} onSelect={() => onMove(task, null)}>
                Günsüz havuza
              </MenuItem>
            ) : null}
            <MenuSeparator />
          </>
        ) : null}
        {open ? (
          <MenuItem icon={SkipForward} onSelect={() => onStatus(task, 'skipped')}>
            Atla
          </MenuItem>
        ) : (
          <MenuItem icon={Undo2} onSelect={() => onStatus(task, 'todo')}>
            Yeniden aç
          </MenuItem>
        )}
      </Menu>
    </div>
  );
}
