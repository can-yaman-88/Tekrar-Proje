import { isActionable } from '@entities/lms';
import { describeError } from '@shared/lib/errors';
import { Button, Callout, Skeleton } from '@shared/ui';
import { CheckCheck, GraduationCap, X } from 'lucide-react';
import type { LmsInboxController } from '../model/useLmsInbox';
import { ApplyResult } from './ApplyResult';
import { LmsDismissedFold } from './LmsDismissedFold';
import { LmsEventItem } from './LmsEventItem';

/** The Radar page's school inbox: every waiting update, ticked ones applied together; the dismissed ones under it. */
export function LmsInboxList({ inbox }: { inbox: LmsInboxController }) {
  if (inbox.loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (inbox.error) return <Callout tone="danger" title="Okul güncellemeleri okunamadı">{describeError(inbox.error).message}</Callout>;

  const actionable = inbox.inbox.filter(isActionable).length;
  return (
    <div className="space-y-3">
      {inbox.result ? <ApplyResult result={inbox.result} onClose={inbox.clearResult} /> : null}
      {inbox.inbox.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <GraduationCap className="size-6 text-primary" aria-hidden />
          <p className="text-sm text-fg">Okuldan bekleyen bir şey yok.</p>
          <p className="text-[13px] text-fg-muted">Yeni ödev, duyuru ya da sınav tarihi gelince burada ve Bugün ekranında görünür.</p>
        </div>
      ) : (
        <>
          <ul className="space-y-2" aria-label="Okuldan gelen güncellemeler">
            {inbox.inbox.map((event) => (
              <li key={event.id}>
                <LmsEventItem
                  event={event}
                  checked={inbox.selectedIds.has(event.id)}
                  onToggle={() => inbox.toggle(event)}
                  onIgnore={() => inbox.ignore([event.id])}
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            {actionable > 0 ? (
              <Button icon={CheckCheck} loading={inbox.applying} disabled={inbox.selectedCount === 0} onClick={() => inbox.applySelected()}>
                Seçilenleri uygula ({inbox.selectedCount})
              </Button>
            ) : null}
            <Button variant="ghost" icon={X} onClick={() => inbox.ignore(inbox.inbox.filter((event) => !inbox.selectedIds.has(event.id)).map((event) => event.id))}>
              Seçilmeyenleri yoksay
            </Button>
          </div>
        </>
      )}
      <LmsDismissedFold showAttendance={inbox.showAttendance} />
    </div>
  );
}
