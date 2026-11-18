import { cleanProperties, type Note, NOTE_STATUSES, type NotePropertyValue, PROPERTY_KEY_MAX, type PropertyDef, propertyRows } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { Plus, X } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';

export interface NotePropertiesEditorProps {
  note: Note;
  onChange: (properties: Note['properties']) => void;
  /** False on a database without properties (db push pending): the editor says so instead. */
  ready: boolean;
}

const FIELD = 'h-7 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] text-fg hover:border-border focus:border-primary focus:outline-none';

/** One property's value, edited the way its type asks. */
function ValueEditor({ def, value, onChange }: { def: PropertyDef; value: NotePropertyValue; onChange: (value: NotePropertyValue) => void }) {
  switch (def.type) {
    case 'status':
      return (
        <select aria-label={def.label} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value || null)} className={FIELD}>
          <option value="">—</option>
          {NOTE_STATUSES.map((status) => (
            <option key={status.value} value={status.value}>
              {status.label}
            </option>
          ))}
        </select>
      );
    case 'rating': {
      const level = typeof value === 'number' ? Math.round(value) : 0;
      return (
        <span className="inline-flex" role="radiogroup" aria-label={def.label}>
          {[1, 2, 3, 4, 5].map((step) => (
            <button
              key={step}
              type="button"
              role="radio"
              aria-checked={level === step}
              aria-label={`${step}/5`}
              onClick={() => onChange(level === step ? null : step)}
              className={cn('px-0.5 text-base leading-none', step <= level ? 'text-warning' : 'text-fg-subtle/50 hover:text-warning/70')}
            >
              ★
            </button>
          ))}
        </span>
      );
    }
    case 'date':
      return <input type="date" aria-label={def.label} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value || null)} className={FIELD} />;
    case 'checkbox':
      return <input type="checkbox" aria-label={def.label} checked={value === true} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-primary" />;
    case 'number':
      return (
        <input
          type="number"
          aria-label={def.label}
          value={typeof value === 'number' ? value : ''}
          onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
          className={cn(FIELD, 'w-24 tabular-nums')}
        />
      );
    default:
      return <TextValue label={def.label} value={value === null ? '' : String(value)} onChange={onChange} />;
  }
}

/** Text saved when the field is left (or Enter), not on every key. */
function TextValue({ label, value, onChange }: { label: string; value: string; onChange: (value: NotePropertyValue) => void }) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => {
    if (draft !== value) onChange(draft.trim() || null);
  };
  return (
    <input
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value.slice(0, 500))}
      onBlur={commit}
      onKeyDown={(event) => event.key === 'Enter' && commit()}
      placeholder="—"
      className={cn(FIELD, 'min-w-0 flex-1')}
    />
  );
}

/**
 * A note's properties as Notion shows them: the ones its kind offers
 * (status, confidence, a date, a source) and any the student adds — what the
 * table, the board and the calendar of the notes page read.
 */
export function NotePropertiesEditor({ note, onChange, ready }: NotePropertiesEditorProps) {
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState('');
  const rows = propertyRows(note);
  if (!ready) return null;
  const set = (key: string, value: NotePropertyValue) => onChange(cleanProperties({ ...note.properties, [key]: value }));
  const remove = (key: string) => onChange(cleanProperties(Object.fromEntries(Object.entries(note.properties).filter(([one]) => one !== key))));
  const addKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') setAdding(false);
    if (event.key !== 'Enter') return;
    const key = newKey.replace(/\s+/g, ' ').trim().slice(0, PROPERTY_KEY_MAX);
    if (key) set(key, note.properties[key] ?? '…');
    setNewKey('');
    setAdding(false);
  };

  return (
    <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
      {rows.map(({ def, value }) => (
        <div key={def.key} className="group flex min-h-8 items-center gap-2">
          <span className="w-24 shrink-0 truncate text-xs text-fg-muted" title={def.label}>
            {def.label}
          </span>
          <ValueEditor def={def} value={value} onChange={(next) => set(def.key, next)} />
          {value !== null && !['status', 'confidence', 'tarih', 'kaynak'].includes(def.key) ? (
            <IconButton size="sm" icon={X} label={`${def.label} özelliğini kaldır`} onClick={() => remove(def.key)} className="opacity-0 group-hover:opacity-100" />
          ) : null}
        </div>
      ))}
      <div className="flex min-h-8 items-center">
        {adding ? (
          <input
            autoFocus
            value={newKey}
            onChange={(event) => setNewKey(event.target.value)}
            onKeyDown={addKey}
            onBlur={() => setAdding(false)}
            aria-label="Yeni özelliğin adı"
            placeholder="Özelliğin adı, Enter"
            className="h-7 w-48 rounded-md border border-border bg-surface px-1.5 text-[13px] text-fg"
          />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-xs text-fg-subtle hover:text-fg">
            <Plus className="size-3.5" aria-hidden /> Özellik ekle
          </button>
        )}
      </div>
    </div>
  );
}
