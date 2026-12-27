import { formatShortDate } from '@shared/lib/date';
import { Button, Card, CardHeader, CheckButton, IconButton, Skeleton, TextField } from '@shared/ui';
import { cn } from '@shared/lib/cn';
import { ListChecks, Plus, Split, X } from 'lucide-react';
import type { SubtaskController } from '../model/useSubtasks';

export interface SubtaskSectionProps {
  subtasks: SubtaskController;
  /** Ticks a step the same way the board does. */
  onToggleStep: (stepId: string) => void;
  pendingStepId: string | null;
}

export function SubtaskSection({ subtasks, onToggleStep, pendingStepId }: SubtaskSectionProps) {
  if (!subtasks.canAdd) return null;

  return (
    <Card>
      <CardHeader
        icon={ListChecks}
        title={subtasks.canEdit ? 'Alt adımlar' : 'Setteki konular'}
        description={
          subtasks.canEdit
            ? 'Ödevi parçalara bölersen görev listesinde tek kart olarak kalır, adımları tek tek işaretlersin. Ana görevin durumu adımlarından hesaplanır.'
            : 'Her konu setin bir parçası; puanını seti bitirirken girersin.'
        }
        actions={
          subtasks.canUngroup ? (
            <Button size="sm" variant="secondary" icon={Split} loading={subtasks.isUngrouping} onClick={() => void subtasks.onUngroup()}>
              Grubu dağıt
            </Button>
          ) : null
        }
      />

      {subtasks.isLoading ? (
        <div className="space-y-2 px-4 pb-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : subtasks.rows.length > 0 ? (
        <ul className="divide-y divide-border border-t border-border">
          {subtasks.rows.map((step) => (
            <li key={step.id} className="group flex items-center gap-3 px-4 py-3">
              {subtasks.canEdit ? (
                <CheckButton
                  checked={step.isDone}
                  onToggle={() => onToggleStep(step.id)}
                  busy={pendingStepId === step.id}
                  size="sm"
                  label={`"${step.title}" adımını ${step.isDone ? 'geri al' : 'tamamla'}`}
                />
              ) : null}
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm', step.isDone ? 'text-fg-muted line-through' : 'text-fg')}>{step.title}</p>
                <p className="text-xs text-fg-muted">
                  {formatShortDate(step.dueDate)}
                  {step.estimatedMinutes ? ` · ${step.estimatedMinutes} dk` : ''}
                </p>
              </div>
              {subtasks.canEdit ? (
                <IconButton
                  icon={X}
                  size="sm"
                  label={`"${step.title}" adımını sil`}
                  disabled={subtasks.isRemoving}
                  onClick={() => void subtasks.onRemove(step.id)}
                  className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {subtasks.canEdit ? (
        <form
          className="flex items-end gap-2 border-t border-border px-4 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            subtasks.onAdd();
          }}
        >
          <TextField
            label="Yeni adım"
            className="flex-1"
            value={subtasks.draft}
            onChange={(event) => subtasks.onChangeDraft(event.target.value)}
            placeholder="1-8 arası soruları çöz"
            maxLength={200}
            hint={subtasks.rows.length >= subtasks.maxSteps ? `En fazla ${subtasks.maxSteps} adım.` : undefined}
          />
          <Button variant="secondary" type="submit" icon={Plus} loading={subtasks.isAdding} disabled={!subtasks.canSubmit} className="mb-px h-10">
            Ekle
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
