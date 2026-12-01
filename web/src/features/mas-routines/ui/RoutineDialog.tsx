import { ChecklistEditor, PriorityChoices, ProjectSelect, type MasProject, type MasRoutine } from '@entities/mas';
import { confirmAction } from '@shared/lib/confirm';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Button, Dialog, Switch, TextArea, TextField } from '@shared/ui';
import { Trash2, Zap } from 'lucide-react';
import { useId } from 'react';
import { WEEKDAY_CHOICES, WEEKDAY_PRESETS } from '../domain/routine-form';
import { useRoutineForm } from '../model/useRoutineForm';

const MINUTES = [10, 15, 30, 45, 60, 90] as const;

const chip = (selected: boolean) =>
  cn(
    'h-8 rounded-full border px-3 text-[13px] font-medium transition-colors',
    selected ? 'border-primary bg-primary-muted text-primary neon-ring' : 'border-border text-fg-muted hover:border-border-strong hover:text-fg',
  );

const inputClass =
  'h-8 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg shadow-soft transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none';

interface RoutineDialogProps {
  open: boolean;
  onClose: () => void;
  projects: readonly MasProject[];
  /** The routine to edit; null adds a new one. */
  routine: MasRoutine | null;
}

/** A routine: what, which days, what time, how long — written into each of its days as a task. */
export function RoutineDialog({ open, onClose, projects, routine }: RoutineDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={routine ? 'Rutini düzenle' : 'Yeni rutin'} size="md">
      {open ? <RoutineDialogBody key={routine?.id ?? 'new'} onClose={onClose} projects={projects} routine={routine} /> : null}
    </Dialog>
  );
}

function RoutineDialogBody({ onClose, projects, routine }: Omit<RoutineDialogProps, 'open'>) {
  const controller = useRoutineForm({ routine, onDone: onClose });
  const { form, error, patch, setProject, setConsumes, toggleDay, submit, deleteRoutine, isEditing } = controller;
  const capacityId = useId();
  const activeId = useId();
  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <TextField label="Rutin" value={form.title} onChange={(event) => patch({ title: event.target.value })} maxLength={200} data-autofocus error={error} placeholder="Sabah koşusu, ilaç, kitap okuma…" />
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Günler</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Günler">
          {WEEKDAY_CHOICES.map(({ day, short }) => (
            <button key={day} type="button" aria-pressed={form.weekdays.includes(day)} className={chip(form.weekdays.includes(day))} onClick={() => toggleDay(day)}>
              {short}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAY_PRESETS.map((preset) => (
            <button key={preset.label} type="button" className="text-xs text-fg-muted underline-offset-2 hover:text-primary hover:underline" onClick={() => patch({ weekdays: preset.days })}>
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Saat (isteğe bağlı)</p>
          <input type="time" aria-label="Saat" step={300} value={form.startTime} onChange={(event) => patch({ startTime: event.target.value })} className={cn(inputClass, 'w-32 tabular-nums')} />
        </div>
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Süre</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Süre">
            {MINUTES.map((minutes) => (
              <button key={minutes} type="button" aria-pressed={form.minutes === minutes} className={chip(form.minutes === minutes)} onClick={() => patch({ minutes })}>
                {formatMinutes(minutes)}
              </button>
            ))}
            <input
              type="number"
              aria-label="Dakika"
              min={5}
              max={480}
              step={5}
              value={form.minutes}
              onChange={(event) => patch({ minutes: Number(event.target.value) || 0 })}
              className={cn(inputClass, 'w-20 tabular-nums')}
            />
          </div>
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Proje</p>
        <ProjectSelect projects={projects} value={form.projectId} onChange={setProject} className="w-full" />
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Öncelik</p>
        <PriorityChoices value={form.priority} onChange={(priority) => patch({ priority })} />
      </div>
      <div className="flex items-center gap-2.5">
        <Switch checked={form.consumesCapacity} onChange={setConsumes} labelledBy={capacityId} />
        <span id={capacityId} className="flex items-center gap-1.5 text-[13px] text-fg">
          <Zap className={cn('size-3.5', form.consumesCapacity ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
          Akademik kapasiteden düş
        </span>
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Her günün adımları</p>
        <ChecklistEditor items={form.checklist} onChange={(checklist) => patch({ checklist })} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Başlangıç" type="date" value={form.startsOn} onChange={(event) => event.target.value && patch({ startsOn: event.target.value })} />
        <TextField label="Bitiş (isteğe bağlı)" type="date" value={form.endsOn ?? ''} min={form.startsOn} onChange={(event) => patch({ endsOn: event.target.value || null })} />
      </div>
      <TextArea label="Not" value={form.note} onChange={(event) => patch({ note: event.target.value })} rows={2} maxLength={2000} />
      {isEditing ? (
        <div className="flex items-center gap-2.5">
          <Switch checked={form.active} onChange={(active) => patch({ active })} labelledBy={activeId} />
          <span id={activeId} className="text-[13px] text-fg">
            {form.active ? 'Etkin: günlerine görev yazılır' : 'Duraklatıldı: bugünden sonraki açık günleri kalkar'}
          </span>
        </div>
      ) : null}
      <p className="text-xs text-fg-muted">
        Rutin, geldiği her gün için önümüzdeki iki haftaya sıradan bir görev yazar. Değiştirdiğinde bugünden sonraki açık günleri de değişir; elle başka güne taşıdığın gün yerinde kalır.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {isEditing ? (
          <Button
            variant="danger-soft"
            icon={Trash2}
            onClick={async () => {
              const ok = await confirmAction({
                title: 'Rutin silinsin mi?',
                message: `"${form.title}" ve bugünden sonraki açık günleri silinir; bitirdiğin günler kalır.`,
                confirmLabel: 'Sil',
                tone: 'danger',
              });
              if (ok) deleteRoutine();
            }}
          >
            Sil
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button type="submit">{isEditing ? 'Kaydet' : 'Ekle'}</Button>
        </div>
      </div>
    </form>
  );
}
