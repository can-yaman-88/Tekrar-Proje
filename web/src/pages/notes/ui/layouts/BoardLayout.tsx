import {
  cleanProperties,
  type Note,
  NOTE_KIND_LABEL,
  type NoteKind,
  notePlaceKey,
  notePlaceName,
  NOTE_STATUSES,
  noteDisplayTitle,
  notePreview,
  statusOf,
  confidenceOf,
} from '@entities/note';
import { notePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { MathText } from '@shared/ui/markdown';
import { type DragEvent, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { BoardGroup } from '../../model/useNotesHub';

interface Column {
  key: string;
  label: string;
  notes: Note[];
  /** What dropping a note here changes; null when this grouping cannot be changed by a drop. */
  drop: ((note: Note) => Parameters<BoardLayoutProps['onUpdate']>[1] | null) | null;
}

export interface BoardLayoutProps {
  notes: readonly Note[];
  group: BoardGroup;
  onUpdate: (ids: readonly string[], changes: { properties?: Note['properties']; kind?: Exclude<NoteKind, 'daily'> }) => void;
}

const KINDS: Exclude<NoteKind, 'daily'>[] = ['general', 'lecture', 'concept', 'feynman', 'canvas'];

function columnsOf(notes: readonly Note[], group: BoardGroup): Column[] {
  if (group === 'status') {
    const withStatus = (value: string | null) => (note: Note) => ({ properties: cleanProperties({ ...note.properties, status: value }) });
    return [
      { key: 'none', label: 'Durumsuz', notes: notes.filter((note) => statusOf(note) === null), drop: withStatus(null) },
      ...NOTE_STATUSES.map((status) => ({ key: status.value, label: status.label, notes: notes.filter((note) => statusOf(note) === status.value), drop: withStatus(status.value) })),
    ];
  }
  if (group === 'kind') {
    return [
      ...KINDS.map((kind) => ({
        key: kind,
        label: NOTE_KIND_LABEL[kind],
        notes: notes.filter((note) => note.kind === kind),
        drop: (note: Note) => (note.kind === 'daily' || note.kind === 'canvas' || kind === 'canvas' ? null : { kind }),
      })),
      { key: 'daily', label: NOTE_KIND_LABEL.daily, notes: notes.filter((note) => note.kind === 'daily'), drop: null },
    ].filter((column) => column.notes.length > 0 || column.drop !== null);
  }
  // A course, a MAS project, or "Genel": where each note sits, one level up.
  const places = new Map<string, { label: string; notes: Note[] }>();
  for (const note of notes) {
    const key = notePlaceKey(note);
    const column = places.get(key) ?? { label: notePlaceName(note), notes: [] };
    column.notes.push(note);
    places.set(key, column);
  }
  return [...places].map(([key, column]) => ({ key, label: column.label, notes: column.notes, drop: null }));
}

/**
 * The board: notes in columns by status, kind or course (a project's notes in
 * the project's column). A card dragged to another status or kind column
 * takes it (a whiteboard and a day's note keep their kind); course columns
 * only show.
 */
export function BoardLayout({ notes, group, onUpdate }: BoardLayoutProps) {
  const columns = useMemo(() => columnsOf(notes, group), [group, notes]);
  const [over, setOver] = useState<string | null>(null);
  const byId = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);

  const onDrop = (column: Column) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const note = byId.get(event.dataTransfer.getData('text/x-note-id'));
    const changes = note && column.drop ? column.drop(note) : null;
    if (note && changes && !column.notes.includes(note)) onUpdate([note.id], changes);
  };

  return (
    <div className="flex gap-3 overflow-x-auto p-3">
      {columns.map((column) => (
        <section
          key={column.key}
          aria-label={column.label}
          onDragOver={(event) => {
            if (!column.drop) return;
            event.preventDefault();
            setOver(column.key);
          }}
          onDragLeave={() => setOver((was) => (was === column.key ? null : was))}
          onDrop={onDrop(column)}
          className={cn('flex w-64 shrink-0 flex-col rounded-xl border bg-surface-muted/40 p-2', over === column.key ? 'border-primary bg-primary-muted/30' : 'border-border')}
        >
          <h3 className="mb-2 flex items-center justify-between px-1.5 text-xs font-semibold text-fg-muted">
            {column.label}
            <span className="tabular-nums">{column.notes.length}</span>
          </h3>
          <ul className="flex min-h-12 flex-col gap-2">
            {column.notes.map((note) => {
              const confidence = confidenceOf(note);
              const preview = note.kind === 'canvas' ? '' : notePreview(note.body, 110, note.title);
              return (
                <li
                  key={note.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData('text/x-note-id', note.id);
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  className="cursor-grab rounded-lg border border-border bg-surface p-2.5 shadow-soft active:cursor-grabbing"
                >
                  <Link to={notePath(note.id)} className="block text-[13px] font-medium text-fg hover:text-primary" draggable={false}>
                    {noteDisplayTitle(note)}
                  </Link>
                  {preview ? (
                    <p className="mt-1 line-clamp-2 text-xs text-fg-muted">
                      <MathText>{preview}</MathText>
                    </p>
                  ) : null}
                  <p className="mt-1.5 flex items-center justify-between text-[11px] text-fg-subtle">
                    <span className="truncate">{notePlaceName(note)}</span>
                    {confidence ? <span className="text-warning">{'★'.repeat(confidence)}</span> : null}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
