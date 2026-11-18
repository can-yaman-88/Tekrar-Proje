import { TASK_GROUP_LABEL, TASK_GROUPS, type TaskGroup } from '@entities/task';
import { ToggleChip } from '@shared/ui';

export type TaskGroupFilterValue = TaskGroup | 'all';

export interface TaskGroupFilterProps {
  value: TaskGroupFilterValue;
  counts: Readonly<Record<TaskGroup, number>>;
  onChange: (value: TaskGroupFilterValue) => void;
}

/** Tümü / Concepts / Sınav / Feynman / Ödev — a card is found under its steps' labels too. */
export function TaskGroupFilter({ value, counts, onChange }: TaskGroupFilterProps) {
  return (
    <div role="toolbar" aria-label="Etikete göre filtrele" className="flex flex-wrap gap-1.5">
      <ToggleChip selected={value === 'all'} onClick={() => onChange('all')}>
        Tümü
      </ToggleChip>
      {TASK_GROUPS.map((group) => (
        <ToggleChip key={group} selected={value === group} count={counts[group]} onClick={() => onChange(group)}>
          {TASK_GROUP_LABEL[group]}
        </ToggleChip>
      ))}
    </div>
  );
}
