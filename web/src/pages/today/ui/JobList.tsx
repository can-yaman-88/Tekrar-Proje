import { type Task, type TaskCardModel, useTaskGroupOptions } from '@entities/task';
import { canPostpone } from '@features/task-postpone';
import { useTaskTimer } from '@features/task-timer';
import { cardReviewPath, taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Button, buttonStyles, Card, CheckButton, Menu, MenuItem } from '@shared/ui';
import { CalendarArrowDown, Check, ChevronDown, ChevronRight, Layers, ListFilter, Play } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { TodayPageModel } from '../model/useTodayPage';

/** Below this many jobs there is nothing to pick through. */
const FILTER_FROM = 6;

interface RowProps {
  card: TaskCardModel;
  task: Task | undefined;
  onToggle: (taskId: string) => void;
  pendingId: string | null;
  onPostpone: (task: Task) => void;
  isPostponing: boolean;
}

/** The second level of a job: its steps, its small print and what else can be done with it. */
function JobDetails({ card, task, onToggle, pendingId, onPostpone, isPostponing }: RowProps & { task: Task }) {
  const timer = useTaskTimer(task);
  const facts = [
    card.isUrgent ? 'Acil' : null,
    card.isPinned ? 'Sabit' : null,
    ...card.meta,
    card.isOverdue ? null : card.dueLabel,
    card.isFailed ? 'tekrar denenmeli' : null,
    card.progressLabel,
    card.attachmentCount > 0 ? `${card.attachmentCount} ek` : null,
  ].filter(Boolean);
  return (
    <div className="space-y-3 pr-4 pb-4 pl-13">
      <p className="text-xs text-fg-muted">
        {facts.join(' · ')}
        {card.quotaLabel ? <span className="block text-fg">{card.quotaLabel}</span> : null}
      </p>
      {card.subtasks.length > 0 ? (
        <ul className="space-y-2">
          {card.subtasks.map((step) => (
            <li key={step.id} className="flex items-center gap-3">
              <CheckButton
                size="sm"
                checked={step.isDone}
                busy={pendingId === step.id}
                onToggle={() => onToggle(step.id)}
                label={`"${step.title}" adımını ${step.isDone ? 'geri al' : 'tamamla'}`}
              />
              <span className={cn('min-w-0 flex-1 text-sm', step.isDone ? 'text-fg-muted line-through' : 'text-fg')}>{step.title}</span>
              {step.dueLabel ? <span className="shrink-0 text-xs text-fg-muted">{step.dueLabel}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {timer.isOpen ? (
          <Button size="sm" variant="secondary" icon={Play} loading={timer.isBusy} onClick={timer.onStart}>
            Buna başla
          </Button>
        ) : null}
        {canPostpone(task) ? (
          <Button size="sm" variant="ghost" icon={CalendarArrowDown} disabled={isPostponing} onClick={() => onPostpone(task)}>
            Yarına bırak
          </Button>
        ) : null}
        <Link to={taskPath(card.id)} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
          Görevi aç
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

function JobRow(props: RowProps) {
  const { card, task, onToggle, pendingId } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <li className="border-t border-border first:border-t-0">
      <div className="flex items-center gap-3 pl-4">
        <CheckButton
          checked={card.isDone}
          busy={pendingId === card.id}
          onToggle={() => onToggle(card.id)}
          label={`"${card.title}" görevini ${card.isDone ? 'geri al' : 'tamamla'}`}
        />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen(!open)}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-4 text-left hover:bg-surface-hover"
        >
          <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: card.accent }} />
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-sm font-medium', card.isDone ? 'text-fg-muted line-through' : 'text-fg')}>{card.title}</span>
            <span className="block truncate text-xs text-fg-muted">
              {card.isOverdue ? <span className="text-warning">{card.dueLabel} · </span> : null}
              {card.subtitle}
            </span>
          </span>
          {card.minutes ? <span className="shrink-0 text-xs text-fg-muted tabular-nums">{formatMinutes(card.minutes)}</span> : null}
          <ChevronDown className={cn('size-4 shrink-0 text-fg-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      <div id={detailsId}>{open && task ? <JobDetails {...props} task={task} /> : null}</div>
    </li>
  );
}

/** What comes after the next job: a plain list, each row opening its own second level. */
export function JobList({ list, filter, cards, cardsAreNext }: Pick<TodayPageModel, 'list' | 'filter' | 'cards'> & { cardsAreNext: boolean }) {
  const [doneOpen, setDoneOpen] = useState(false);
  const groups = useTaskGroupOptions().filter((group) => group.isUsual || group.value === filter.value || filter.counts[group.value] > 0);
  const cardsRow = cards.count > 0 && !cardsAreNext;
  const rowProps = (card: TaskCardModel): RowProps => ({
    card,
    task: list.taskOf(card.id),
    onToggle: list.onToggle,
    pendingId: list.pendingId,
    onPostpone: list.onPostpone,
    isPostponing: list.isPostponing,
  });
  const doneCount = list.done.length + (cards.done > 0 && cards.count === 0 ? 1 : 0);
  if (list.total === 0 && !cardsRow && doneCount === 0) return null;

  return (
    <div className="space-y-3">
      {list.total > 0 || cardsRow ? (
        <section aria-labelledby="today-next-jobs" className="space-y-2">
          <header className="flex min-h-8 items-center justify-between gap-3">
            <h2 id="today-next-jobs" className="text-sm font-semibold text-fg">
              Sonraki işler
            </h2>
            {list.total >= FILTER_FROM || filter.value !== 'all' ? (
              <Menu
                label="Etikete göre süz"
                trigger={(props) => (
                  <button type="button" {...props} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
                    <ListFilter className="size-4" aria-hidden />
                    {groups.find((group) => group.value === filter.value)?.label ?? 'Tümü'}
                  </button>
                )}
              >
                <MenuItem icon={filter.value === 'all' ? Check : undefined} onSelect={() => filter.onChange('all')}>
                  Tümü
                </MenuItem>
                {groups.map((group) => (
                  <MenuItem key={group.value} icon={filter.value === group.value ? Check : undefined} onSelect={() => filter.onChange(group.value)}>
                    {group.label} ({filter.counts[group.value]})
                  </MenuItem>
                ))}
              </Menu>
            ) : null}
          </header>
          <Card>
            <ul>
              {list.rows.map((card) => (
                <JobRow key={card.id} {...rowProps(card)} />
              ))}
              {cardsRow && filter.value === 'all' ? (
                <li className="border-t border-border first:border-t-0">
                  <Link to={cardReviewPath({ from: 'today' })} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-surface-hover">
                    <Layers className="size-6 shrink-0 p-0.5 text-fg-muted" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">Kart tekrarı: {cards.count} kart</span>
                      <span className="block truncate text-xs text-fg-muted">{cards.detail}</span>
                    </span>
                    <span className="shrink-0 text-xs text-fg-muted tabular-nums">{formatMinutes(cards.minutes)}</span>
                    <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  </Link>
                </li>
              ) : null}
              {list.rows.length === 0 && !(cardsRow && filter.value === 'all') ? (
                <li className="px-4 py-4 text-sm text-fg-muted">Bu etikette başka iş yok.</li>
              ) : null}
            </ul>
          </Card>
        </section>
      ) : null}

      {doneCount > 0 ? (
        <section aria-label="Bitenler">
          <button
            type="button"
            aria-expanded={doneOpen}
            onClick={() => setDoneOpen(!doneOpen)}
            className={cn(buttonStyles({ size: 'sm', variant: 'ghost' }), '-ml-3')}
          >
            <ChevronDown className={cn('size-4 transition-transform', !doneOpen && '-rotate-90')} aria-hidden />
            Bitenler ({doneCount})
          </button>
          {doneOpen ? (
            <Card className="mt-2">
              <ul>
                {list.done.map((card) => (
                  <JobRow key={card.id} {...rowProps(card)} />
                ))}
                {cards.done > 0 && cards.count === 0 ? (
                  <li className="border-t border-border px-4 py-3 text-sm text-fg-muted first:border-t-0">Kart tekrarı: bugün {cards.done} kart</li>
                ) : null}
              </ul>
            </Card>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
