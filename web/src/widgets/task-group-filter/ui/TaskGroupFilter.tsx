import { type TaskGroup, useTaskGroupOptions } from '@entities/task';
import { ToggleChip } from '@shared/ui';

export type TaskGroupFilterValue = TaskGroup | 'all';

export interface TaskGroupFilterProps {
  value: TaskGroupFilterValue;
  counts: Readonly<Record<TaskGroup, number>>;
  onChange: (value: TaskGroupFilterValue) => void;
}

/** Tümü and the student's own labels (Çalışma / Soru / … or Concepts / Sınav / Feynman) — a card is found under its steps' labels too. */
export function TaskGroupFilter({ value, counts, onChange }: TaskGroupFilterProps) {
  const groups = useTaskGroupOptions().filter((group) => group.isUsual || group.value === value || counts[group.value] > 0);
  return (
    <div role="toolbar" aria-label="Etikete göre filtrele" className="flex flex-wrap gap-2">
      <ToggleChip selected={value === 'all'} onClick={() => onChange('all')}>
        Tümü
      </ToggleChip>
      {groups.map((group) => (
        <ToggleChip key={group.value} selected={value === group.value} count={counts[group.value]} onClick={() => onChange(group.value)}>
          {group.label}
        </ToggleChip>
      ))}
    </div>
  );
}
