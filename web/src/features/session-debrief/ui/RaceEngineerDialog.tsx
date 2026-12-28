import { DEBRIEF_CAUSE_LABEL } from '@contracts/session-coach.contract';
import type { PendingDebrief } from '@entities/session-coach';
import { cn } from '@shared/lib/cn';
import { Badge, Button, Dialog, ToggleChip } from '@shared/ui';
import { Check, CircleDashed, Flag, LoaderCircle, Sparkles } from 'lucide-react';
import { useId } from 'react';
import { useRaceEngineer } from '../model/useRaceEngineer';
import type { RecordDebriefVariables } from '../model/useRecordDebrief';

export interface RaceEngineerDialogProps {
  pending: PendingDebrief;
  /** Writes the note (the host owns the write, so it outlives this card). */
  onSave: (note: RecordDebriefVariables) => void;
  /**
   * The student says the work is done: tick it. Null when it cannot be ticked
   * from here (a mixed set is scored on its page).
   */
  onComplete: (() => void) | null;
  /** Atla, or done with the card. */
  onClose: () => void;
}

const HINT_TONE = {
  book: 'text-primary',
  note: 'text-fg-muted',
  vague: 'text-warning',
  topic_full: 'text-warning',
  session_cause: 'text-fg-muted',
  chip_only: 'text-fg-muted',
  empty: 'text-fg-muted',
} as const;

/**
 * Yarış Mühendisi: right after the clock stops on a session that overran or
 * was left half done. The student names what slowed them down — a chip, one
 * line of their own words, or "Atla". Nobody diagnoses it for them.
 */
export function RaceEngineerDialog({ pending, onSave, onComplete, onClose }: RaceEngineerDialogProps) {
  const engineer = useRaceEngineer(pending);
  const inputId = useId();
  const hintId = useId();

  const save = () => {
    const note = engineer.toSave();
    if (!note) return;
    onSave(note);
    onClose();
  };
  const complete = () => {
    onComplete?.();
    engineer.markCompleted();
  };

  const header = (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-semibold text-fg tabular-nums">{engineer.headline}</span>
      <span>
        {pending.title}
        {pending.groupTitle ? ` · ${pending.groupTitle}` : ''}
      </span>
      <Badge tone="neutral">{engineer.stepLabel}</Badge>
    </span>
  );

  if (engineer.phase === 'check') {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Yarış Mühendisi"
        description={header}
        size="sm"
        footer={
          <Button variant="ghost" onClick={onClose}>
            Atla
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-fg">Sayacı durdurdun; bu iş henüz tamamlanmış görünmüyor. Bitti mi, yarıda mı kaldı?</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {onComplete && !engineer.isDone ? (
              <Button
                icon={Check}
                className="flex-1"
                data-autofocus
                onClick={() => {
                  complete();
                  onClose();
                }}
              >
                Bitti, tamamlandı say
              </Button>
            ) : null}
            <Button variant="secondary" icon={CircleDashed} className="flex-1" onClick={engineer.onUnfinished}>
              Yarıda kaldı
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Yarış Mühendisi"
      description={header}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="mr-auto">
            Atla
          </Button>
          {onComplete && !engineer.isDone && pending.trigger !== 'overrun' ? (
            <Button variant="secondary" icon={Check} onClick={complete} title="Görevi tamamlandı olarak işaretler; notun yine kaydedilir">
              Görevi tamamla
            </Button>
          ) : null}
          <Button icon={Flag} disabled={!engineer.canSave} onClick={save}>
            {engineer.saveLabel}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="space-y-2">
          <p className="flex items-start gap-2 text-sm leading-snug font-medium text-fg" aria-live="polite">
            {engineer.isModelQuestion ? <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Konuya özel soru" /> : null}
            <span>{engineer.question}</span>
          </p>
          {engineer.isAsking ? (
            <p className="inline-flex items-center gap-2 text-xs text-fg-muted">
              <LoaderCircle className="size-3 animate-spin" aria-hidden />
              Konuna özel bir soru hazırlanıyor…
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Seni ne yavaşlattı?">
          {engineer.chips.map((cause) => (
            <ToggleChip key={cause} selected={engineer.cause === cause} onClick={() => engineer.onPickCause(cause)}>
              {DEBRIEF_CAUSE_LABEL[cause]}
            </ToggleChip>
          ))}
        </div>

        <div className="space-y-2">
          <label htmlFor={inputId} className="text-xs font-medium text-fg-muted">
            Sıcağı sıcağına, kendi cümlenle
          </label>
          <input
            id={inputId}
            data-autofocus
            value={engineer.text}
            onChange={(event) => engineer.onChangeText(event.target.value)}
            maxLength={300}
            autoComplete="off"
            aria-describedby={hintId}
            placeholder="örn. Verimde sıcaklıkları Kelvin’e çevirmeyi unuttum"
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg placeholder:text-fg-muted focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
          />
          <p id={hintId} className={cn('text-xs', HINT_TONE[engineer.hint])}>
            {engineer.hintText}
          </p>
        </div>
      </form>
    </Dialog>
  );
}
