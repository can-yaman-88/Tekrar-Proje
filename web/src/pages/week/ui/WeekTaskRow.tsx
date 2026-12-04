import { taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { CheckButton } from '@shared/ui';
import { Flag, ListChecks, Pin } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { WeekItem } from '../model/weekBoard';

export interface WeekTaskRowProps {
  item: WeekItem;
  onToggle: (taskId: string) => void;
  pendingId: string | null;
}

function Flagged({ tone, children }: { tone: 'danger' | 'warning' | 'neutral' | 'primary'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-[18px] items-center gap-1 rounded px-1.5 text-[11px] font-medium whitespace-nowrap',
        tone === 'danger' && 'bg-danger-muted text-danger',
        tone === 'warning' && 'bg-warning-muted text-warning',
        tone === 'primary' && 'bg-primary-muted text-primary',
        tone === 'neutral' && 'bg-surface-muted text-fg-muted',
      )}
    >
      {children}
    </span>
  );
}

/** What needs the eye: pinned, urgent, late, to be tried again — and the counts that say how far it got. */
function Flags({ item, withCounts }: { item: WeekItem; withCounts: 'all' | 'started' | 'none' }) {
  const { card } = item;
  const flags = [
    card.isPinned ? (
      <Flagged key="pinned" tone="primary">
        <Pin className="size-3" aria-hidden />
        Sabit
      </Flagged>
    ) : null,
    card.isUrgent ? (
      <Flagged key="urgent" tone="danger">
        <Flag className="size-3" aria-hidden />
        Acil
      </Flagged>
    ) : null,
    card.isOverdue && !card.isDone ? (
      <Flagged key="late" tone="warning">
        {card.dueLabel}
      </Flagged>
    ) : null,
    card.isFailed ? (
      <Flagged key="failed" tone="danger">
        Tekrar denenmeli
      </Flagged>
    ) : null,
    withCounts !== 'none' && card.subtaskProgress ? (
      <Flagged key="steps" tone="neutral">
        <ListChecks className="size-3" aria-hidden />
        {card.subtaskProgress}
      </Flagged>
    ) : null,
    withCounts !== 'none' && card.progressLabel && (withCounts === 'all' || card.progress > 0) ? (
      <Flagged key="progress" tone="neutral">
        {card.progressLabel}
      </Flagged>
    ) : null,
  ].filter(Boolean);
  return flags.length > 0 ? <>{flags}</> : null;
}

/** The title is the link, stretched over the row; the ticks sit above it. */
function TitleLink({ item, className }: { item: WeekItem; className?: string }) {
  return (
    <Link
      to={taskPath(item.card.id)}
      className={cn(
        "outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-primary",
        className,
      )}
    >
      {item.card.title}
    </Link>
  );
}

function Tick({ item, onToggle, pendingId, small = false }: WeekTaskRowProps & { small?: boolean }) {
  return (
    <CheckButton
      checked={item.card.isDone}
      onToggle={() => onToggle(item.card.id)}
      busy={pendingId === item.card.id}
      size="sm"
      label={`"${item.card.title}" görevini ${item.card.isDone ? 'geri al' : 'tamamla'}`}
      className={cn('relative z-10 mt-px', small && 'size-4 [&_svg]:size-2.5')}
    />
  );
}

/**
 * A task in a day's column (Pano): three lines at most for the title, then the
 * course and the minutes (the kind is in the title more often than not). A
 * finished one shrinks to a single struck-through line.
 */
