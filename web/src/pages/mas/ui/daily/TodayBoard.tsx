import { MAS_DAY_SECTION_LABEL, MasTaskRow } from '@entities/mas';
import { MasTimerButton } from '@features/mas-timer';
import { masWeekPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { weekStartOf } from '@shared/lib/date';
import { EmptyState, Skeleton } from '@shared/ui';
import { ChevronRight, ListTodo } from 'lucide-react';
import { Link } from 'react-router';
import type { MasDailyModel } from '../../model/useMasDaily';

/**
 * Bugünün görevleri: late and today's MAS tasks, beside the academic bridge.
 * New tasks are added from the card at the bottom of the page; the rest of the
 * week is on the weekly page.
 */
export function TodayBoard({ vm }: { vm: MasDailyModel }) {
  const count = vm.sections.reduce((sum, { tasks }) => sum + tasks.length, 0);
  return (
    <section aria-labelledby="mas-tasks-title" className="neon-panel flex min-w-0 flex-col">
      <header className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <ListTodo className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-tasks-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Bugünün görevleri
        </h2>
        {!vm.isLoading && count > 0 ? <span className="ml-auto font-mono text-xs text-fg-subtle tabular-nums">{count}</span> : null}
      </header>

      <div className="flex-1">
        {vm.isLoading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : vm.sections.length === 0 ? (
          <EmptyState
            icon={ListTodo}
            title="Bugün için MAS görevi yok"
            message="Aşağıdaki karttan bir görev yaz ve Enter'a bas; ya da komut kutusuna ne yapmak istediğini söyle."
            className="py-10"
          />
        ) : (
          <div className="space-y-3 py-3">
            {vm.sections.map(({ section, tasks }) => (
              <div key={section} className="space-y-1">
                <h3
                  className={cn(
                    'px-4 font-mono text-xs tracking-wider uppercase',
                    section === 'overdue' ? 'text-warning' : 'text-fg-subtle',
                  )}
                >
                  {MAS_DAY_SECTION_LABEL[section]} <span className="text-fg-subtle">· {tasks.length}</span>
                </h3>
                <ul className="divide-y divide-border px-1">
                  {tasks.map((task) => (
                    <li key={task.id}>
                      <MasTaskRow
                        task={task}
                        project={task.projectId ? vm.projectById.get(task.projectId) : undefined}
                        today={vm.today}
                        showDate={section !== 'today'}
                        milestone={task.milestoneId ? (vm.milestoneById.get(task.milestoneId) ?? null) : null}
                        onStatus={vm.setStatus}
                        onMove={vm.moveTo}
                        onEdit={(one) => vm.shell.openTask(one)}
                        timer={<MasTimerButton task={task} />}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <footer className="border-t border-border px-2 py-2">
        <Link
          to={masWeekPath(weekStartOf(vm.today))}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-[13px] text-fg-muted transition-colors hover:bg-surface-hover hover:text-primary"
        >
          {vm.laterCount > 0 ? `Bu haftanın diğer ${vm.laterCount} görevi Haftalık sekmesinde` : 'Haftanın planı Haftalık sekmesinde'}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      </footer>
    </section>
  );
}
