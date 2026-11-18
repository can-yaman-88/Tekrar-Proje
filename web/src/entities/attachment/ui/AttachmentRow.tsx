import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { CirclePlay, FileText, Image as ImageIcon, Link2, Star } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { describeAttachment, isImage, isPdf, siteName, type Attachment } from '../domain/attachment';

export interface AttachmentRowProps {
  attachment: Attachment;
  /** A picture to show in place of the icon (a signed address). */
  previewUri?: string | null;
  /** Shows where it came from: "· Hafta 3 problemleri". */
  showTask?: boolean;
  busy?: boolean;
  onOpen: (attachment: Attachment) => void;
  /** The "⋯" menu, drawn by whoever knows what can be done with it. */
  menu?: ReactNode;
}

function IconOf({ attachment }: { attachment: Attachment }) {
  const className = 'size-5';
  if (attachment.kind === 'link') {
    return attachment.url && siteName(attachment.url) === 'YouTube' ? (
      <CirclePlay className={className} aria-hidden />
    ) : (
      <Link2 className={className} aria-hidden />
    );
  }
  return isPdf(attachment) ? <FileText className={className} aria-hidden /> : <ImageIcon className={className} aria-hidden />;
}

export const AttachmentRow = memo(function AttachmentRow({
  attachment,
  previewUri = null,
  showTask = false,
  busy = false,
  onOpen,
  menu,
}: AttachmentRowProps) {
  const meta = [describeAttachment(attachment)];
  if (isPdf(attachment) && attachment.noHandwriting) meta.push('el yazısı yok');
  if (showTask && attachment.taskTitle) meta.push(attachment.taskTitle);
  if (attachment.isPending) meta.push(attachment.kind === 'file' ? 'yükleniyor…' : 'kaydediliyor…');

  return (
    <li className="group flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onOpen(attachment)}
        disabled={busy || attachment.isPending}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-hover disabled:cursor-progress"
      >
        {isImage(attachment) && previewUri ? (
          <img
            src={previewUri}
            alt=""
            loading="lazy"
            className="size-11 shrink-0 rounded-lg border border-border bg-surface-muted object-cover"
          />
        ) : (
          <span
            className={cn(
              'inline-flex size-11 shrink-0 items-center justify-center rounded-lg',
              attachment.kind === 'link' ? 'bg-surface-muted text-fg-muted' : 'bg-primary-muted text-primary',
            )}
          >
            <IconOf attachment={attachment} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium text-fg">
            {attachment.starredAt ? <Star className="mr-1 inline size-3.5 fill-warning align-[-2px] text-warning" aria-label="Yıldızlı" /> : null}
            {attachment.title}
          </span>
          <span className={cn('block truncate text-xs', attachment.isPending ? 'text-warning' : 'text-fg-muted')}>
            {meta.join(' · ')}
          </span>
        </span>
        {busy || attachment.isPending ? <Spinner className="text-primary" /> : null}
      </button>
      {menu && !attachment.isPending ? menu : null}
    </li>
  );
});
