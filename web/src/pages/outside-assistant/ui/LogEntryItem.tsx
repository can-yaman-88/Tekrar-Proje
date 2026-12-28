import { APP } from '@domain/app-name';
import {
  canvasTarget,
  durationText,
  type OutsideLogEntry,
  OUTSIDE_TOOL_KIND_LABEL,
  readableDetail,
  timeOf,
} from '@entities/outside-ai';
import { assistantThreadPath, documentPath, outsideConversationPath, quizPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, IconButton, Spinner } from '@shared/ui';
import {
  BookOpenText,
  ChevronDown,
  CircleCheck,
  CircleX,
  Eye,
  EyeOff,
  FileText,
  Layers,
  MessagesSquare,
  Pencil,
  Pin,
  PinOff,
  Play,
  ScrollText,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { FAMILY_LABEL, KIND_ICON } from './icons';

function StatusIcon({ entry }: { entry: OutsideLogEntry }) {
  if (entry.status === 'running') return <Spinner className="size-4 text-primary" />;
  if (entry.status === 'failed') return <CircleX className="size-4 text-danger" aria-label="hata" />;
  return <CircleCheck className="size-4 text-success" aria-label="tamamlandı" />;
}

/** One step of the expanded entry, on a shared rail like the assistant's thinking steps. */
function Step({ icon: Icon, tone = 'muted', children }: { icon: LucideIcon; tone?: 'muted' | 'danger' | 'success'; children: ReactNode }) {
  return (
    <li className="relative flex gap-3 pb-3 last:pb-0">
      <span
        className={cn(
          'relative z-10 mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-surface ring-1 ring-border',
          tone === 'danger' && 'text-danger ring-danger/40',
          tone === 'success' && 'text-success ring-success/40',
          tone === 'muted' && 'text-fg-muted',
        )}
      >
        <Icon className="size-3" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-xs leading-relaxed text-fg-muted">{children}</div>
    </li>
  );
}

export interface LogEntryItemProps {
  entry: OutsideLogEntry;
  selecting: boolean;
  selected: boolean;
  onToggleSelected: () => void;
  onOpen: () => void;
  onToggleRead: () => void;
  onTogglePin: () => void;
  onRemove: () => void;
  /** Hides the AI's name when the group already says it. */
  showClient: boolean;
  /** Opens with its steps showing (the newest step of a conversation being followed). */
  defaultOpen?: boolean;
  /** Offers "Bu konuşmayı izle"; off where the page already follows that conversation. */
  showWatch?: boolean;
}

/**
 * One tool call of an outside AI: a single line that says what it did, and
 * under it, when opened, the steps — started, what Tekrar wrote, the summary,
 * what changed, the cards it left, how it ended.
 */
export function LogEntryItem({
  entry,
  selecting,
  selected,
  onToggleSelected,
  onOpen,
  onToggleRead,
  onTogglePin,
  onRemove,
  showClient,
  defaultOpen = false,
  showWatch = true,
}: LogEntryItemProps) {
  const [open, setOpen] = useState(defaultOpen);
  const opened = canvasTarget(entry);
  const KindIcon = KIND_ICON[entry.kind];
  const title = entry.action ?? entry.label;
  const subtitle = entry.action && entry.label !== entry.action ? entry.label : null;
  const detail = readableDetail(entry.detail);
  const duration = durationText(entry.durationMs);
  const screens = entry.screens.map((family) => FAMILY_LABEL[family] ?? family);
  const bodyId = `log-entry-${entry.key}`;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !entry.read) onOpen();
  };

  return (
    <li
      className={cn(
        'rounded-xl border transition-colors',
        entry.status === 'failed' ? 'border-danger/30 bg-danger-muted/15' : 'border-border bg-surface',
        selected && 'border-primary ring-2 ring-primary-muted',
      )}
    >
      <div className="flex items-start gap-2 p-3 sm:gap-3 sm:p-3">
        {selecting ? (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`"${title}" satırını seç`}
            className="mt-2 size-4 shrink-0 accent-[var(--primary)]"
          />
        ) : null}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-lg text-left focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
        >
          <span className="mt-0.5 shrink-0">
            <StatusIcon entry={entry} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <KindIcon className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
              <span className={cn('text-sm text-fg', !entry.read && 'font-semibold')}>{title}</span>
              {!entry.read ? <span className="size-2 rounded-full bg-primary" aria-label="okunmadı" /> : null}
              {entry.pinned ? <Pin className="size-3.5 text-primary" aria-label="sabit" /> : null}
              {entry.cardCount > 0 ? (
                <Badge tone="primary">
                  <Layers className="size-3" aria-hidden /> {entry.cardCount} kart
                </Badge>
              ) : null}
              {entry.status === 'failed' ? <Badge tone="danger">Hata</Badge> : null}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
              <span className="tabular-nums">{timeOf(entry.startedAt)}</span>
              {showClient ? <span>· {entry.client}</span> : null}
              {duration ? <span>· {duration}</span> : null}
              {subtitle ? <span className="min-w-0 truncate">· {subtitle}</span> : null}
            </span>
          </span>
          <ChevronDown
            className={cn('mt-1 size-4 shrink-0 text-fg-muted transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </div>

      {open ? (
        <div id={bodyId} className="border-t border-border px-3 pt-3 pb-3 sm:px-4">
          <ol className="relative before:absolute before:top-2 before:bottom-2 before:left-2.5 before:w-px before:bg-border">
            <Step icon={Play}>
              <span className="text-fg">{entry.client}</span> başladı · {timeOf(entry.startedAt)}
              <span className="block text-xs text-fg-muted">{OUTSIDE_TOOL_KIND_LABEL[entry.kind]}</span>
            </Step>
            {subtitle ? <Step icon={KindIcon}>{subtitle}</Step> : null}
            {detail ? (
              <Step icon={entry.status === 'failed' ? CircleX : BookOpenText} tone={entry.status === 'failed' ? 'danger' : 'muted'}>
                <p className={cn('whitespace-pre-wrap', entry.status === 'failed' ? 'text-danger' : 'text-fg')}>
                  {detail.length > 900 ? `${detail.slice(0, 900)}…` : detail}
                </p>
              </Step>
            ) : null}
            {entry.cardCount > 0 ? (
              <Step icon={Layers}>
                {entry.cardCount === 1 ? 'Bir kart bıraktı.' : `${entry.cardCount} kart bıraktı.`} Onay bekleyenler sağdaki
                “Bekleyen onaylar” bölümünde.
              </Step>
            ) : null}
            {screens.length > 0 ? (
              <Step icon={Pencil}>
                Şunları değiştirdi: <span className="text-fg">{screens.join(', ')}</span>. Bu ekranlar kendiliğinden yenilendi.
              </Step>
            ) : entry.changed && entry.kind !== 'read' ? (
              <Step icon={Pencil}>{APP.at} bir şey ekledi ya da değiştirdi.</Step>
            ) : entry.kind === 'read' ? (
              <Step icon={Eye}>Yalnızca okudu, hiçbir şeyi değiştirmedi.</Step>
            ) : null}
            <Step
              icon={entry.status === 'failed' ? CircleX : entry.status === 'running' ? Play : CircleCheck}
              tone={entry.status === 'failed' ? 'danger' : entry.status === 'done' ? 'success' : 'muted'}
            >
              {entry.status === 'running'
                ? 'Hâlâ sürüyor…'
                : entry.status === 'failed'
                  ? `Hata ile bitti${entry.endedAt ? ` · ${timeOf(entry.endedAt)}` : ''}`
                  : `Tamamlandı${entry.endedAt ? ` · ${timeOf(entry.endedAt)}` : ''}${duration ? ` · ${duration} sürdü` : ''}`}
            </Step>
          </ol>

          <div className="mt-3 flex flex-wrap items-center gap-1">
            {opened && entry.messageId ? (
              <Link
                to={opened.kind === 'quiz' ? quizPath(entry.messageId) : documentPath(entry.messageId)}
                className="inline-flex h-8 items-center gap-2 rounded-md px-3 text-xs font-medium text-primary hover:bg-primary-muted"
              >
                <FileText className="size-4" aria-hidden /> {opened.label}
              </Link>
            ) : null}
            {entry.threadId && showWatch ? (
              <Link
                to={outsideConversationPath(entry.threadId, entry.sessionId)}
                className="inline-flex h-8 items-center gap-2 rounded-md px-3 text-xs text-primary hover:bg-primary-muted"
              >
                <ScrollText className="size-4" aria-hidden /> Bu konuşmayı izle
              </Link>
            ) : null}
            {entry.threadId ? (
              <Link
                to={assistantThreadPath(entry.threadId, entry.messageId)}
                className="inline-flex h-8 items-center gap-2 rounded-md px-3 text-xs text-fg-muted hover:bg-surface-hover hover:text-fg"
              >
                <MessagesSquare className="size-4" aria-hidden /> Sohbette aç
              </Link>
            ) : null}
            <span className="ml-auto flex items-center gap-1">
              <IconButton
                icon={entry.read ? EyeOff : Eye}
                label={entry.read ? 'Okunmadı yap' : 'Okundu say'}
                size="sm"
                onClick={onToggleRead}
              />
              <IconButton icon={entry.pinned ? PinOff : Pin} label={entry.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'} size="sm" onClick={onTogglePin} />
              <IconButton icon={Trash2} label="Sil" size="sm" onClick={onRemove} />
            </span>
          </div>
        </div>
      ) : null}
    </li>
  );
}

