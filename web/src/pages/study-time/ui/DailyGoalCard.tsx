import { formatMinutes } from '@shared/lib/date';
import { Badge, Button, Card, CardBody, Dialog, ProgressBar, TextField } from '@shared/ui';
import { Target } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { MAX_GOAL_MINUTES, MIN_GOAL_MINUTES } from '../model/stats';

const GOAL_PRESETS = [60, 90, 120, 180, 240] as const;

export interface DailyGoalCardProps {
  todayMinutes: number;
  goalMinutes: number | null;
  onSave: (minutes: number | null) => void;
}

/** Today's study time against a browser-local daily minute target. */
export function DailyGoalCard({ todayMinutes, goalMinutes, onSave }: DailyGoalCardProps) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const openDialog = () => {
    setDraft(String(goalMinutes ?? 120));
    setError(null);
    setOpen(true);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = Number(draft.trim());
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < MIN_GOAL_MINUTES || parsed > MAX_GOAL_MINUTES) {
      setError(`${MIN_GOAL_MINUTES} ile ${MAX_GOAL_MINUTES} arasında bir tam sayı gir.`);
      return;
    }
    onSave(parsed);
    setOpen(false);
  };

  const ratio = goalMinutes ? todayMinutes / goalMinutes : 0;
  const percent = goalMinutes ? Math.round(ratio * 100) : 0;
  const reached = goalMinutes !== null && todayMinutes >= goalMinutes;
  const remaining = goalMinutes !== null ? Math.max(0, goalMinutes - todayMinutes) : 0;

  return (
    <>
      <Card>
        <CardBody className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
                <Target className="size-4" aria-hidden />
              </span>
              <h2 className="text-sm font-semibold text-fg">Günlük hedef</h2>
              {reached ? <Badge tone="success">Hedefe ulaştın</Badge> : null}
            </div>

            {goalMinutes !== null ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="text-fg tabular-nums">
                    <span className="font-semibold">{formatMinutes(todayMinutes)}</span>
                    <span className="text-fg-muted"> / {formatMinutes(goalMinutes)}</span>
                  </span>
                  <span className="text-xs text-fg-muted tabular-nums">
                    {reached ? `%${percent}` : `%${percent} · ${formatMinutes(remaining)} kaldı`}
                  </span>
                </div>
                <ProgressBar
                  value={ratio}
                  tone={reached ? 'success' : 'primary'}
                  label={`Günlük hedef: ${formatMinutes(todayMinutes)} / ${formatMinutes(goalMinutes)}`}
                />
              </>
            ) : (
              <p className="text-sm text-fg-muted">
                Bugün <span className="font-medium text-fg tabular-nums">{formatMinutes(todayMinutes)}</span> çalıştın.
                Günlük bir süre hedefi koyarak gün içi ilerlemeni takip edebilirsin.
              </p>
            )}
          </div>

          <div className="shrink-0">
            <Button size="sm" variant="secondary" onClick={openDialog}>
              {goalMinutes === null ? 'Hedef koy' : 'Hedefi değiştir'}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Günlük çalışma hedefi"
        description="Hedef yalnızca bu tarayıcıda saklanır."
        size="sm"
        footer={
          <>
            {goalMinutes !== null ? (
              <Button
                variant="ghost"
                size="sm"
                className="mr-auto"
                onClick={() => {
                  onSave(null);
                  setOpen(false);
                }}
              >
                Hedefi kaldır
              </Button>
            ) : null}
            <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button type="submit" form={formId} size="sm">
              Kaydet
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {GOAL_PRESETS.map((minutes) => {
              const active = Number(draft) === minutes;
              return (
                <Button
                  key={minutes}
                  type="button"
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={() => {
                    setDraft(String(minutes));
                    setError(null);
                  }}
                >
                  {formatMinutes(minutes)}
                </Button>
              );
            })}
          </div>
          <TextField
            type="number"
            inputMode="numeric"
            min={MIN_GOAL_MINUTES}
            max={MAX_GOAL_MINUTES}
            step={5}
            label="Dakika"
            hint="Örneğin 120 dk (2 sa) veya 180 dk (3 sa)."
            error={error}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error) setError(null);
            }}
            autoFocus
          />
        </form>
      </Dialog>
    </>
  );
}
