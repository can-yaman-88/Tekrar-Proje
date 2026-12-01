import { MAS_CHECKLIST_MAX, MAS_CHECKLIST_TEXT_MAX, type MasChecklistItem, type MasPriority } from '@contracts/mas.contract';
import { PRIORITY_LABEL } from '@domain/mas-day';
import { cn } from '@shared/lib/cn';
import { Check, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { MasProject } from '../domain/mas';

// Fields every MAS form shares (a task, a routine): the project, the priority, the checklist.

const inputClass =
  'h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg shadow-soft transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none';

const chip = (selected: boolean) =>
  cn(
    'h-8 rounded-full border px-3 text-[13px] font-medium transition-colors',
    selected ? 'border-primary bg-primary-muted text-primary neon-ring' : 'border-border text-fg-muted hover:border-border-strong hover:text-fg',
  );

/** Which project, or none: an everyday job. */
export function ProjectSelect({
  projects,
  value,
  onChange,
  className,
}: {
  projects: readonly MasProject[];
  value: string | null;
  onChange: (projectId: string | null) => void;
  className?: string;
}) {
  return (
    <select aria-label="Proje" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} className={cn(inputClass, className)}>
      <option value="">Günlük iş (proje yok)</option>
      {projects
        .filter((project) => project.status !== 'completed' || project.id === value)
        .map((project) => (
          <option key={project.id} value={project.id}>
            {project.title}
          </option>
        ))}
    </select>
  );
}

const PRIORITIES: readonly MasPriority[] = [0, 1, 2, 3];

export function PriorityChoices({ value, onChange }: { value: MasPriority; onChange: (priority: MasPriority) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Öncelik">
      {PRIORITIES.map((priority) => (
        <button key={priority} type="button" aria-pressed={value === priority} className={chip(value === priority)} onClick={() => onChange(priority)}>
          {priority > 0 ? <span className="mr-1 font-mono font-bold">{'!'.repeat(priority)}</span> : null}
          {PRIORITY_LABEL[priority]}
        </button>
      ))}
    </div>
  );
}

/** Small steps of a task (or a routine): tick, rename, remove, add — at most 30. */
export function ChecklistEditor({ items, onChange }: { items: readonly MasChecklistItem[]; onChange: (items: MasChecklistItem[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const text = draft.replace(/\s+/g, ' ').trim().slice(0, MAS_CHECKLIST_TEXT_MAX);
    if (!text || items.length >= MAS_CHECKLIST_MAX) return;
    onChange([...items, { id: crypto.randomUUID().slice(0, 8), text, done: false }]);
    setDraft('');
  };
  return (
    <div className="space-y-1.5">
      {items.length > 0 ? (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2">
              <button
                type="button"
                role="checkbox"
                aria-checked={item.done}
                aria-label={item.done ? `${item.text}: geri al` : `${item.text}: bitti`}
                onClick={() => onChange(items.map((one) => (one.id === item.id ? { ...one, done: !one.done } : one)))}
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded border transition-colors',
                  item.done ? 'border-primary bg-primary text-on-primary' : 'border-border-strong hover:border-primary',
                )}
              >
                {item.done ? <Check className="size-3" aria-hidden /> : null}
              </button>
              <input
                aria-label="Adım"
                value={item.text}
                maxLength={MAS_CHECKLIST_TEXT_MAX}
                onChange={(event) => onChange(items.map((one) => (one.id === item.id ? { ...one, text: event.target.value } : one)))}
                className={cn('h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-sm text-fg hover:bg-surface-hover focus-visible:bg-surface focus-visible:outline-none', item.done && 'text-fg-muted line-through')}
              />
              <button
                type="button"
                aria-label={`${item.text}: sil`}
                onClick={() => onChange(items.filter((one) => one.id !== item.id))}
                className="grid size-6 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-fg"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {items.length < MAS_CHECKLIST_MAX ? (
        <div className="flex items-center gap-1.5">
          <input
            aria-label="Yeni adım"
            placeholder="Adım ekle ve Enter'a bas"
            value={draft}
            maxLength={MAS_CHECKLIST_TEXT_MAX}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
            className={cn(inputClass, 'h-8 min-w-0 flex-1')}
          />
          <button type="button" aria-label="Adım ekle" onClick={add} className={cn(chip(false), 'grid w-8 place-items-center px-0')}>
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
