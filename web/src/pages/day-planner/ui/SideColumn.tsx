import { RoutinesPanel } from '@features/mas-routines';
import type { MasTask } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Button } from '@shared/ui';
import { AlarmClock, Inbox, Lock, Moon, RotateCcw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { DayPlannerModel } from '../model/useDayPlanner';
import { DayTaskItem } from './DayTaskItem';

function Panel({ icon, title, count, children, action }: { icon: ReactNode; title: string; count?: number; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="neon-panel">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        {icon}
        <h2 className="font-mono text-sm font-semibold tracking-wide uppercase">{title}</h2>
        {count !== undefined ? <span className="font-mono text-xs text-fg-subtle tabular-nums">· {count}</span> : null}
        {action ? <span className="ml-auto">{action}</span> : null}
      </header>
      {children}
    </section>
  );
}

const ENERGY = [1, 2, 3, 4, 5] as const;
const ENERGY_WORD: Record<number, string> = { 1: 'Bitkin', 2: 'Yorgun', 3: 'İdare', 4: 'İyi', 5: 'Dolu' };

/** Gün sonu: a few words on the day, its energy, and "Günü kapat". */
function DayClose({ vm }: { vm: DayPlannerModel }) {
  // Mounted again for another day and once the day's words are read (the key below).
  const [reflection, setReflection] = useState(vm.plan?.reflection ?? '');
  const [toPool, setToPool] = useState(false);
  const open = vm.view.tasks.filter((task) => task.status === 'todo');
  const energy = vm.plan?.energy ?? null;
  return (
    <Panel icon={<Moon className="size-[18px] text-primary" aria-hidden />} title="Gün sonu">
      <div className="space-y-3 p-4">
        <textarea
          aria-label="Gün sonu notu"
          value={reflection}
          maxLength={2000}
          rows={3}
          placeholder="Bugün ne iyi gitti, ne takıldı?"
          onChange={(event) => setReflection(event.target.value)}
          onBlur={() => reflection !== (vm.plan?.reflection ?? '') && vm.saveWords({ reflection })}
          className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus-visible:border-primary focus-visible:outline-none"
        />
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Enerji">
          <span className="mr-1 text-xs text-fg-muted">Enerji</span>
          {ENERGY.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={energy === level}
              title={ENERGY_WORD[level]}
              onClick={() => vm.saveWords({ energy: energy === level ? null : level })}
              className={cn(
                'size-7 rounded-full border font-mono text-xs transition-colors',
                energy === level ? 'border-primary bg-primary-muted text-primary' : 'border-border text-fg-muted hover:border-border-strong',
              )}
            >
              {level}
            </button>
          ))}
        </div>
        {vm.closed ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-hover/60 px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-fg-muted">
              <Lock className="size-3.5" aria-hidden /> Gün kapandı.
            </span>
            <Button size="sm" variant="ghost" icon={RotateCcw} onClick={vm.reopenDay}>
              Yeniden aç
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {open.length > 0 ? (
              <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                <input type="checkbox" checked={toPool} onChange={(event) => setToPool(event.target.checked)} />
                Açık işleri yarına değil, günsüz havuza bırak
              </label>
            ) : null}
            <Button fullWidth variant="secondary" icon={Moon} loading={vm.closing} onClick={() => vm.closeDay({ toPool, reflection, energy })}>
              {open.length > 0 ? `Günü kapat · ${open.length} açık iş ${toPool ? 'havuza' : 'yarına'}` : 'Günü kapat'}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function SideColumn({ vm, onEdit }: { vm: DayPlannerModel; onEdit: (task: MasTask) => void }) {
  const { overdue, inbox } = vm.view;
  return (
    <div className="space-y-4">
      {overdue.length > 0 ? (
        <Panel
          icon={<AlarmClock className="size-[18px] text-warning" aria-hidden />}
          title="Gecikenler"
          count={overdue.length}
          action={
            <button type="button" onClick={() => vm.bringAllToDay(overdue)} className="rounded-lg px-2 py-1 text-xs text-fg-muted hover:bg-surface-hover hover:text-primary">
              Hepsini bugüne al
            </button>
          }
        >
          <ul className="divide-y divide-border px-1">
            {overdue.slice(0, 12).map((task) => (
              <li key={task.id}>
                <DayTaskItem vm={vm} task={task} onEdit={onEdit} showDate />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel icon={<Inbox className="size-[18px] text-primary" aria-hidden />} title="Gelen kutusu" count={inbox.length}>
        {inbox.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-fg-subtle">Günü belli olmayan günlük işler burada bekler. Bir görevi düzenleyip "Günsüz" seçersen buraya düşer.</p>
        ) : (
          <ul className="divide-y divide-border px-1">
            {inbox.slice(0, 20).map((task) => (
              <li key={task.id} className="flex items-center">
                <div className="min-w-0 flex-1">
                  <DayTaskItem vm={vm} task={task} onEdit={onEdit} />
                </div>
                <button
                  type="button"
                  onClick={() => vm.moveTo(task, vm.day)}
                  className="mr-2 shrink-0 rounded-lg px-2 py-1 text-xs text-fg-muted hover:bg-surface-hover hover:text-primary"
                >
                  {vm.isToday ? 'Bugüne' : 'Bu güne'}
                </button>
              </li>
            ))}
          </ul>
        )}
        {inbox.length > 0 ? (
          <p className="border-t border-border px-4 py-2 text-xs text-fg-subtle">
            {inbox.length} iş · {formatMinutes(inbox.reduce((sum, task) => sum + task.estimatedMinutes, 0))}
          </p>
        ) : null}
      </Panel>
      <RoutinesPanel projects={vm.projects} />
      {vm.isPast || vm.isToday ? <DayClose key={`${vm.day}:${vm.plansReady}`} vm={vm} /> : null}
    </div>
  );
}
