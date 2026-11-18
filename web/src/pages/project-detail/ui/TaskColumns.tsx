import type { IsoDate } from '@contracts/enums.contract';
import { MasTaskRow, type MasProject, type MasTask } from '@entities/mas';
import { MasCompactAdd } from '@features/mas-task-form';
import { MasTimerButton } from '@features/mas-timer';
import { formatDayShort } from '@shared/lib/date';
import { Skeleton } from '@shared/ui';
import { CalendarDays, Inbox, Plus, Zap } from 'lucide-react';
import type { ReactNode } from 'react';

export interface TaskColumnsProps {
  project: MasProject;
  /** The page whose tasks these are; null for the whole project. */
  pageId?: string | null;
  dated: readonly MasTask[];
  pool: readonly MasTask[];
  recentDone: readonly MasTask[];
  loading: boolean;
  today: IsoDate;
  daysAhead: readonly IsoDate[];
  dayLabel: (date: IsoDate) => string;
  freestDay: IsoDate | null;
  pageTitle: ReadonlyMap<string, string>;
  measured: ReadonlyMap<string, number>;
  onStatus: (task: MasTask, status: MasTask['status']) => void;
  onMove: (task: MasTask, date: IsoDate | null) => void;
  onEdit: (task: MasTask) => void;
  onAdd: () => void;
}

/**
 * Two columns that keep the cockpit and the project apart: on the left the
 * tasks with a day (they are in the MAS cockpit and, as deep work, come off
 * that day's study budget); on the right the pool — work with no day, which
 * never crowds the cockpit nor takes study time until "⚡ Bugüne çek" or
 * "Gün seç" brings it down.
 */
export function TaskColumns(props: TaskColumnsProps) {
  const { project, dated, pool, recentDone, loading, today } = props;
  const row = (task: MasTask, extra: ReactNode = null) => (
    <li key={task.id}>
      <MasTaskRow
        task={task}
        project={project}
        showProject={false}
        today={today}
        showDate
        milestone={null}
        page={task.pageId && !props.pageId ? { title: props.pageTitle.get(task.pageId) ?? 'Sayfa' } : null}
        measuredMinutes={props.measured.get(task.id) ?? null}
        onStatus={props.onStatus}
        onMove={props.onMove}
        onEdit={props.onEdit}
        weekDays={props.daysAhead}
        dayLabel={props.dayLabel}
        timer={
          <>
            {extra}
            <MasTimerButton task={task} />
          </>
        }
      />
    </li>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section aria-labelledby="dated-title" className="space-y-2">
        <h2 id="dated-title" className="flex items-center gap-2 font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          <CalendarDays className="size-[18px] text-primary" aria-hidden /> Takvimdekiler <span className="text-fg-subtle">· {dated.length}</span>
          <button
            type="button"
            onClick={props.onAdd}
            aria-label="Güne görev ekle"
            className="ml-auto grid size-7 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-primary"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </h2>
        <p className="text-xs text-fg-subtle">Günü belli işler: MAS kokpitinde görünür, derin işse o günün ders bütçesinden düşer.</p>
        {loading ? (
          <Skeleton className="h-32 w-full rounded-xl" />
        ) : dated.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-[13px] text-fg-subtle">Takvimde bu projeden açık iş yok.</p>
        ) : (
          <ul className="neon-panel divide-y divide-border overflow-hidden">{dated.map((task) => row(task))}</ul>
        )}
        {recentDone.length > 0 ? (
          <details className="group">
            <summary className="cursor-pointer list-none font-mono text-xs text-fg-muted hover:text-fg">Son bitenler · {recentDone.length}</summary>
            <ul className="neon-panel mt-2 divide-y divide-border overflow-hidden">{recentDone.map((task) => row(task))}</ul>
          </details>
        ) : null}
      </section>

      <section aria-labelledby="pool-title" className="space-y-2">
        <h2 id="pool-title" className="flex items-center gap-2 font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          <Inbox className="size-[18px] text-primary" aria-hidden /> Proje havuzu <span className="text-fg-subtle">· {pool.length}</span>
        </h2>
        <p className="text-xs text-fg-subtle">
          Günü belirsiz işler: kokpiti şişirmez, ders kapasitene dokunmaz. ⚡ ile bugüne çek ya da menüden bu haftanın bir gününe al
          {props.freestDay ? ` (en boş gün: ${formatDayShort(props.freestDay)})` : ''}.
        </p>
        <MasCompactAdd
          key={props.pageId ?? 'project'}
          defaults={{ projectId: project.id, pageId: props.pageId ?? null, scheduledDate: null }}
          placeholder={props.pageId ? 'Bu sayfaya iş ekle…' : 'Havuza iş ekle…'}
        />
        {loading ? (
          <Skeleton className="h-32 w-full rounded-xl" />
        ) : pool.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-[13px] text-fg-subtle">Havuz boş.</p>
        ) : (
          <ul className="neon-panel divide-y divide-border overflow-hidden">
            {pool.map((task) =>
              row(
                task,
                <button
                  type="button"
                  onClick={() => props.onMove(task, today)}
                  aria-label={`${task.title}: bugüne çek`}
                  title="Bugüne çek"
                  className="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:bg-primary-muted hover:text-primary"
                >
                  <Zap className="size-3.5" aria-hidden />
                </button>,
              ),
            )}
          </ul>
        )}
      </section>
    </div>
  );
}