export const BoardTaskRow = memo(function BoardTaskRow({ item, onToggle, pendingId }: WeekTaskRowProps) {
  const { card } = item;
  return (
    <article
      className={cn(
        'group relative flex gap-1.5 rounded-lg border py-1.5 pr-2 pl-2.5 transition-colors',
        card.isDone
          ? 'border-transparent hover:bg-surface-hover/60'
          : cn(
              'bg-surface shadow-soft hover:border-border-strong focus-within:border-primary/50',
              card.isUrgent ? 'border-danger/40' : card.isOverdue ? 'border-warning/40' : 'border-border',
            ),
      )}
    >
      <span
        aria-hidden
        className={cn('absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full', card.isDone && 'opacity-40')}
        style={{ backgroundColor: card.accent }}
      />
      <Tick item={item} onToggle={onToggle} pendingId={pendingId} small />
      <div className="min-w-0 flex-1">
        <h3
          className={cn(
            'text-[12.5px] leading-snug font-medium break-words',
            card.isDone ? 'truncate text-fg-subtle line-through decoration-fg-subtle' : 'line-clamp-3 text-fg',
          )}
          title={card.title}
        >
          <TitleLink item={item} className="rounded-lg" />
        </h3>
        {card.isDone ? null : (
          <>
            <p className="mt-0.5 flex gap-1.5 text-[11px] text-fg-muted">
              <span className="min-w-0 truncate" title={`${item.course} · ${item.topic} · ${item.kind}`}>
                {item.course}
              </span>
              {item.minutes > 0 ? <span className="ml-auto shrink-0 tabular-nums">{formatMinutes(item.minutes)}</span> : null}
            </p>
            <div className="mt-1 flex flex-wrap gap-1 empty:hidden">
              <Flags item={item} withCounts="started" />
            </div>
          </>
        )}
      </div>
    </article>
  );
});

/**
 * A task in the day list (Liste): the title with what needs the eye, the
 * course and topic under it, the kind and minutes on the right — and the
 * day's steps, each with its own tick.
 */
export const ListTaskRow = memo(function ListTaskRow({ item, onToggle, pendingId }: WeekTaskRowProps) {
  const { card } = item;
  const meta = `${item.course} · ${item.topic}`;
  return (
    <div className="group relative flex gap-3 py-2.5 pr-3 pl-4 transition-colors hover:bg-surface-hover/50 focus-within:bg-surface-hover/50">
      <span
        aria-hidden
        className={cn('absolute top-3 bottom-3 left-0 w-[3px] rounded-r-full', card.isDone && 'opacity-40')}
        style={{ backgroundColor: card.accent }}
      />
      <Tick item={item} onToggle={onToggle} pendingId={pendingId} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3
            className={cn(
              'min-w-0 text-sm leading-snug font-medium break-words',
              card.isDone ? 'text-fg-subtle line-through decoration-fg-subtle' : 'text-fg',
            )}
          >
            <TitleLink item={item} />
          </h3>
          {card.isDone ? null : <Flags item={item} withCounts="none" />}
        </div>
        <p className="mt-0.5 truncate text-xs text-fg-muted" title={meta}>
          {meta}
          {/* On a phone the right-hand column is gone: its facts join this line. */}
          <span className="sm:hidden">
            {' · '}
            {item.kind}
            {item.minutes > 0 ? ` · ${formatMinutes(item.minutes)}` : ''}
          </span>
        </p>
        {card.subtasks.length > 0 && !card.isDone ? (
          <ul className="mt-1.5 space-y-1">
            {card.subtasks.map((step) => (
              <li key={step.id} className="flex items-center gap-2">
                <CheckButton
                  checked={step.isDone}
                  onToggle={() => onToggle(step.id)}
                  busy={pendingId === step.id}
                  size="sm"
                  label={`"${step.title}" adımını ${step.isDone ? 'geri al' : 'tamamla'}`}
                  className="relative z-10 size-4 [&_svg]:size-2.5"
                />
                <span className={cn('min-w-0 flex-1 truncate text-[13px]', step.isDone ? 'text-fg-subtle line-through' : 'text-fg-muted')}>
                  {step.title}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="hidden shrink-0 items-start gap-2 pt-0.5 text-xs text-fg-muted sm:flex">
        {card.isDone ? null : (
          <>
            {card.subtaskProgress ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <ListChecks className="size-3.5" aria-hidden />
                {card.subtaskProgress}
              </span>
            ) : null}
            {card.progressLabel ? <span className="tabular-nums">{card.progressLabel}</span> : null}
          </>
        )}
        <span className="w-20 truncate text-right">{item.kind}</span>
        <span className="w-16 text-right tabular-nums">{item.minutes > 0 ? formatMinutes(item.minutes) : ''}</span>
      </div>
    </div>
  );
});
