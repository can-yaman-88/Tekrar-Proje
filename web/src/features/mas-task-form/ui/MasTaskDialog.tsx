import type { MasProject, MasProjectPage, MasTask } from '@entities/mas';
import { confirmAction } from '@shared/lib/confirm';
import { Button, Dialog, TextArea, TextField } from '@shared/ui';
import { Repeat, SkipForward, Trash2 } from 'lucide-react';
import type { MasTaskDefaults, MilestoneOption } from '../domain/mas-task-form';
import { useMasTaskForm } from '../model/useMasTaskForm';
import { CapacitySwitch, ChecklistEditor, DayChoices, MilestoneSelect, MinuteChoices, PageSelect, PriorityChoices, ProjectSelect, TimeField } from './MasTaskFields';

interface MasTaskDialogProps {
  open: boolean;
  onClose: () => void;
  projects: readonly MasProject[];
  /** The task to edit; null adds a new one. */
  task: MasTask | null;
  projectId?: string | null;
  /** The weeks a task can serve. */
  milestones?: readonly MilestoneOption[];
  /** A new task's day, milestone, project and page (from a day's, a milestone's or a page's "+"). */
  defaults?: MasTaskDefaults;
  /** The projects' pages: the task can sit on one of its project's. */
  pages?: readonly MasProjectPage[];
}

/** Adds or edits one MAS task: everything the quick-add row has, plus a note and a last day. */
export function MasTaskDialog({ open, onClose, projects, task, projectId = null, milestones = [], defaults = {}, pages = [] }: MasTaskDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={task ? 'MAS görevini düzenle' : 'Yeni MAS görevi'} size="md">
      {open ? (
        <MasTaskDialogBody
          key={task?.id ?? `new-${defaults.milestoneId ?? ''}-${defaults.scheduledDate ?? ''}-${defaults.pageId ?? ''}-${defaults.projectId ?? ''}`}
          onClose={onClose}
          projects={projects}
          task={task}
          projectId={projectId}
          milestones={milestones}
          defaults={defaults}
          pages={pages}
        />
      ) : null}
    </Dialog>
  );
}

function MasTaskDialogBody({ onClose, projects, task, projectId, milestones = [], defaults = {}, pages = [] }: Omit<MasTaskDialogProps, 'open'>) {
  const controller = useMasTaskForm({ task, projectId, defaults, onDone: onClose });
  const { form, error, patch, setProject, setMilestone, setPage, submit, deleteTask, skipTask, isEditing } = controller;
  const fromRoutine = task?.routineId != null;
  const projectPages = pages.filter((page) => page.projectId === form.projectId);

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
    >
      <TextField label="Görev" value={form.title} onChange={(event) => patch({ title: event.target.value })} maxLength={200} data-autofocus error={error} />
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Proje</p>
        <ProjectSelect projects={projects} value={form.projectId} onChange={setProject} className="w-full" />
      </div>
      {projectPages.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Sayfa</p>
          <PageSelect pages={projectPages} value={form.pageId} onChange={setPage} className="w-full" />
        </div>
      ) : null}
      {milestones.length > 0 || form.milestoneId !== null ? (
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Haftalık hedef</p>
          <MilestoneSelect milestones={milestones} value={form.milestoneId} onChange={setMilestone} className="w-full" />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Gün</p>
        <DayChoices controller={controller} />
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Saat</p>
        <TimeField controller={controller} />
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Tahmini süre</p>
        <MinuteChoices controller={controller} />
      </div>
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Öncelik</p>
        <PriorityChoices value={form.priority} onChange={(priority) => patch({ priority })} />
      </div>
      <CapacitySwitch controller={controller} />
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Kontrol listesi</p>
        <ChecklistEditor items={form.checklist} onChange={(checklist) => patch({ checklist })} />
      </div>
      {fromRoutine ? (
        <p className="flex items-center gap-1.5 rounded-lg bg-surface-hover/60 px-3 py-2 text-xs text-fg-muted">
          <Repeat className="size-3.5" aria-hidden /> Bu görev bir rutinden geldi. Burada değiştirdiğin yalnız bu günü etkiler; rutinin kendisi Günüm › Rutinler'de.
        </p>
      ) : null}
      <TextField
        label="Son gün (isteğe bağlı)"
        type="date"
        value={form.dueDate ?? ''}
        onChange={(event) => patch({ dueDate: event.target.value || null })}
      />
      <TextArea label="Not" value={form.note} onChange={(event) => patch({ note: event.target.value })} rows={3} maxLength={2000} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {isEditing && fromRoutine ? (
          <Button variant="ghost" icon={SkipForward} onClick={skipTask}>
            Bu günü atla
          </Button>
        ) : isEditing ? (
          <Button
            variant="danger-soft"
            icon={Trash2}
            onClick={async () => {
              const ok = await confirmAction({ title: 'Görev silinsin mi?', message: `"${form.title}" kalıcı olarak silinir.`, confirmLabel: 'Sil', tone: 'danger' });
              if (ok) deleteTask();
            }}
          >
            Sil
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button type="submit">{isEditing ? 'Kaydet' : 'Ekle'}</Button>
        </div>
      </div>
    </form>
  );
}
