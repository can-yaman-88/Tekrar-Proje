import { cn } from '@shared/lib/cn';
import { Badge, type BadgeTone } from '@shared/ui';
import {
  BookOpen,
  CheckCheck,
  CirclePlay,
  ClipboardCheck,
  File,
  FileText,
  Image as ImageIcon,
  Library,
  Link2,
  type LucideIcon,
  NotebookPen,
  PencilLine,
  ScanText,
  Type,
} from 'lucide-react';
import { siteName } from '../domain/attachment';
import { type AttachmentCategory, CATEGORY_LABEL } from '../domain/category';
import { fileTypeOf, type LibraryFile, readingOf, type ReadingTone } from '../domain/library';

export const CATEGORY_ICON: Record<AttachmentCategory, LucideIcon> = {
  lecture: BookOpen,
  exam: ClipboardCheck,
  homework: PencilLine,
  solution: CheckCheck,
  summary: NotebookPen,
  reading: Library,
  other: File,
};

const CATEGORY_TONE: Record<AttachmentCategory, BadgeTone> = {
  lecture: 'primary',
  exam: 'danger',
  homework: 'warning',
  solution: 'success',
  summary: 'primary',
  reading: 'neutral',
  other: 'neutral',
};

export function CategoryBadge({ category, className }: { category: AttachmentCategory; className?: string }) {
  const Icon = CATEGORY_ICON[category];
  return (
    <Badge tone={CATEGORY_TONE[category]} className={cn('h-5 px-2 text-[11px]', className)}>
      <Icon className="size-3" aria-hidden />
      {CATEGORY_LABEL[category]}
    </Badge>
  );
}

const READING_TONE: Record<ReadingTone, BadgeTone> = { neutral: 'neutral', success: 'success', warning: 'warning', primary: 'primary' };

/** How the assistant reads the file: "Yalnızca metin", "Tarandı", "El yazısı taranacak". */
export function ReadingBadge({ file, className }: { file: Pick<LibraryFile, 'kind' | 'mimeType' | 'noHandwriting' | 'textStatus'>; className?: string }) {
  const reading = readingOf(file);
  if (!reading) return null;
  const Icon = reading.tone === 'primary' ? Type : ScanText;
  return (
    <Badge tone={READING_TONE[reading.tone]} title={reading.hint} className={cn('h-5 px-2 text-[11px]', className)}>
      <Icon className="size-3" aria-hidden />
      {reading.label}
    </Badge>
  );
}

const GLYPH_TONE = {
  pdf: 'bg-danger-muted text-danger',
  image: 'bg-success-muted text-success',
  link: 'bg-primary-muted text-primary',
} as const;

/** The file's icon in its type's colour — or the picture itself, when there is one. */
export function FileGlyph({
  file,
  previewUri = null,
  size = 'md',
  className,
}: {
  file: Pick<LibraryFile, 'kind' | 'mimeType' | 'url'>;
  previewUri?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const type = fileTypeOf(file);
  const box = size === 'lg' ? 'size-full' : size === 'sm' ? 'size-8 rounded-lg' : 'size-10 rounded-lg';
  if (type === 'image' && previewUri) {
    return <img src={previewUri} alt="" loading="lazy" className={cn('shrink-0 border border-border bg-surface-muted object-cover', box, className)} />;
  }
  const Icon = type === 'pdf' ? FileText : type === 'image' ? ImageIcon : file.url && siteName(file.url) === 'YouTube' ? CirclePlay : Link2;
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center', box, GLYPH_TONE[type], className)}>
      <Icon className={size === 'lg' ? 'size-9' : size === 'sm' ? 'size-4' : 'size-5'} aria-hidden />
    </span>
  );
}
