import { cn } from '@shared/lib/cn';
import { Button, Card, CardHeader, IconButton, ProgressBar, Skeleton } from '@shared/ui';
import { ListChecks, Maximize2, Play, Plus, Smartphone, Square, Timer, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useCockpit } from '../model/useCockpit';
import type { TaskTimerController } from '../model/useTaskTimer';
import { CockpitDialog } from './CockpitDialog';
import { TimerFullscreen } from './TimerFullscreen';

/** A group task's clock runs for one of its steps: which one. Switching while it runs saves the time so far. */
function StepPicker({ timer }: { timer: TaskTimerController }) {
  const id = useId();
  if (timer.targets.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="inline-flex items-center gap-2 text-xs font-medium text-fg-muted">
        <ListChecks className="size-3.5" aria-hidden />
        {timer.isRunning ? 'Sayaç bu adım için çalışıyor' : 'Hangi adım için?'}
      </label>
      <select
        id={id}
        value={timer.target}
        disabled={timer.isBusy}
        onChange={(event) => timer.onPickTarget(event.target.value)}
        className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm text-fg focus-visible:border-primary focus-visible:outline-none disabled:opacity-60"
      >
        {timer.targets.map((target) => (
          <option key={target.id} value={target.id}>
            {target.title}
            {target.isDone ? ' ✓' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

export function TaskTimerCard({ timer }: { timer: TaskTimerController }) {
  const customId = useId();
  const [fullscreen, setFullscreen] = useState(false);
  // Kokpit before the clock starts: for the card, or on the way to full screen.
  const [briefing, setBriefing] = useState<'card' | 'fullscreen' | null>(null);
  const cockpit = useCockpit(timer.briefingTarget, briefing !== null);
  // Full screen while the clock runs — or is being started for it.
  const showFullscreen = fullscreen && (timer.isRunning || timer.isBusy);

  const startNow = (mode: 'card' | 'fullscreen') => {
    timer.onStartFor(timer.target);
    if (mode === 'fullscreen') setFullscreen(true);
  };
  return (
    <Card>
      <CockpitDialog
        open={briefing !== null && !timer.isRunning}
        cockpit={cockpit}
        fullscreen={briefing === 'fullscreen'}
        busy={timer.isBusy}
        onStart={() => {
          if (briefing) startNow(briefing);
          setBriefing(null);
        }}
        onClose={() => setBriefing(null)}
      />
      {showFullscreen ? (
        <TimerFullscreen
          elapsedLabel={timer.elapsedLabel}
          title={timer.title}
          context={timer.context}
          focusNote={timer.focusNote}
          step={timer.stepTitle}
          steps={timer.targets}
          currentStep={timer.target}
          onSwitchStep={timer.onPickTarget}
          estimate={timer.estimate}
          busy={timer.isBusy}
          onStop={() => {
            timer.onStop();
            setFullscreen(false);
          }}
          onDiscard={timer.onDiscardRunning}
          onClose={() => setFullscreen(false)}
        />
      ) : null}
      <CardHeader
        icon={Timer}
        title="Çalışma süresi"
        description={timer.summary ?? 'Gerçek süre planın kapasiteni öğrenmesini sağlar.'}
        actions={
          timer.hasTime ? (
            <span className="text-lg font-semibold text-fg tabular-nums" aria-label={`Toplam ${timer.totalLabel}`}>
              {timer.totalLabel}
            </span>
          ) : null
        }
      />

      <div className="space-y-4 px-4 pb-4">
        {timer.estimate ? (
          <div className="space-y-2">
            <ProgressBar
              value={timer.estimate.ratio}
              tone={timer.estimate.isOver ? 'warning' : 'primary'}
              label="Tahmine göre ölçülen süre"
            />
            <p className={cn('text-xs', timer.estimate.isOver ? 'text-warning' : 'text-fg-muted')}>
              {timer.estimate.label}
            </p>
          </div>
        ) : null}

        {timer.isRunning ? (
          <div className="space-y-3 rounded-xl border border-primary/30 bg-primary-muted/50 p-4">
            <StepPicker timer={timer} />
            <p
              className="text-center font-mono text-2xl font-semibold tracking-tight text-fg tabular-nums"
              role="timer"
              aria-label={`Geçen süre ${timer.elapsedLabel}`}
            >
              {timer.elapsedLabel}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={Square} className="min-w-40 flex-1" loading={timer.isBusy} onClick={timer.onStop}>
                Bitir ve kaydet
              </Button>
              <Button variant="secondary" icon={Maximize2} onClick={() => setFullscreen(true)} title="Focus Timer gibi tam ekran">
                Tam ekran
              </Button>
            </div>
            <button
              type="button"
              disabled={timer.isRemoving}
              onClick={timer.onDiscardRunning}
              className="mx-auto block text-xs text-fg-muted hover:text-danger disabled:opacity-50"
            >
              Vazgeç — bu oturumu kaydetme
            </button>
          </div>
        ) : timer.isOpen ? (
          <div className="space-y-3">
            <StepPicker timer={timer} />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={Play} className="min-w-40 flex-1" loading={timer.isBusy} onClick={() => setBriefing('card')}>
                Zamanlayıcıyı başlat
              </Button>
              <Button variant="secondary" icon={Maximize2} disabled={timer.isBusy} onClick={() => setBriefing('fullscreen')}>
                Tam ekranda başlat
              </Button>
            </div>
            <button
              type="button"
              disabled={timer.isBusy}
              onClick={() => startNow('card')}
              title="Kokpit brifingini göstermeden sayacı hemen başlatır"
              className="text-xs text-fg-muted hover:text-primary disabled:opacity-50"
            >
              Brifingi atla, doğrudan başlat
            </button>
          </div>
        ) : (
          <p className="text-xs text-fg-muted">
            Görev kapandı. Görevden uzakta çalıştıysan süreyi aşağıdan elle ekleyebilirsin.
          </p>
        )}

        {timer.runningElsewhere ? (
          <p className="rounded-lg bg-warning-muted px-3 py-2 text-xs text-warning" role="status">
            Başka bir görevde sayaç açık. Buradan başlatırsan o oturum ölçtüğü süreyle kapatılır.
          </p>
        ) : null}

        {timer.isRunning ? null : (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted">Elle ekle{timer.stepTitle ? ` · ${timer.stepTitle}` : ''}</p>
            <div className="flex flex-wrap items-center gap-2">
              {timer.quickMinutes.map((minutes) => (
                <Button
                  key={minutes}
                  size="sm"
                  variant="secondary"
                  icon={Plus}
                  disabled={timer.isBusy}
                  onClick={() => timer.onLogMinutes(minutes)}
                  aria-label={`${minutes} dakika ekle`}
                >
                  {minutes} dk
                </Button>
              ))}
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  timer.custom.onSubmit();
                }}
              >
                <label className="sr-only" htmlFor={customId}>
                  Özel dakika
                </label>
                <input
                  id={customId}
                  inputMode="numeric"
                  placeholder="dk"
                  value={timer.custom.text}
                  onChange={(event) => timer.custom.onChange(event.target.value)}
                  className="h-8 w-16 rounded-md border border-border bg-surface px-2 text-sm tabular-nums focus-visible:border-primary focus-visible:outline-none"
                />
                <Button type="submit" size="sm" variant="ghost" disabled={!timer.custom.isValid || timer.isBusy}>
                  Ekle
                </Button>
              </form>
            </div>
          </div>
        )}

        {timer.isGroup && timer.stepTimes.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted">Adım adım</p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {timer.stepTimes.map((step) => (
                <li key={step.id} className={cn('flex items-center gap-3 px-3 py-2 text-sm', step.isRunning && 'bg-primary-muted/50')}>
                  {step.isRunning ? <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" aria-label="Sayaç bu adımda" /> : null}
                  <span className={cn('min-w-0 flex-1 truncate', step.isDone ? 'text-fg-muted line-through' : 'text-fg')}>
                    {step.title}
                  </span>
                  <span className="shrink-0 text-fg-muted tabular-nums">{step.minutesLabel}</span>
                  {timer.isOpen && !step.isRunning ? (
                    <IconButton
                      icon={Play}
                      size="sm"
                      label={timer.isRunning ? `Sayacı "${step.title}" adımına geçir` : `"${step.title}" için sayacı başlat`}
                      disabled={timer.isBusy}
                      onClick={() => {
                        // Switching while the clock runs is instant; a fresh start gets its briefing first.
                        if (timer.isRunning) timer.onStartStep(step.id);
                        else {
                          timer.onPickTarget(step.id);
                          setBriefing('card');
                        }
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {timer.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : timer.sessions.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted">Oturumlar</p>
            <ul className="space-y-0.5">
              {timer.sessions.map((session) => {
                const Icon = session.clock === 'focus_timer' ? Smartphone : Timer;
                return (
                  <li key={`${session.clock}-${session.id}`} className="group flex items-center gap-3 rounded-lg px-1 py-2">
                    <Icon className="size-4 shrink-0 text-fg-muted" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-fg">
                        {session.whenLabel} · <span className="tabular-nums">{session.minutesLabel}</span>
                      </p>
                      <p className="truncate text-xs text-fg-muted">{session.detail}</p>
                    </div>
                    <IconButton
                      icon={X}
                      size="sm"
                      label={`${session.whenLabel} oturumunu sil`}
                      disabled={timer.isRemoving}
                      onClick={() => timer.onDeleteSession(session)}
                      className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                    />
                  </li>
                );
              })}
            </ul>
            {timer.hiddenSessions > 0 ? (
              <button type="button" onClick={timer.onShowAll} className="text-xs font-medium text-primary hover:underline">
                Tümünü göster (+{timer.hiddenSessions})
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
