import { Button, Card, CardHeader, EmptyState, ErrorState, SegmentedControl, Skeleton } from '@shared/ui';
import { Bug } from 'lucide-react';
import { PERIOD_OPTIONS, type DigestPeriod } from '../model/error-digest.view';
import type { ErrorDigestController } from '../model/useErrorDigestScreen';
import { GroupRowView } from './GroupRowView';

export function ErrorDigestCard({ digest }: { digest: ErrorDigestController }) {
  // Students never see this card, not even while the access check runs.
  if (digest.isCheckingAccess || !digest.isAdmin) return null;

  if (digest.error) {
    return (
      <Card>
        <CardHeader icon={Bug} title="Geliştirici · Hata özeti" />
        <ErrorState
          className="py-6"
          title={digest.error.title}
          message={digest.error.message}
          action={{ label: 'Tekrar dene', onClick: digest.retry }}
        />
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        icon={Bug}
        title="Geliştirici · Hata özeti"
        description="Uygulamada ve sunucuda yaşanan hatalar, gruplanmış halde. Her pazartesi geçen haftanın özeti de oluşur."
      />
      <div className="space-y-4 px-5 pb-5">
        <SegmentedControl<DigestPeriod>
          label="Dönem"
          options={PERIOD_OPTIONS}
          value={digest.period}
          onChange={digest.onPeriod}
        />
        {digest.period === 'weeks' && digest.weeks.length > 0 ? (
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Hafta">
            {digest.weeks.map((week) => (
              <button
                key={week.weekStart}
                type="button"
                role="radio"
                aria-checked={week.isSelected}
                onClick={() => digest.onWeek(week.weekStart)}
                className={
                  week.isSelected
                    ? 'h-8 rounded-full bg-primary px-3 text-[13px] font-medium text-on-primary'
                    : 'h-8 rounded-full border border-border bg-surface px-3 text-[13px] font-medium text-fg-muted hover:text-fg'
                }
              >
                {week.label} · {week.total}
              </button>
            ))}
          </div>
        ) : null}
        {digest.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : digest.view === null ? (
          <EmptyState
            icon={Bug}
            title="Henüz haftalık özet yok"
            message="Özet her pazartesi sabahı geçen haftanın raporlarıyla oluşur. O zamana kadar son 7 güne bakabilirsin."
          />
        ) : (
          <DigestBody digest={digest} />
        )}
      </div>
    </Card>
  );
}

function DigestBody({ digest }: { digest: ErrorDigestController }) {
  const view = digest.view;
  if (!view) return null;
  return (
    <>
      {digest.periodLabel ? <p className="text-[13px] text-fg-muted">{digest.periodLabel}</p> : null}
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {view.tiles.map((tile) => (
          <div key={tile.key} className="flex min-w-14 flex-col-reverse">
            <dt className="text-[12px] text-fg-muted">{tile.label}</dt>
            <dd
              className={
                tile.tone === 'danger'
                  ? 'text-xl font-semibold text-danger'
                  : tile.tone === 'warning'
                    ? 'text-xl font-semibold text-warning'
                    : 'text-xl font-semibold text-fg'
              }
            >
              {tile.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-[13px] text-fg-muted first-letter:uppercase">
        {view.trend} · {view.sourceLine}
      </p>
      {view.versionsLine ? <p className="text-[13px] text-fg-muted">Sürümler: {view.versionsLine}</p> : null}
      <div className="space-y-2">
        {view.groups.map((group) => (
          <GroupRowView key={group.fingerprint} group={group} digest={digest} />
        ))}
      </div>
      {view.moreGroups > 0 ? (
        <p className="text-[13px] text-fg-muted">+ {view.moreGroups} grup daha (ilk 10 gösteriliyor)</p>
      ) : null}
      <Button variant="ghost" size="sm" onClick={digest.retry}>
        Yenile
      </Button>
    </>
  );
}
