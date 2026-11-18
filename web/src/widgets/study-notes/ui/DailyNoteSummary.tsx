import type { IsoDate } from '@contracts/enums.contract';
import { useCardReviews, useCards } from '@entities/card';
import { useWeekTasks } from '@entities/task';
import { useSessionsSince } from '@entities/task-session';
import { taskPath } from '@shared/config';
import { formatMinutes } from '@shared/lib/date';
import { Button } from '@shared/ui';
import { CheckCircle2, ChevronDown, Circle, Layers, ListPlus, Send, Timer } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { daySummary } from '../model/daySummary';

export interface DailyNoteSummaryProps {
  date: IsoDate;
  /** "Değerlendirmeye gönder": the note's text into the day's check-in. */
  onSendToCheckin: () => void;
  /** How many open to-do lines the note has; with any, "Satırlardan görev çıkar" shows. */
  taskLines: number;
  onExtractTasks: () => void;
}

function Stat({ icon: Icon, children, tone = 'text-fg' }: { icon: typeof Timer; children: ReactNode; tone?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium ${tone}`}>
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  );
}

/**
 * Above a day's note: the day in numbers — finished and open work, minutes
 * studied (stopwatch and Focus Timer), cards — worked out each time, never
 * saved into the note; and the note's way into the plan.
 */
export function DailyNoteSummary({ date, onSendToCheckin, taskLines, onExtractTasks }: DailyNoteSummaryProps) {
  const tasks = useWeekTasks(date, date);
  const sessions = useSessionsSince(date);
  const cards = useCards();
  const reviews = useCardReviews(date);
  const [open, setOpen] = useState(false);
  const summary = useMemo(
    () => daySummary({ date, tasks: tasks.data ?? [], sessions: sessions.data ?? [], cards: cards.data ?? [], reviews: reviews.data ?? [] }),
    [cards.data, date, reviews.data, sessions.data, tasks.data],
  );
  const total = summary.done.length + summary.open.length;

  return (
    <section aria-label="Günün özeti" className="mb-4 rounded-xl border border-border bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm font-semibold text-fg">Günün özeti</span>
        <Stat icon={CheckCircle2} tone="text-success">
          {summary.done.length}/{total} görev bitti
        </Stat>
        {summary.open.length > 0 ? <Stat icon={Circle}>{summary.open.length} açık</Stat> : null}
        <Stat icon={Timer}>{summary.minutes > 0 ? formatMinutes(summary.minutes) : '0 dk'} çalışıldı</Stat>
        <Stat icon={Layers}>
          {summary.cardsReviewed} kart tekrarlandı{summary.cardsDue > 0 ? ` · ${summary.cardsDue} bekliyor` : ''}
        </Stat>
        {total > 0 ? (
          <button type="button" onClick={() => setOpen((value) => !value)} className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg" aria-expanded={open}>
            Görevler <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        ) : null}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {taskLines > 0 ? (
            <Button size="sm" variant="secondary" icon={ListPlus} onClick={onExtractTasks}>
              Satırlardan görev çıkar ({taskLines})
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" icon={Send} onClick={onSendToCheckin}>
            Değerlendirmeye gönder
          </Button>
        </div>
      </div>
      {open ? (
        <div className="mt-3 grid gap-3 border-t border-border pt-3 text-[13px] sm:grid-cols-2">
          {[
            { title: 'Biten', rows: summary.done, icon: CheckCircle2, tone: 'text-success' },
            { title: 'Açık', rows: summary.open, icon: Circle, tone: 'text-fg-subtle' },
          ].map((group) => (
            <div key={group.title}>
              <p className="mb-1 text-xs font-medium text-fg-muted">{group.title}</p>
              {group.rows.length === 0 ? (
                <p className="text-xs text-fg-subtle">—</p>
              ) : (
                <ul className="space-y-0.5">
                  {group.rows.map((task) => (
                    <li key={task.id}>
                      <Link to={taskPath(task.id)} className="flex items-center gap-1.5 text-fg hover:text-primary">
                        <group.icon className={`size-3.5 shrink-0 ${group.tone}`} aria-hidden />
                        <span className="truncate">{task.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
