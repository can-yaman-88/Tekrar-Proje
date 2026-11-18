import type { MasProjectStatus } from '@contracts/mas.contract';
import {
  nextProjectColor,
  PROJECT_COLORS,
  PROJECT_STATUS_LABEL,
  projectVars,
  useCreateMasProject,
  useDeleteMasProject,
  useUpdateMasProject,
  type MasProject,
} from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, SegmentedControl, TextField } from '@shared/ui';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';

const STATUS_OPTIONS = (['active', 'paused', 'completed'] as const).map((value) => ({ value, label: PROJECT_STATUS_LABEL[value] }));

interface MasProjectDialogProps {
  open: boolean;
  onClose: () => void;
  /** The project to edit; null adds a new one. */
  project: MasProject | null;
  projects: readonly MasProject[];
}

/** A side project: its name, its neon colour and whether it is still going. Deleting it keeps its tasks and files. */
export function MasProjectDialog({ open, onClose, project, projects }: MasProjectDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={project ? 'Projeyi düzenle' : 'Yeni yan proje'} size="sm">
      {open ? <ProjectForm key={project?.id ?? 'new'} onClose={onClose} project={project} projects={projects} /> : null}
    </Dialog>
  );
}

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

function ProjectForm({ onClose, project, projects }: Omit<MasProjectDialogProps, 'open'>) {
  const [title, setTitle] = useState(project?.title ?? '');
  const [color, setColor] = useState<string>(project?.color ?? nextProjectColor(projects));
  const [status, setStatus] = useState<MasProjectStatus>(project?.status ?? 'active');
  const [error, setError] = useState<string | null>(null);
  const create = useCreateMasProject();
  const update = useUpdateMasProject();
  const remove = useDeleteMasProject();

  const save = () => {
    if (!title.trim()) {
      setError('Projeye bir ad ver.');
      return;
    }
    if (project) update.mutate({ id: project.id, changes: { title, color, status } }, { onError });
    else create.mutate({ id: crypto.randomUUID(), title, color }, { onError });
    onClose();
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      noValidate
    >
      <TextField
        label="Proje adı"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
          setError(null);
        }}
        maxLength={120}
        placeholder="Portfolyo sitesi"
        error={error}
        data-autofocus
      />
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Renk</p>
        <div className="flex gap-2" role="radiogroup" aria-label="Renk">
          {PROJECT_COLORS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={color === value}
              aria-label={value}
              onClick={() => setColor(value)}
              className={cn(
                'size-8 rounded-full border-2 bg-[var(--project)] transition-transform',
                color === value ? 'scale-110 border-fg neon:shadow-[0_0_14px_var(--project)]' : 'border-transparent',
              )}
              style={projectVars(value)}
            />
          ))}
        </div>
      </div>
      {project ? (
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Durum</p>
          <SegmentedControl<MasProjectStatus> label="Proje durumu" options={STATUS_OPTIONS} value={status} onChange={setStatus} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {project ? (
          <Button
            variant="danger-soft"
            icon={Trash2}
            onClick={async () => {
              const ok = await confirmAction({
                title: 'Proje silinsin mi?',
                message: `"${project.title}" silinir: sayfaları, bağlantıları, karalama defteri ve aylık hedefleri de gider. Görevleri günlük iş olarak, dosyaları Dosyalar › Genel'de, notları Notlar › Genel'de kalır.`,
                confirmLabel: 'Sil',
                tone: 'danger',
              });
              if (!ok) return;
              remove.mutate(project.id, { onError });
              onClose();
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
          <Button type="submit">{project ? 'Kaydet' : 'Ekle'}</Button>
        </div>
      </div>
    </form>
  );
}
