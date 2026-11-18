import { eventLabel, isActionable, LMS_KIND_LABEL, type LmsEvent } from '@entities/lms';
import { filePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, CheckButton } from '@shared/ui';
import { CalendarClock, ExternalLink, FileText, Megaphone, NotebookPen, Paperclip, X } from 'lucide-react';
import { Link } from 'react-router';

const KIND_ICON = { assignment: NotebookPen, announcement: Megaphone, event: CalendarClock } as const;

const ago = (iso: string | null): string | null => {
  if (!iso) return null;
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes <= 1 ? 'az önce' : `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} sa önce`;
  return `${Math.round(hours / 24)} gün önce`;
};

export interface LmsEventItemProps {
  event: LmsEvent;
  checked: boolean;
  onToggle: () => void;
  onIgnore: () => void;
  /** The Today strip: one line of suggestion, no text of the update. */
  compact?: boolean;
}

/** One school update: what it says, what the radar suggests, its files, and its tick. */
export function LmsEventItem({ event, checked, onToggle, onIgnore, compact = false }: LmsEventItemProps) {
  const Icon = KIND_ICON[event.kind];
  const actionable = isActionable(event);
  return (
    <article className={cn('flex gap-3 rounded-xl border border-border bg-surface p-3', checked && 'border-primary/50 bg-primary-muted/30')}>
      <div className="pt-0.5">
        {actionable ? (
          <CheckButton size="sm" checked={checked} onToggle={onToggle} label={`"${event.title}" önerisini uygulanacaklara ${checked ? 'alma' : 'al'}`} />
        ) : (
          <span className="grid size-5 place-items-center text-fg-subtle" title="Yalnızca bilgi">
            <Icon className="size-4" aria-hidden />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={event.kind === 'assignment' ? 'primary' : event.kind === 'event' ? 'warning' : 'neutral'} className="h-5 px-2 text-[11px]">
            {LMS_KIND_LABEL[event.kind]}
          </Badge>
          <p className="min-w-0 truncate text-sm font-semibold text-fg">{eventLabel(event)}</p>
          {event.revision > 1 ? <Badge tone="warning" className="h-5 px-2 text-[11px]">güncellendi</Badge> : null}
          {event.reverted ? <Badge tone="neutral" className="h-5 px-2 text-[11px]">geri alındı</Badge> : null}
          {!compact ? <span className="text-[11px] text-fg-subtle">{ago(event.postedAt ?? event.updatedAt)}</span> : null}
        </div>
        <p className="text-[13px] text-fg">{event.summary}</p>
        {actionable ? (
          <ul className="space-y-0.5">
            {(compact ? event.lines.slice(0, 2) : event.lines).map((line) => (
              <li key={line} className="text-[13px] text-fg-muted">
                <span aria-hidden>👉 </span>
                {line}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-fg-subtle">Planda değişecek bir şey yok; bilgi için.</p>
        )}
        {!compact && event.files.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {event.files.map((file) =>
              file.attachmentId ? (
                <li key={file.name}>
                  <Link
                    to={filePath(file.attachmentId)}
                    className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 text-[12px] text-fg hover:bg-surface-hover"
                  >
                    <FileText className="size-3.5 text-primary" aria-hidden /> {file.name} <span className="text-fg-subtle">indirildi</span>
                  </Link>
                </li>
              ) : file.url ? (
                <li key={file.name}>
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 text-[12px] text-fg-muted hover:bg-surface-hover"
                  >
                    <Paperclip className="size-3.5" aria-hidden /> {file.name} <span className="text-fg-subtle">Moodle'da</span>
                  </a>
                </li>
              ) : null,
            )}
          </ul>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {event.url ? (
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Moodle'da aç"
            title="Moodle'da aç"
            className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <ExternalLink className="size-4" aria-hidden />
          </a>
        ) : null}
        <button
          type="button"
          onClick={onIgnore}
          aria-label={`"${event.title}" güncellemesini yoksay`}
          title="Yoksay"
          className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </article>
  );
}
