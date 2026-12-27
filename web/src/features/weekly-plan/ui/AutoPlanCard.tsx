import { useProfile, useSetAutoWeeklyPlan } from '@entities/profile';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { cn } from '@shared/lib/cn';
import { Card } from '@shared/ui';
import { CalendarClock } from 'lucide-react';

/** "Pazartesi sabahları kendiliğinden planla" — on or off, saved at once. */
export function AutoPlanCard() {
  const profile = useProfile();
  const setAuto = useSetAutoWeeklyPlan();
  const enabled = profile.data?.autoWeeklyPlan ?? false;

  return (
    <Card>
      <div className="flex items-start gap-3 px-5 py-4">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <CalendarClock className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p id="auto-plan-label" className="text-[15px] font-semibold text-fg">
            Otomatik haftalık plan
          </p>
          <p className="text-[13px] text-fg-muted">
            {enabled
              ? 'Pazartesi sabahları plan kendiliğinden kurulur ve kalıcı talimatlarına uyar. Dokunduğun görevler korunur; her plan geri alınabilir.'
              : 'Kapalı. Haftayı “Haftayı planla” düğmesiyle sen kurarsın: önizlemeyi görür, beğenirsen uygularsın.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="auto-plan-label"
          disabled={profile.isPending || setAuto.isPending}
          onClick={() =>
            setAuto.mutate(!enabled, {
              onError: (error) => showToast(`${describeError(error).message} Ayar geri alındı.`, 'danger'),
            })
          }
          className={cn(
            'relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60',
            enabled ? 'bg-primary' : 'bg-border-strong',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'inline-block size-5 rounded-full bg-surface shadow-soft transition-transform',
              enabled ? 'translate-x-5.5' : 'translate-x-0.5',
            )}
          />
        </button>
      </div>
    </Card>
  );
}
