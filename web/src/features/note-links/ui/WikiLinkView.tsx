import { type NoteRowKind, ROW_KIND_WORD } from '@domain/note-links';
import { NOTE_KIND_LABEL, noteDisplayTitle, notePreview, placeOfNote, type Note } from '@entities/note';
import { MathText } from '@shared/ui/markdown';
import { AlertCircle, BookOpen, CalendarClock, CheckSquare, FileText, GraduationCap, type LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import type { ResolvedLink } from '../model/world';

const ROW_ICON: Record<NoteRowKind, LucideIcon> = {
  course: GraduationCap,
  topic: BookOpen,
  task: CheckSquare,
  exam: CalendarClock,
  mistake: AlertCircle,
  file: FileText,
};

/** A note's first lines in a small card beside the link, after a short hover — Obsidian's page preview. */
function PreviewCard({ note, anchor, onEnter, onLeave }: { note: Note; anchor: DOMRect; onEnter: () => void; onLeave: () => void }) {
  const width = Math.min(380, window.innerWidth - 24);
  const left = Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12));
  const below = anchor.bottom + 8 + 260 < window.innerHeight;
  const style = below ? { left, top: anchor.bottom + 8, width } : { left, bottom: window.innerHeight - anchor.top + 8, width };
  const preview = notePreview(note.body, 420, note.title);
  return createPortal(
    <div
      role="tooltip"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      style={style}
      className="fixed z-50 rounded-xl border border-border bg-surface p-3.5 text-left shadow-raised"
    >
      <p className="truncate text-sm font-semibold text-fg">{noteDisplayTitle(note)}</p>
      <p className="mt-0.5 truncate text-xs text-fg-muted">
        {note.kind === 'general' ? 'Not' : NOTE_KIND_LABEL[note.kind]} · {placeOfNote(note)}
      </p>
      <p className="mt-2 line-clamp-6 text-[13px] leading-relaxed text-fg-muted">{preview ? <MathText>{preview}</MathText> : <span className="italic">Boş not.</span>}</p>
    </div>,
    document.body,
  );
}

function NoteLink({ note, path, children }: { note: Note; path: string; children: ReactNode }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLAnchorElement>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const open = () => {
    clear();
    timer.current = setTimeout(() => setAnchor(ref.current?.getBoundingClientRect() ?? null), 350);
  };
  const close = () => {
    clear();
    timer.current = setTimeout(() => setAnchor(null), 150);
  };
  useEffect(() => clear, []);
  return (
    <>
      <Link ref={ref} to={path} className="wiki-link" onMouseEnter={open} onMouseLeave={close} onFocus={open} onBlur={close} onClick={() => setAnchor(null)}>
        {children}
      </Link>
      {anchor ? <PreviewCard note={note} anchor={anchor} onEnter={clear} onLeave={close} /> : null}
    </>
  );
}

export interface WikiLinkViewProps {
  resolved: ResolvedLink;
  /** How the text names it: the alias, or the title as written. */
  label: ReactNode;
  /** Whether the text gave the link words of its own (an alias): a row then shows those, else its current name. */
  aliased: boolean;
  onCreate: (title: string) => void;
  onHeading: (heading: string) => void;
}

/**
 * One [[link]] in a note: a note (with its preview on hover), a note not
 * written yet (dashed; a click writes it), a heading of this note, or a row
 * of the app as a chip with its kind's icon.
 */
export function WikiLinkView({ resolved, label, aliased, onCreate, onHeading }: WikiLinkViewProps) {
  switch (resolved.kind) {
    case 'note':
      return (
        <NoteLink note={resolved.note} path={resolved.path}>
          {label}
        </NoteLink>
      );
    case 'ghost':
      return (
        <button type="button" className="wiki-link-ghost" title={`“${resolved.title}” adlı not henüz yok — tıkla, yazmaya başla`} onClick={() => onCreate(resolved.title)}>
          {label}
        </button>
      );
    case 'heading':
      return (
        <button type="button" className="wiki-link" onClick={() => onHeading(resolved.heading)}>
          {label}
        </button>
      );
    case 'row': {
      const { row } = resolved;
      const Icon = ROW_ICON[row.kind];
      return (
        <Link to={row.path} className="wiki-link-row" title={`${ROW_KIND_WORD[row.kind]} · ${row.detail}`}>
          <Icon className="size-3 shrink-0 self-center" aria-hidden />
          {aliased ? label : row.label}
        </Link>
      );
    }
    case 'missing':
      return (
        <span className="text-fg-muted line-through decoration-fg-subtle" title="Bağlandığı kayıt artık yok">
          {label}
        </span>
      );
  }
}
