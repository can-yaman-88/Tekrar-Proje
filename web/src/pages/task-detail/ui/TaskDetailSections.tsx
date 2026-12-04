import type { Task } from '@entities/task';
import { AllocationCard, useTaskAllocation } from '@features/task-allocation';
import { useCapacityBudget } from '@features/capacity';
import { TaskEditForm, useTaskEditForm } from '@features/task-edit';
import { NoteComposer, useNoteForm } from '@features/task-note-add';
import { PinToggle, PriorityToggle, useTaskPin, useTaskPriority } from '@features/task-priority';
import { SubtaskSection, useSubtasks } from '@features/task-subtasks';
import { TaskTimerCard, useTaskTimer } from '@features/task-timer';
import type { ToggleController } from '@features/task-toggle-status';
import { NoteItem, useTaskNotes } from '@entities/task-note';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { Card, CardHeader, Skeleton } from '@shared/ui';
import { NotebookPen } from 'lucide-react';
import { paths } from '@shared/config';
import { useNavigate } from 'react-router';

// Each section is its own component on purpose: its hooks need the loaded
// task, never a placeholder, and a form reads its defaults only once.

export function TaskAllocationSection({ task }: { task: Task }) {
  // The same per-day budget the weekly planner fills, class hours included.
  const { budgetByWeekday, reservedByDate } = useCapacityBudget();
  return <AllocationCard allocation={useTaskAllocation(task, budgetByWeekday, reservedByDate)} />;
}

export function TaskEditSection({ task, onDeleted }: { task: Task; onDeleted: () => void }) {
  return <TaskEditForm form={useTaskEditForm(task, { onDeleted })} />;
}

export function TaskSubtaskSection({ task, toggleStatus }: { task: Task; toggleStatus: ToggleController }) {
  const navigate = useNavigate();
  // A taken-apart group has no page left to show: back to the board.
  const subtasks = useSubtasks(task, { onUngrouped: () => void navigate(paths.home, { replace: true }) });
  return (
    <SubtaskSection
      subtasks={subtasks}
      onToggleStep={(stepId) => {
        const step = subtasks.steps.find((candidate) => candidate.id === stepId);
        if (step) toggleStatus.toggle(step);
      }}
      pendingStepId={toggleStatus.pendingTaskId}
    />
  );
}

export function TaskTimerSection({ task }: { task: Task }) {
  return <TaskTimerCard timer={useTaskTimer(task)} />;
}

export function TaskPrioritySection({ task }: { task: Task }) {
  return <PriorityToggle priority={useTaskPriority(task)} />;
}

export function TaskPinSection({ task }: { task: Task }) {
  return <PinToggle pin={useTaskPin(task)} />;
}

export function TaskNotesSection({ taskId }: { taskId: string }) {
  const notes = useTaskNotes(taskId);
  const form = useNoteForm(taskId);
  return (
    <Card>
      <CardHeader
        icon={NotebookPen}
        title="Notlar"
        description="Takıldığın yeri yazarsan bu görevi bir dahaki açışında karşına çıkar."
      />
      <div className="space-y-4 border-t border-border px-5 py-4">
        <NoteComposer form={form} />
        {notes.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : (notes.data ?? []).length === 0 ? null : (
          <ul className="space-y-2">
            {(notes.data ?? []).map((note) => (
              <NoteItem
                key={note.id}
                note={note}
                dateLabel={formatShortDate(localDateOf(note.createdAt))}
                onDelete={(target) => void form.onDelete(target)}
                deleteDisabled={form.isDeleting}
              />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
