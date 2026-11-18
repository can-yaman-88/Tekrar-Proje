import { formatLongDate } from '@shared/lib/date';
import { Badge, Button, Card, CardHeader, CardRow, ErrorState, Skeleton } from '@shared/ui';
import { Globe2 } from 'lucide-react';
import { useTimezoneStatus } from '../model/useTimezoneStatus';

const zoneText = (zone: string | null, offset: string | null): string =>
  zone === null ? 'Bilinmiyor' : offset ? `${zone} (${offset})` : zone;

export function TimezoneCard() {
  const status = useTimezoneStatus();

  return (
    <Card aria-busy={status.state === 'loading'}>
      <CardHeader
        icon={Globe2}
        title="Saat dilimi"
        description="Günlerin bu saat dilimine göre hesaplanır: bugünün görevleri, raporun hangi güne sayıldığı, tekrar zamanları."
        actions={
          status.state === 'synced' ? (
            <Badge tone="success">Eşit</Badge>
          ) : status.state === 'differs' ? (
            <Badge tone="warning">Farklı</Badge>
          ) : null
        }
      />
      {status.state === 'loading' ? (
        <div className="space-y-3 px-5 pb-5">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-5 w-3/5" />
        </div>
      ) : status.state === 'error' ? (
        <ErrorState
          className="py-6"
          title="Profil okunamadı"
          message={status.errorMessage}
          action={{ label: 'Tekrar dene', onClick: status.retry }}
        />
      ) : (
        <>
          <dl className="border-t border-border">
            <CardRow label="Bu tarayıcı">{zoneText(status.browserZone, status.browserOffset)}</CardRow>
            <CardRow label="Profilin">{zoneText(status.profileZone, status.profileOffset)}</CardRow>
            <CardRow label="Senin için bugün">
              {status.studentToday ? formatLongDate(status.studentToday) : 'Hesaplanamadı'}
            </CardRow>
          </dl>
          {status.state === 'differs' ? (
            <div className="flex flex-col gap-3 border-t border-border bg-warning-muted/40 px-5 py-4 sm:flex-row sm:items-center">
              <p className="flex-1 text-sm text-fg">
                Profilindeki saat dilimi bu tarayıcınınkinden farklı. Uygulama her açılışta eşitlemeyi dener; olmadıysa
                buradan tekrar deneyebilirsin.
              </p>
              <Button variant="secondary" loading={status.isSyncing} onClick={status.adoptBrowserZone}>
                Bu tarayıcınınkini kullan
              </Button>
            </div>
          ) : null}
          {status.state === 'browser-unknown' ? (
            <p className="border-t border-border px-5 py-4 text-sm text-fg-muted">
              Bu tarayıcı saat dilimini bildirmiyor; profilindeki değer kullanılmaya devam ediyor.
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}
