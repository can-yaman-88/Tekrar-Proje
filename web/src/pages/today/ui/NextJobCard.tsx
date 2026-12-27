import { isMixedSet, type Task, type TaskCardModel } from '@entities/task';
import { useTaskTimer } from '@features/task-timer';
import { cardReviewPath, taskPath } from '@shared/config';
import { formatMinutes } from '@shared/lib/date';
import { Button, buttonStyles, Card } from '@shared/ui';
import { Check, Pause, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { TodayCards } from '../model/useTodayCards';

function JobFrame({ label, accent, course, title, facts, children }: { label: string; accent: string; course: string; title: string; facts: ReactNode; children: ReactNode }) {
  return (
    <Card aria-label={label} className="relative overflow-hidden">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: accent }} />
      <div className="space-y-4 p-4 pl-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-fg-muted">{label}</p>
          <h2 className="text-xl font-semibold text-fg">{title}</h2>
          <p className="text-sm text-fg-muted">{course}</p>
          <p className="text-sm text-fg-muted">{facts}</p>
        </div>
        {children}
      </div>
    </Card>
  );
}

/**
 * The one job to do now, with one big button. "Başla" starts the clock; while
 * it runs the same place holds the time and "Bitirdim".
 */
export function NextJobCard({ card, task, onToggle, isPending }: { card: TaskCardModel; task: Task; onToggle: (taskId: string) => void; isPending: boolean }) {
  const timer = useTaskTimer(task);
  const finish = () => {
    timer.onStop();
    // A mixed set is finished by its scores; a task with steps, one step at a time.
    const isStep = !isMixedSet(task) && card.subtasks.some((step) => step.id === timer.target);
    onToggle(isStep ? timer.target : task.id);
  };

  return (
    <JobFrame
      label={timer.isRunning ? 'Şimdi çalışıyorsun' : 'Sıradaki iş'}
      accent={card.accent}
      course={card.subtitle}
      title={card.title}
      facts={
        <>
          {[card.minutes ? `Yaklaşık ${formatMinutes(card.minutes)}` : null, timer.stepTitle ? `Adım: ${timer.stepTitle}` : null, timer.hasTime && !timer.isRunning ? `${timer.totalLabel} çalıştın` : null]
            .filter(Boolean)
            .join(' · ')}
          {card.isOverdue ? <span className="text-warning"> · {card.dueLabel}</span> : null}
        </>
      }
    >
      {timer.isRunning ? (
        <div className="space-y-4">
          <p role="timer" aria-label={`Geçen süre ${timer.elapsedLabel}`} className="text-2xl font-semibold text-fg tabular-nums">
            {timer.elapsedLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" icon={Check} className="min-w-40 flex-1 sm:flex-none" loading={timer.isBusy || isPending} onClick={finish}>
              Bitirdim
            </Button>
            <Button size="lg" variant="secondary" icon={Pause} disabled={timer.isBusy} onClick={timer.onStop}>
              Ara ver
            </Button>
            <Link to={taskPath(task.id)} className={buttonStyles({ size: 'lg', variant: 'ghost' })}>
              Görevi aç
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="lg" icon={Play} className="min-w-48 flex-1 sm:flex-none" loading={timer.isBusy} onClick={timer.onStart}>
              {timer.hasTime ? 'Devam et' : 'Başla'}
            </Button>
            <Link to={taskPath(task.id)} className={buttonStyles({ size: 'lg', variant: 'ghost' })}>
              Görevi aç
            </Link>
          </div>
          {timer.runningElsewhere ? <p className="text-xs text-fg-muted">Başka bir görevin sayacı açık. Buna başlarsan o durur, süresi kaydedilir.</p> : null}
        </div>
      )}
    </JobFrame>
  );
}

/** With the tasks done, the day's flashcards are the next job. */
export function NextCardsCard({ cards }: { cards: TodayCards }) {
  return (
    <JobFrame label="Sıradaki iş" accent="var(--border-strong)" course="Kart tekrarı" title={`${cards.count} kart`} facts={`Yaklaşık ${formatMinutes(cards.minutes)} · ${cards.detail}`}>
      <Link to={cardReviewPath({ from: 'today' })} className={buttonStyles({ size: 'lg' })}>
        <Play className="size-4" aria-hidden />
        Başla
      </Link>
    </JobFrame>
  );
}
