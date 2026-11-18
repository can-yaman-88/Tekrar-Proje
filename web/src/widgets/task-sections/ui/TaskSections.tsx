import { TaskCard, type TaskCardModel } from '@entities/task';
import { taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';

export type TaskSectionKey = 'overdue' | 'today' | 'done';

export interface TaskSection {
  key: TaskSectionKey;
  title: string;
  data: TaskCardModel[];
}

export interface TaskSectionsProps {
  sections: readonly TaskSection[];
  onToggle: (taskId: string) => void;
  pendingId: string | null;
}

const TITLE_TONE: Record<TaskSectionKey, string> = {
  overdue: 'text-warning',
  today: 'text-fg',
  done: 'text-fg-muted',
};

/** The day's work in the order it should be done: late first, then today, then what is finished. */
export function TaskSections({ sections, onToggle, pendingId }: TaskSectionsProps) {
  return (
    <div className="space-y-7">
      {sections.map((section) => (
        <section key={section.key} aria-labelledby={`task-section-${section.key}`}>
          <header className="mb-2.5 flex items-baseline justify-between">
            <h2 id={`task-section-${section.key}`} className={cn('text-sm font-semibold', TITLE_TONE[section.key])}>
              {section.title}
            </h2>
            <span className="text-xs text-fg-muted tabular-nums">{section.data.length}</span>
          </header>
          <ul className="space-y-2">
            {section.data.map((model) => (
              <li key={model.id}>
                <TaskCard model={model} to={taskPath(model.id)} onToggle={onToggle} pendingId={pendingId} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
