import type { MasProjectPage } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Switch } from '@shared/ui';
import { Clock, Zap } from 'lucide-react';
import { useId } from 'react';
import { dateOfChoice, dayChoiceOf, type DayChoice, MINUTE_CHOICES, type MilestoneOption } from '../domain/mas-task-form';
import type { MasTaskFormController } from '../model/useMasTaskForm';

const inputClass =
  'h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg shadow-soft transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none';

export { ChecklistEditor, PriorityChoices, ProjectSelect } from '@entities/mas';

const chip = (selected: boolean) =>
  cn(
    'h-8 rounded-full border px-3 text-[13px] font-medium transition-colors',
    selected ? 'border-primary bg-primary-muted text-primary neon-ring' : 'border-border text-fg-muted hover:border-border-strong hover:text-fg',
  );

/** Which page of the project the task belongs to, or none. */
export function PageSelect({
  pages,
  value,
  onChange,
  className,
}: {
  pages: readonly MasProjectPage[];
  value: string | null;
  onChange: (pageId: string | null) => void;
  className?: string;
}) {
  return (
    <select aria-label="Sayfa" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} className={cn(inputClass, className)}>
      <option value="">Sayfa yok (projenin geneli)</option>
      {pages.map((page) => (
        <option key={page.id} value={page.id}>
          {page.title}
          {page.status === 'done' ? ' ✓' : ''}
        </option>
      ))}
    </select>
  );
}

/** "Haftalık hedef (W…)": the weekly milestone the task serves, grouped by monthly goal. */
export function MilestoneSelect({
  milestones,
  value,
  onChange,
  className,
}: {
  milestones: readonly MilestoneOption[];
  value: string | null;
  onChange: (milestone: MilestoneOption | null) => void;
  className?: string;
}) {
  if (milestones.length === 0 && value === null) return null;
  const groups: { goalId: string; label: string; items: MilestoneOption[] }[] = [];
  for (const milestone of milestones) {
    const group = groups.find((one) => one.goalId === milestone.goalId);
    if (group) group.items.push(milestone);
    else groups.push({ goalId: milestone.goalId, label: `${milestone.goalHandle ? `${milestone.goalHandle} · ` : ''}${milestone.goalTitle}`, items: [milestone] });
  }
  const known = value === null || milestones.some((milestone) => milestone.id === value);
  return (
    <select
      aria-label="Haftalık hedef"
      value={value ?? ''}
      onChange={(event) => onChange(milestones.find((milestone) => milestone.id === event.target.value) ?? null)}
      className={cn(inputClass, value !== null && 'border-primary/60 text-primary', className)}
    >
      <option value="">Haftalık hedef (W…) yok</option>
      {known ? null : <option value={value ?? ''}>Bağlı olduğu hafta</option>}
      {groups.map((group) => (
        <optgroup key={group.goalId} label={group.label}>
          {group.items.map((milestone) => (
            <option key={milestone.id} value={milestone.id}>
              {milestone.handle ? `${milestone.handle} · ` : ''}
              {milestone.weekNumber}. hafta — {milestone.title}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export function DayChoices({ controller }: { controller: MasTaskFormController }) {
  const { form, today, patch } = controller;
  const choice: DayChoice = dayChoiceOf(form.scheduledDate, today);
  const options: { value: Exclude<DayChoice, 'other'>; label: string }[] = [
    { value: 'today', label: 'Bugün' },
    { value: 'tomorrow', label: 'Yarın' },
    { value: 'none', label: form.projectId ? 'Havuz (günsüz)' : 'Günsüz' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Gün">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={choice === option.value}
          className={chip(choice === option.value)}
          onClick={() => patch({ scheduledDate: dateOfChoice(option.value, today) })}
        >
          {option.label}
        </button>
      ))}
      <input
        type="date"
        aria-label="Başka bir gün"
        value={form.scheduledDate ?? ''}
        min={today}
        onChange={(event) => patch({ scheduledDate: event.target.value || null })}
        className={cn(inputClass, 'h-8 w-[9.5rem]', choice === 'other' && 'border-primary text-primary')}
      />
    </div>
  );
}

export function MinuteChoices({ controller }: { controller: MasTaskFormController }) {
  const { form, patch } = controller;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tahmini süre">
      {MINUTE_CHOICES.map((minutes) => (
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
        className={cn(inputClass, 'h-8 w-20 tabular-nums')}
      />
    </div>
  );
}

/** "Akademik kapasiteden düş": deep work takes study time; a routine job never does. */
export function CapacitySwitch({ controller, compact = false }: { controller: MasTaskFormController; compact?: boolean }) {
  const labelId = useId();
  const { form, setConsumes } = controller;
  return (
    <div className="flex items-center gap-2.5">
      <Switch checked={form.consumesCapacity} onChange={setConsumes} labelledBy={labelId} />
      <span id={labelId} className="flex items-center gap-1.5 text-[13px] text-fg">
        <Zap className={cn('size-3.5', form.consumesCapacity ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
        Akademik kapasiteden düş
        {compact ? null : (
          <span className="text-fg-muted">— {form.consumesCapacity ? 'derin iş, çalışma süresinden yer tutar' : 'rutin iş, planı etkilemez'}</span>
        )}
      </span>
    </div>
  );
}

/** Günüm: the time of day the task is planned for, or none ("saatsiz"). */
export function TimeField({ controller }: { controller: MasTaskFormController }) {
  const { form, patch } = controller;
  const disabled = form.scheduledDate === null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Clock className="size-4 text-fg-subtle" aria-hidden />
      <input
        type="time"
        aria-label="Saat"
        step={300}
        value={form.startTime}
        disabled={disabled}
        onChange={(event) => patch({ startTime: event.target.value })}
        className={cn(inputClass, 'h-8 w-28 tabular-nums', form.startTime && 'border-primary text-primary', disabled && 'opacity-50')}
      />
      {form.startTime ? (
        <button type="button" className={chip(false)} onClick={() => patch({ startTime: '' })}>
          Saatsiz
        </button>
      ) : null}
      {disabled ? <span className="text-xs text-fg-subtle">Saat için önce bir gün seç.</span> : null}
    </div>
  );
}

