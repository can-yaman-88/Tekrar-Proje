import { formatMinutes } from '@shared/lib/date';
import { cn } from '@shared/lib/cn';
import { Plus } from 'lucide-react';
import type { MasTaskDefaults } from '../domain/mas-task-form';
import { MINUTE_CHOICES } from '../domain/mas-task-form';
import { useMasTaskForm } from '../model/useMasTaskForm';

/**
 * One line to drop a task into a project's pool (no day) or onto a page:
 * a title, a few minute chips, Enter. Deep work by default: it takes study
 * time only once it is pulled onto a day.
 */
export function MasCompactAdd({ defaults, placeholder = 'Havuza iş ekle…' }: { defaults: MasTaskDefaults; placeholder?: string }) {
  const controller = useMasTaskForm({ defaults });
  const { form, error, patch, submit } = controller;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
      className="space-y-1.5"
    >
      <div className="flex items-center gap-2">
        <input
          value={form.title}
          onChange={(event) => patch({ title: event.target.value })}
          placeholder={placeholder}
          maxLength={200}
          aria-label={placeholder}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background/70 px-3 font-mono text-[13px] text-fg placeholder:text-fg-subtle focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
        />
        <button
          type="submit"
          aria-label="Ekle"
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/60 text-primary hover:bg-primary-muted"
        >
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Tahmini süre">
        {MINUTE_CHOICES.slice(0, 6).map((minutes) => (
          <button
            key={minutes}
            type="button"
            aria-pressed={form.minutes === minutes}
            onClick={() => patch({ minutes })}
            className={cn(
              'h-6 rounded-full border px-2 font-mono text-[11px] transition-colors',
              form.minutes === minutes ? 'border-primary bg-primary-muted text-primary' : 'border-border text-fg-muted hover:text-fg',
            )}
          >
            {formatMinutes(minutes)}
          </button>
        ))}
      </div>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </form>
  );
}
