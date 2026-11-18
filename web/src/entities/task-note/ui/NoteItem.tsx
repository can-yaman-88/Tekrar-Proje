import { IconButton } from '@shared/ui';
import { Trash2 } from 'lucide-react';
import type { TaskNote } from '../domain/task-note';

export interface NoteItemProps {
  note: TaskNote;
  dateLabel: string;
  onDelete: (note: TaskNote) => void;
  deleteDisabled?: boolean;
}

export function NoteItem({ note, dateLabel, onDelete, deleteDisabled = false }: NoteItemProps) {
  return (
    <li className="group flex items-start gap-3 rounded-lg border border-border bg-surface px-3.5 py-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs text-fg-muted">{dateLabel}</p>
        <p className="text-sm whitespace-pre-line text-fg">{note.body}</p>
      </div>
      <IconButton
        icon={Trash2}
        label="Notu sil"
        size="sm"
        disabled={deleteDisabled}
        onClick={() => onDelete(note)}
        className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
      />
    </li>
  );
}
