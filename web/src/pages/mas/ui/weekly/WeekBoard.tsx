import { MasQuickAdd } from '@features/mas-task-form';
import { MasTimerButton } from '@features/mas-timer';
import { cn } from '@shared/lib/cn';
import { formatDayShort, formatMinutes } from '@shared/lib/date';
import { Skeleton } from '@shared/ui';
import { Inbox, LayoutList, Plus } from 'lucide-react';
import { MasTaskRow, type MasTask } from '@entities/mas';
import type { MasWeeklyModel } from '../../model/useMasWeekly';

/** Haftalık görev panosu: Monday to Sunday, and the pool of tasks with no day. */
export function WeekBoard({ vm }: { vm: MasWeeklyModel }) {
  const firstDay = vm.isThisWeek ? vm.today : vm.weekStart;
  return (
    <section aria-labelledby="mas-board-title" className="space-y-3">
      <div className="flex items-center gap-2">
        <LayoutList className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-board-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Haftalık görev panosu
        </h2>
      </div>
      <MasQuickAdd key={vm.weekStart} projects={vm.projects} milestones={vm.shell.milestoneOptions} defaults={{ scheduledDate: firstDay }} />
      {vm.isLoading ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {vm.board.days.map((day) => (
            <DayGroup
              key={day.date}
              vm={vm}
              title={formatDayShort(day.date)}
              isToday={day.date === vm.today}
              tasks={day.tasks}
              onAdd={() => vm.shell.openTask(null, { scheduledDate: day.date })}
            />
          ))}
          <DayGroup vm={vm} title="Bu hafta (günsüz)" icon tasks={vm.board.pool} onAdd={() => vm.shell.openTask(null, { scheduledDate: null })} />
        </div>
      )}
    </section>
  );
}

function DayGroup({
  vm,
  title,
  tasks,
  isToday = false,
  icon = false,
  onAdd,
}: {
  vm: MasWeeklyModel;
  title: string;
  tasks: readonly MasTask[];
  isToday?: boolean;
  icon?: boolean;
  onAdd: () => void;
}) {
  const open = tasks.filter((task) => task.status === 'todo');
  const minutes = open.reduce((sum, task) => sum + task.estimatedMinutes, 0);
  return (
    <div className="min-w-0 space-y-1.5">
      <h3 className={cn('flex items-center gap-1.5 font-mono text-xs tracking-wider uppercase', isToday ? 'text-primary' : 'text-fg-subtle')}>
        {icon ? <Inbox className="size-3.5" aria-hidden /> : null}
        {title}
        {isToday ? <span className="rounded-full bg-primary-muted px-1.5 text-[10px] text-primary">bugün</span> : null}
        <span className="text-fg-subtle">
          · {tasks.length}
          {minutes > 0 ? ` · ${formatMinutes(minutes)}` : ''}
        </span>
        <button
          type="button"
          onClick={onAdd}
          aria-label={`${title}: görev ekle`}
          className="ml-auto grid size-6 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-primary"
        >
          <Plus className="size-3.5" aria-hidden />
        </button>
      </h3>
      {tasks.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-3 text-[13px] text-fg-subtle">Boş.</p>
      ) : (
        <ul className="neon-panel divide-y divide-border overflow-hidden">
          {tasks.map((task) => (
            <li key={task.id}>
              <MasTaskRow
                task={task}
                project={task.projectId ? vm.projectById.get(task.projectId) : undefined}
                today={vm.today}
                showDate={false}
                milestone={task.milestoneId ? (vm.milestoneById.get(task.milestoneId) ?? null) : null}
                onStatus={vm.setStatus}
                onMove={vm.moveTo}
                onEdit={(one) => vm.shell.openTask(one)}
                weekDays={vm.weekDays}
                timer={<MasTimerButton task={task} />}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
