import type { SetupStepView } from '@domain/setup-guide';
import { guidePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, Button, buttonStyles, Card, CardHeader, Page, ProgressBar, Skeleton } from '@shared/ui';
import { ArrowRight, CircleCheck, CircleHelp, ListChecks, SkipForward, Undo2 } from 'lucide-react';
import { Link } from 'react-router';
import { LOOP, STEP_ACTIONS, useSetupPage } from '../model/useSetupPage';

/**
 * Kurulum: the first steps, each ticked by what the student does in the app,
 * and how the app works in five words. On the menu and on Bugün until every
 * step is done or skipped, or the student closes the list.
 */
export function SetupPage() {
  const vm = useSetupPage();
  const progress = vm.progress;

  return (
    <Page
      title="Kurulum"
      description="Uygulamayı kendine göre kurmanın kısa yolu. Adımlar sen yaptıkça kendiliğinden işaretlenir."
      width="narrow"
      actions={
        <Link to={guidePath()} className={buttonStyles({ variant: 'secondary', size: 'sm' })} title="Uygulamayla ilgili ne sorarsan">
          <CircleHelp className="size-3.5" aria-hidden />
          Rehber’e sor
        </Link>
      }
    >
      <div className="space-y-6">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Uygulama nasıl işler">
          {LOOP.map((stage, index) => (
            <li key={stage.title} className="rounded-xl border border-border bg-surface px-3 py-2.5 shadow-soft">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary-muted text-[11px] text-primary tabular-nums">
                  {index + 1}
                </span>
                {stage.title}
              </p>
              <p className="mt-1 text-xs text-fg-muted">{stage.text}</p>
            </li>
          ))}
        </ol>

        <Card>
          <CardHeader
            icon={ListChecks}
            title="İlk adımlar"
            description={
              progress
                ? progress.complete
                  ? 'Hepsi tamam. Bu liste artık menüde ve Bugün’de görünmez.'
                  : `${progress.total} adımdan ${progress.finished} tanesi bitti.`
                : 'Okunuyor…'
            }
            actions={
              vm.state && progress && !progress.complete ? (
                vm.state.closedAt === null ? (
                  <Button size="sm" variant="ghost" onClick={vm.close} disabled={vm.isSaving}>
                    Listeyi kapat
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={vm.reopen} disabled={vm.isSaving}>
                    Menüye geri getir
                  </Button>
                )
              ) : null
            }
          />
          <div className="space-y-4 px-5 pb-5">
            {progress ? (
              <ProgressBar
                value={progress.total === 0 ? 0 : progress.finished / progress.total}
                tone={progress.complete ? 'success' : 'primary'}
                label={`${progress.total} adımdan ${progress.finished} tanesi bitti`}
                className="h-2"
              />
            ) : null}
            {vm.state?.closedAt !== null && progress && !progress.complete ? (
              <p className="text-[13px] text-fg-muted">Listeyi kapattın; menüde ve Bugün’de görünmüyor. Bu sayfaya Ayarlar’daki hesap kartından da ulaşırsın.</p>
            ) : null}
            {progress === null ? (
              <div className="space-y-2">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : (
              <ol className="space-y-2">
                {progress.steps.map((step, index) => (
                  <StepRow
                    key={step.id}
                    step={step}
                    index={index}
                    isNext={progress.next?.id === step.id}
                    busy={vm.isSaving}
                    onSkip={() => vm.skip(step.id)}
                    onUnskip={() => vm.unskip(step.id)}
                  />
                ))}
              </ol>
            )}
          </div>
        </Card>

      </div>
    </Page>
  );
}

interface StepRowProps {
  step: SetupStepView;
  index: number;
  isNext: boolean;
  busy: boolean;
  onSkip: () => void;
  onUnskip: () => void;
}

function StepRow({ step, index, isNext, busy, onSkip, onUnskip }: StepRowProps) {
  const action = STEP_ACTIONS[step.id];
  const done = step.status === 'done';
  const skipped = step.status === 'skipped';
  return (
    <li
      className={cn(
        'flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 sm:flex-nowrap',
        isNext ? 'border-primary/50 bg-primary/5' : 'border-border',
        (done || skipped) && 'bg-surface-muted/40',
      )}
      aria-current={isNext ? 'step' : undefined}
    >
      <span
        className={cn(
          'mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
          done ? 'bg-success-muted text-success' : skipped ? 'bg-surface-muted text-fg-subtle' : 'bg-primary-muted text-primary',
        )}
      >
        {done ? <CircleCheck className="size-4" aria-label="Tamam" /> : skipped ? <SkipForward className="size-3.5" aria-label="Atlandı" /> : index + 1}
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <p className={cn('text-sm font-medium', done || skipped ? 'text-fg-muted' : 'text-fg')}>
          {step.title}
          {done ? (
            <Badge tone="success" className="ml-2 align-middle">
              tamam
            </Badge>
          ) : skipped ? (
            <Badge className="ml-2 align-middle">atlandı</Badge>
          ) : null}
        </p>
        {done ? null : (
          <>
            <p className="mt-0.5 text-[13px] text-fg-muted">{step.why}</p>
            <p className="mt-1 text-xs text-fg-subtle">Nerede: {step.where}</p>
          </>
        )}
      </div>
      {done ? null : (
        <div className="flex shrink-0 items-center gap-1.5">
          {skipped ? (
            <Button size="sm" variant="ghost" icon={Undo2} onClick={onUnskip} disabled={busy}>
              Geri al
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={onSkip} disabled={busy}>
                {step.skipLabel}
              </Button>
              <Link to={action.to} className={buttonStyles({ variant: isNext ? 'primary' : 'secondary', size: 'sm' })}>
                {action.label}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </>
          )}
        </div>
      )}
    </li>
  );
}
