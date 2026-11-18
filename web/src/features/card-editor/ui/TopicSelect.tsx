import { type CardTopicOption, useCardTopicOptions } from '@entities/card';
import { useId, useMemo } from 'react';

export interface TopicSelectProps {
  value: string | null;
  onChange: (topicId: string | null) => void;
  label?: string;
}

/** A topic, course by course, in syllabus order — or none. */
export function TopicSelect({ value, onChange, label = 'Konu' }: TopicSelectProps) {
  const id = useId();
  const options = useCardTopicOptions();
  const groups = useMemo(() => {
    const byCourse = new Map<string, CardTopicOption[]>();
    for (const topic of options.data ?? []) {
      const list = byCourse.get(topic.courseLabel) ?? [];
      list.push(topic);
      byCourse.set(topic.courseLabel, list);
    }
    return [...byCourse].sort(([a], [b]) => a.localeCompare(b, 'tr'));
  }, [options.data]);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-fg">
        {label}
      </label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
        disabled={options.isPending}
        className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px] text-fg shadow-soft hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
      >
        <option value="">{options.isPending ? 'Konular yükleniyor…' : 'Konusuz'}</option>
        {groups.map(([course, topics]) => (
          <optgroup key={course} label={course}>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.weekNumber === null ? '' : `${topic.weekNumber}. hafta · `}
                {topic.title}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
