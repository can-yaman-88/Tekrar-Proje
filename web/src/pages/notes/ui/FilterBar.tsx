import { NOTE_KIND_LABEL, NOTE_STATUSES } from '@entities/note';
import { Button, IconButton, Menu, MenuItem } from '@shared/ui';
import { Filter, Plus, X } from 'lucide-react';
import { type Condition, CONDITION_FIELD_LABEL, type ConditionField, KIND_CHOICES, newCondition } from '../model/conditions';

const FIELDS = Object.keys(CONDITION_FIELD_LABEL) as ConditionField[];
const SELECT = 'h-7 rounded-md border border-border bg-surface px-1.5 text-[12px] text-fg';

const OPS: { [F in ConditionField]: { value: Extract<Condition, { field: F }>['op']; label: string }[] } = {
  status: [
    { value: 'is', label: 'şu' },
    { value: 'is_not', label: 'şu değil' },
    { value: 'empty', label: 'boş' },
  ],
  confidence: [
    { value: 'lte', label: 'en çok' },
    { value: 'gte', label: 'en az' },
    { value: 'empty', label: 'boş' },
  ],
  kind: [
    { value: 'is', label: 'şu' },
    { value: 'is_not', label: 'şu değil' },
  ],
  course: [
    { value: 'is', label: 'şu' },
    { value: 'is_not', label: 'şu değil' },
  ],
  tag: [
    { value: 'has', label: 'var' },
    { value: 'not_has', label: 'yok' },
  ],
  updated: [
    { value: 'within', label: 'son … gün içinde' },
    { value: 'older', label: '… günden eski' },
  ],
  links: [
    { value: 'gte', label: 'en az' },
    { value: 'none', label: 'hiç yok' },
  ],
  property: [
    { value: 'filled', label: 'dolu' },
    { value: 'empty', label: 'boş' },
    { value: 'is', label: 'şuna eşit' },
  ],
};

function ConditionRow({ condition, courses, onChange, onRemove }: { condition: Condition; courses: { value: string; label: string }[]; onChange: (next: Condition) => void; onRemove: () => void }) {
  const set = (patch: Partial<Condition>) => onChange({ ...condition, ...patch } as Condition);
  const needsValue = !(condition.op === 'empty' || condition.op === 'filled' || condition.op === 'none');
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-surface-muted/60 px-2 py-1 text-[12px]">
      <span className="font-medium text-fg">{CONDITION_FIELD_LABEL[condition.field]}</span>
      {condition.field === 'property' ? (
        <input aria-label="Özellik adı" value={condition.key} onChange={(event) => set({ key: event.target.value.slice(0, 40) || 'kaynak' })} className={`${SELECT} w-24`} />
      ) : null}
      <select aria-label="Koşul" value={condition.op} onChange={(event) => set({ op: event.target.value } as Partial<Condition>)} className={SELECT}>
        {(OPS[condition.field] as { value: string; label: string }[]).map((op) => (
          <option key={op.value} value={op.value}>
            {op.label}
          </option>
        ))}
      </select>
      {needsValue ? (
        condition.field === 'status' ? (
          <select aria-label="Durum" value={condition.value} onChange={(event) => set({ value: event.target.value })} className={SELECT}>
            {NOTE_STATUSES.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </select>
        ) : condition.field === 'kind' ? (
          <select aria-label="Tür" value={condition.value} onChange={(event) => set({ value: event.target.value })} className={SELECT}>
            {KIND_CHOICES.map((kind) => (
              <option key={kind} value={kind}>
                {NOTE_KIND_LABEL[kind]}
              </option>
            ))}
          </select>
        ) : condition.field === 'course' ? (
          <select aria-label="Ders ya da proje" value={condition.value} onChange={(event) => set({ value: event.target.value })} className={SELECT}>
            {courses.map((course) => (
              <option key={course.value} value={course.value}>
                {course.label}
              </option>
            ))}
          </select>
        ) : condition.field === 'confidence' || condition.field === 'updated' || condition.field === 'links' ? (
          <input
            aria-label="Değer"
            type="number"
            min={condition.field === 'confidence' ? 1 : 0}
            max={condition.field === 'confidence' ? 5 : 3650}
            value={condition.value}
            onChange={(event) => set({ value: Number(event.target.value) || 1 } as Partial<Condition>)}
            className={`${SELECT} w-16 tabular-nums`}
          />
        ) : (
          <input aria-label="Değer" value={condition.value} onChange={(event) => set({ value: event.target.value } as Partial<Condition>)} className={`${SELECT} w-28`} />
        )
      ) : null}
      <IconButton size="sm" icon={X} label="Koşulu kaldır" onClick={onRemove} />
    </div>
  );
}

/** "Süzgeç": conditions every note must meet, added one by one — status, confidence, kind, course, tag, age, links, any property. */
export function FilterBar({ conditions, courses, onChange }: { conditions: readonly Condition[]; courses: { value: string; label: string }[]; onChange: (next: Condition[]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {conditions.map((condition, index) => (
        <ConditionRow
          key={index}
          condition={condition}
          courses={courses}
          onChange={(next) => onChange(conditions.map((one, at) => (at === index ? next : one)))}
          onRemove={() => onChange(conditions.filter((_, at) => at !== index))}
        />
      ))}
      <Menu
        label="Koşul ekle"
        trigger={(props) => (
          <Button {...props} size="sm" variant="ghost" icon={conditions.length > 0 ? Plus : Filter}>
            {conditions.length > 0 ? 'Koşul' : 'Süzgeç'}
          </Button>
        )}
      >
        {FIELDS.map((field) => (
          <MenuItem key={field} onSelect={() => onChange([...conditions, newCondition(field)])}>
            {CONDITION_FIELD_LABEL[field]}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}
