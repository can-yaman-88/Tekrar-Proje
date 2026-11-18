import { cn } from '@shared/lib/cn';
import { Badge } from '@shared/ui';
import { BookOpen, CalendarDays, Hash, Lightbulb, ListChecks, type LucideIcon, MessageSquareText, PencilLine, Sparkles, StickyNote, Presentation } from 'lucide-react';
import { NOTE_KIND_LABEL, NOTE_ORIGIN_LABEL, type NoteKind, type NoteOrigin } from '../domain/note';

const ORIGIN_ICON: Record<NoteOrigin, LucideIcon> = { own: PencilLine, assistant: Sparkles, quiz: ListChecks };

/** A note's icon in the notes' own colour: never mistaken for a PDF, a photo or a link. */
export function NoteGlyph({ size = 'md', className }: { size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const box = size === 'lg' ? 'size-full' : size === 'sm' ? 'size-8 rounded-lg' : 'size-10 rounded-lg';
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center bg-warning-muted text-warning', box, className)}>
      <StickyNote className={size === 'lg' ? 'size-9' : size === 'sm' ? 'size-4' : 'size-5'} aria-hidden />
    </span>
  );
}

/** "Not" — the kind, as files show theirs. */
export function NoteKindBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warning" className={cn('h-5 px-2 text-[11px]', className)}>
      <StickyNote className="size-3" aria-hidden />
      Not
    </Badge>
  );
}

/** Where the note came from: "Asistanın cevabından", "Kendi notun", "Sınav notlarından". */
export function NoteOriginBadge({ origin, className }: { origin: NoteOrigin; className?: string }) {
  const Icon = ORIGIN_ICON[origin];
  return (
    <Badge tone={origin === 'assistant' ? 'primary' : 'neutral'} className={cn('h-5 px-2 text-[11px]', className)}>
      <Icon className="size-3" aria-hidden />
      {NOTE_ORIGIN_LABEL[origin]}
    </Badge>
  );
}

export const NOTE_KIND_ICON: Record<NoteKind, LucideIcon> = {
  general: StickyNote,
  lecture: BookOpen,
  concept: Lightbulb,
  feynman: MessageSquareText,
  daily: CalendarDays,
  canvas: Presentation,
};

/** What the note is for: "Ders notu", "Kavram notu", "Günlük not"… A general note shows nothing. */
export function NoteTypeBadge({ kind, className, always = false }: { kind: NoteKind; className?: string; always?: boolean }) {
  if (kind === 'general' && !always) return null;
  const Icon = NOTE_KIND_ICON[kind];
  return (
    <Badge tone={kind === 'daily' ? 'success' : kind === 'general' ? 'neutral' : 'primary'} className={cn('h-5 px-2 text-[11px]', className)}>
      <Icon className="size-3" aria-hidden />
      {NOTE_KIND_LABEL[kind]}
    </Badge>
  );
}

/** "#formül": one of the student's own tags, as a chip; a button when it can be clicked. */
export function TagChip({ tag, onClick, active = false, className }: { tag: string; onClick?: () => void; active?: boolean; className?: string }) {
  const look = cn(
    'inline-flex h-5 max-w-40 items-center gap-0.5 truncate rounded-md px-1.5 text-[11px] font-medium',
    active ? 'bg-primary text-on-primary' : 'bg-surface-muted text-fg-muted',
    onClick && !active && 'hover:bg-primary-muted hover:text-primary',
    className,
  );
  const content = (
    <>
      <Hash className="size-2.5 shrink-0" aria-hidden />
      <span className="truncate">{tag}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active} className={look}>
      {content}
    </button>
  ) : (
    <span className={look}>{content}</span>
  );
}
