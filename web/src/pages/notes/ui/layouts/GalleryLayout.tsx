import { type Note, NOTE_KIND_ICON, NOTE_KIND_LABEL, noteDisplayTitle, notePlaceColor, notePreview, placeOfNote, propertyText, statusOf, TagChip } from '@entities/note';
import { notePath } from '@shared/config';
import { MathText } from '@shared/ui/markdown';
import { createElement } from 'react';
import { Link } from 'react-router';

/** Notion's gallery: a card a note — its kind, first lines, status and tags. */
export function GalleryLayout({ notes }: { notes: readonly Note[] }) {
  return (
    <ul className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
      {notes.map((note) => {
        const status = statusOf(note);
        const preview = note.kind === 'canvas' ? 'Beyaz tahta' : notePreview(note.body, 220, note.title);
        return (
          <li key={note.id}>
            <Link
              to={notePath(note.id)}
              className="flex h-full flex-col rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-primary/50 hover:shadow-soft"
              style={notePlaceColor(note) ? { borderTopColor: notePlaceColor(note) ?? undefined, borderTopWidth: 3 } : undefined}
            >
              <span className="mb-1.5 flex items-center gap-1.5 text-[11px] text-fg-muted">
                {createElement(NOTE_KIND_ICON[note.kind], { className: 'size-3.5', 'aria-hidden': true })}
                {NOTE_KIND_LABEL[note.kind]} · <span className="truncate">{placeOfNote(note)}</span>
              </span>
              <span className="mb-1 line-clamp-2 text-sm font-semibold text-fg">{noteDisplayTitle(note)}</span>
              <span className="line-clamp-4 flex-1 text-[13px] leading-relaxed text-fg-muted">{preview ? <MathText>{preview}</MathText> : <i>Boş not.</i>}</span>
              <span className="mt-2 flex flex-wrap items-center gap-1">
                {status ? <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] text-fg">{propertyText({ key: 'status', label: 'Durum', type: 'status' }, status)}</span> : null}
                {note.tags.slice(0, 3).map((tag) => (
                  <TagChip key={tag} tag={tag} />
                ))}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
