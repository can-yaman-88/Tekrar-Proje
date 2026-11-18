import { Badge, Button, Callout, Skeleton } from '@shared/ui';
import type { ErrorDigestController } from '../model/useErrorDigestScreen';
import type { GroupRow } from '../model/error-digest.view';

const STATUS_TONE = {
  regression: 'danger',
  new: 'warning',
  resolved: 'success',
  open: 'neutral',
} as const;

export function GroupRowView({ group, digest }: { group: GroupRow; digest: ErrorDigestController }) {
  const isOpen = digest.expanded === group.fingerprint;
  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => digest.onToggleGroup(group.fingerprint)}
        className="block w-full space-y-0.5 p-3 text-left hover:bg-surface-hover"
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{group.place}</span>
          <Badge tone={STATUS_TONE[group.status]}>{group.statusLabel}</Badge>
        </span>
        <span className="line-clamp-3 text-[13px] text-fg">
          {group.message}
        </span>
        <span className="block text-[13px] text-fg-muted">
          {group.origin} · {group.countLabel} · {group.seenLabel}
        </span>
      </button>
      {isOpen ? (
        <div className="space-y-2 border-t border-border p-3">
          {digest.detail.isLoading ? <Skeleton className="h-14 w-full" /> : null}
          {digest.detail.error ? <Callout tone="danger">{digest.detail.error}</Callout> : null}
          {digest.detail.note ? <p className="text-[13px] text-fg-muted">Not: {digest.detail.note}</p> : null}
          {digest.detail.reports.map((report) => (
            <div key={report.id} className="space-y-0.5 rounded-md bg-surface-muted p-2">
              <p className="text-[12px] text-fg-muted">
                {report.timeLabel}
                {report.reporter ? ` · #${report.reporter}` : ''}
              </p>
              <p className="text-[13px] text-fg">{report.message}</p>
              {report.facts.length > 0 ? <p className="text-[12px] text-fg-muted">{report.facts.join(' · ')}</p> : null}
              {report.stack ? (
                <pre className="overflow-x-auto font-mono text-[11px] leading-4 text-fg-muted">{report.stack}</pre>
              ) : null}
            </div>
          ))}
          <Button
            variant={group.isResolved ? 'ghost' : 'secondary'}
            size="sm"
            loading={digest.resolvingFingerprint === group.fingerprint}
            onClick={() => digest.onResolve(group.fingerprint, !group.isResolved)}
          >
            {group.isResolved ? 'Yeniden aç' : 'Düzeltildi olarak işaretle'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
