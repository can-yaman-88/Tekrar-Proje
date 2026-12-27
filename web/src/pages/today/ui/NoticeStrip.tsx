import { StudentQuestionList } from '@entities/outside-ai';
import { LmsInboxStrip } from '@features/lms-inbox';
import { cardsPath, paths, welcomePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, buttonStyles, IconButton } from '@shared/ui';
import { ChevronDown, ChevronUp, CircleAlert, Info, TriangleAlert, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { Notice, NoticeId } from '../model/notices';
import type { TodayPageModel } from '../model/useTodayPage';

const LOOK = {
  danger: { Icon: CircleAlert, tone: 'text-danger' },
  warning: { Icon: TriangleAlert, tone: 'text-warning' },
  info: { Icon: Info, tone: 'text-fg-muted' },
} as const;

type NoticesModel = TodayPageModel['notices'];

/** One notice: a line with what to do about it, and what it holds once opened. */
function NoticeRow({ notice, action, body, onDismiss }: { notice: Notice; action?: ReactNode; body?: ReactNode; onDismiss?: { label: string; onClick: () => void } }) {
  const [open, setOpen] = useState(false);
  const { Icon, tone } = LOOK[notice.tone];
  return (
    <li className="border-t border-border px-4 py-2 first:border-t-0">
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
        <Icon className={cn('size-4 shrink-0', tone)} aria-hidden />
        <p role={notice.tone === 'info' ? undefined : 'alert'} className="min-w-40 flex-1 text-sm text-fg">
          {notice.title}
        </p>
        <span className="ml-auto flex items-center gap-1">
          {body ? (
            <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Gizle' : 'Göster'}
            </Button>
          ) : (
            action
          )}
          {onDismiss ? <IconButton icon={X} size="sm" label={onDismiss.label} onClick={onDismiss.onClick} /> : null}
        </span>
      </div>
      {body && open ? <div className="pt-1 pb-3 text-sm text-fg-muted sm:pl-7">{body}</div> : null}
    </li>
  );
}

/**
 * What Bugün has to say, in one line above the work: the most pressing notice,
 * with the others behind "2 uyarı daha".
 */
export function NoticeStrip({ notices, onRetry, onOpenBacklog }: { notices: NoticesModel; onRetry: () => void; onOpenBacklog: () => void }) {
  const [all, setAll] = useState(false);
  const { list } = notices;
  const setupStep = notices.setup.progress?.next?.id;
  if (list.length === 0) return null;

  const link = (to: string, label: string) => (
    <Link to={to} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
      {label}
    </Link>
  );
  const parts: Record<NoticeId, { action?: ReactNode; body?: ReactNode; onDismiss?: { label: string; onClick: () => void } }> = {
    stale: {
      action: (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Yenile
        </Button>
      ),
    },
    setup: {
      action: link(setupStep ? welcomePath(setupStep) : paths.welcome, 'Devam et'),
      onDismiss: { label: 'Bir daha gösterme', onClick: notices.setup.close },
    },
    pressure: { body: <p>{notices.pressureMessage}</p>, onDismiss: { label: 'Bugün için kapat', onClick: notices.onHidePressure } },
    question: { body: <StudentQuestionList questions={notices.questions} /> },
    late: {
      action: (
        <Button size="sm" variant="ghost" onClick={onOpenBacklog}>
          Gözden geçir
        </Button>
      ),
    },
    school: { body: <LmsInboxStrip inbox={notices.inbox} /> },
    gap: { action: link(paths.checkIn, 'Şimdi yaz') },
    drafts: { action: link(cardsPath({ drafts: true }), 'Bak') },
  };

  const shown = all ? list : list.slice(0, 1);
  const more = list.length - 1;
  return (
    <section aria-label="Uyarılar" className="rounded-xl border border-border bg-surface">
      <ul>
        {shown.map((notice) => (
          <NoticeRow key={notice.id} notice={notice} {...parts[notice.id]} />
        ))}
      </ul>
      {more > 0 ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="flex h-8 w-full items-center justify-center gap-1 rounded-b-xl border-t border-border text-xs font-medium text-fg-muted hover:bg-surface-hover hover:text-fg pointer-coarse:h-11"
        >
          {all ? 'Daha az göster' : `${more} uyarı daha`}
          {all ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
        </button>
      ) : null}
    </section>
  );
}
