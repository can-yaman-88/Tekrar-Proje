import { cn } from '@shared/lib/cn';
import { CheckButton, ProgressBar } from '@shared/ui';
import { Flag, ListChecks, Paperclip, Pin } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { TaskCardModel } from '../model/task.view-model';

export interface TaskCardProps {
  model: TaskCardModel;
  /** Where the card leads: the task's own page. */
  to: string;
  onToggle?: (taskId: string) => void;
  /** The task (or step) whose change is on its way. */
  pendingId?: string | null;
}

function Chip({ tone = 'neutral', children }: { tone?: 'neutral' | 'warning' | 'danger' | 'primary'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium whitespace-nowrap',
        tone === 'warning' && 'bg-warning-muted text-warning',
        tone === 'danger' && 'bg-danger-muted text-danger',
        tone === 'primary' && 'bg-primary-muted text-primary',
        tone === 'neutral' && 'bg-surface-muted text-fg-muted',
      )}
    >
      {children}
    </span>
  );
}

/**
 * A task on the board. The whole card leads to the task (its title is the
 * link, stretched over the card); the tick and the steps' ticks sit above
 * that link so they stay their own controls.
 */
export const TaskCard = memo(function TaskCard({
  model,
  to,
  onToggle,
  pendingId = null,
}: TaskCardProps) {
  return (
    <article
      className={cn(
        'group relative flex gap-3 rounded-xl border bg-surface shadow-soft transition-colors hover:border-border-strong',
        'focus-within:border-primary/50 p-3.5 pl-4',
        model.isOverdue ? 'border-warning/40' : 'border-border',
        model.isUrgent && 'border-danger/40',
      )}
    >
      <span
        aria-hidden
        className="absolute top-3 bottom-3 left-0 w-1 rounded-r-full"
        style={{ backgroundColor: model.accent }}
      />
      {onToggle ? (
        <CheckButton
          checked={model.isDone}
          onToggle={() => onToggle(model.id)}
          busy={pendingId === model.id}
          size="md"
          label={`"${model.title}" görevini ${model.isDone ? 'geri al' : 'tamamla'}`}
          className="relative z-10 mt-0.5"
        />
      ) : null}

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="min-w-0">
          <p className="truncate text-xs text-fg-muted">{model.subtitle}</p>
          <h3
            className={cn(
              'text-[15px] leading-snug font-medium text-fg',
              model.isDone && 'text-fg-muted line-through decoration-fg-subtle',
            )}
          >
            <Link
              to={to}
              className="outline-none after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-primary"
            >
              {model.title}
            </Link>
          </h3>
        </div>

        <div className="flex flex-wrap gap-1">
          {model.isPinned ? (
            <Chip tone="primary">
              <Pin className="size-3" aria-hidden />
              Sabit
            </Chip>
          ) : null}
          {model.isUrgent ? (
            <Chip tone="danger">
              <Flag className="size-3" aria-hidden />
              Acil
            </Chip>
          ) : null}
          <Chip tone={model.isOverdue ? 'warning' : 'neutral'}>{model.dueLabel}</Chip>
          {model.isFailed ? <Chip tone="danger">Tekrar denenmeli</Chip> : null}
          {model.subtaskProgress ? (
            <Chip>
              <ListChecks className="size-3" aria-hidden />
              {model.subtaskProgress} adım
            </Chip>
          ) : null}
          {model.meta.map((item) => (
            <Chip key={item}>{item}</Chip>
          ))}
          {model.attachmentCount > 0 ? (
            <Chip>
              <Paperclip className="size-3" aria-hidden />
              <span aria-label={`${model.attachmentCount} ek`}>{model.attachmentCount}</span>
            </Chip>
          ) : null}
        </div>

        {model.subtasks.length > 0 ? (
          <ul className="space-y-1 pt-0.5">
            {model.subtasks.map((step) => (
              <li key={step.id} className="flex items-center gap-2">
                {onToggle ? (
                  <CheckButton
                    checked={step.isDone}
                    onToggle={() => onToggle(step.id)}
                    busy={pendingId === step.id}
                    size="sm"
                    label={`"${step.title}" adımını ${step.isDone ? 'geri al' : 'tamamla'}`}
                    className="relative z-10"
                  />
                ) : null}
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-[13px]',
                    step.isToday ? 'text-fg' : 'text-fg-muted',
                    step.isDone && 'text-fg-muted line-through',
                  )}
                >
                  {step.title}
                </span>
                {step.dueLabel ? <span className="shrink-0 text-xs text-fg-subtle">{step.dueLabel}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {model.quotaLabel ? <Chip tone="primary">{model.quotaLabel}</Chip> : null}

        {model.progressLabel ? (
          <div className="flex items-center gap-2.5">
            <ProgressBar
              value={model.progress}
              tone={model.isDone ? 'success' : 'primary'}
              label={`${model.progressLabel} — ilerleme`}
              className="flex-1"
            />
            <span className="shrink-0 text-xs text-fg-muted tabular-nums">{model.progressLabel}</span>
          </div>
        ) : null}
      </div>
    </article>
  );
});
