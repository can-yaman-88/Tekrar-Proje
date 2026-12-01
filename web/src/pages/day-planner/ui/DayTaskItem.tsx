import { MasTaskRow, type MasTask } from '@entities/mas';
import { MasTimerButton } from '@features/mas-timer';
import { cn } from '@shared/lib/cn';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { DayPlannerModel } from '../model/useDayPlanner';

/** A task of the day, with its steps one click away. */
export function DayTaskItem({ vm, task, onEdit, showDate = false }: { vm: DayPlannerModel; task: MasTask; onEdit: (task: MasTask) => void; showDate?: boolean }) {
  const [open, setOpen] = useState(false);
  const hasSteps = task.checklist.length > 0;
  return (
    <div>
      <div className="flex items-center">
        <div className="min-w-0 flex-1">
          <MasTaskRow
            task={task}
            project={task.projectId ? vm.projectById.get(task.projectId) : undefined}
            today={vm.today}
            showDate={showDate}
            milestone={null}
            onStatus={vm.setStatus}
            onMove={vm.moveTo}
            onEdit={onEdit}
            timer={task.status === 'todo' ? <MasTimerButton task={task} /> : null}
          />
        </div>
        {hasSteps ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? 'Adımları gizle' : 'Adımları göster'}
            onClick={() => setOpen((value) => !value)}
            className="mr-2 grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:bg-surface-hover hover:text-fg"
          >
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        ) : null}
      </div>
      {open && hasSteps ? (
        <ul className="space-y-1 pb-2 pl-11">
          {task.checklist.map((step) => (
            <li key={step.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={step.done}
                onClick={() => vm.toggleStep(task, step.id)}
                className="flex items-center gap-2 text-left text-[13px] text-fg hover:text-primary"
              >
                <span
                  className={cn(
                    'grid size-4 shrink-0 place-items-center rounded border',
                    step.done ? 'border-primary bg-primary text-on-primary' : 'border-border-strong',
                  )}
                >
                  {step.done ? <Check className="size-3" aria-hidden /> : null}
                </span>
                <span className={cn(step.done && 'text-fg-muted line-through')}>{step.text}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
