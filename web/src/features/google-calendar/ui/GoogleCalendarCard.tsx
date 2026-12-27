import { seenLabel } from '@entities/outside-ai';
import { confirmAction } from '@shared/lib/confirm';
import { paths } from '@shared/config';
import { Badge, Button, Callout, Card, CardBody, CardHeader, Skeleton } from '@shared/ui';
import { CalendarDays, Link2, RefreshCw, Unlink } from 'lucide-react';
import { Link } from 'react-router';
import { useGoogleCalendar } from '../model/useGoogleCalendar';

/**
 * Settings → Google Takvim eşitlemesi (5.2, KARARLAR #6):
 * Connects a separate "Tekrar" calendar under scope `calendar.app.created`,
 * syncs exams (90 & 30 min reminders), homework/lab deadlines, and optional 5.1 schedule.
 */
export function GoogleCalendarCard() {
  const cal = useGoogleCalendar();
  const status = cal.status;

  return (
    <Card id="google-takvim">
      <CardHeader
        icon={CalendarDays}
        title="Google Takvim eşitlemesi"
        description='Sınavlarını (90 dk ve 30 dk bildirimle), ödev/lab teslimlerini ve istersen sabit ders programını ayrı bir "Tekrar" takvimine tek yönlü eşitler. Kişisel takvimlerine erişmez.'
        actions={
          status?.connected ? (
            <Badge tone="success">Bağlı · {status.syncedCount} etkinlik</Badge>
          ) : (
            <Badge tone="neutral">Bağlı değil</Badge>
          )
        }
      />
      <CardBody className="space-y-4">
        {cal.isLoading ? (
          <Skeleton className="h-16" />
        ) : cal.loadError ? (
          <Callout tone="warning" title="Google Takvim durumu okunamadı">
            <p className="text-xs text-fg-muted">{cal.loadError}</p>
          </Callout>
        ) : status ? (
          <>
            {status.lastError ? (
              <Callout tone="danger" title="Son eşitleme hatası">
                <p className="text-xs text-fg">{status.lastError}</p>
              </Callout>
            ) : null}

            {!status.connected && !status.hasClient ? (
              <Callout tone="info" title="Önce Google OAuth istemcisi gerekiyor">
                <p className="text-xs text-fg-muted">
                  Takvim bağlantısı Gmail radarıyla aynı Google OAuth istemcisini kullanır.{' '}
                  <Link to={paths.radar} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    Okul takvimi sayfasından
                  </Link>{' '}
                  istemci kimliği ve sırrını kaydettikten sonra buradan bağlanabilirsin.
                </p>
              </Callout>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-3 text-xs text-fg-muted">
              <div className="space-y-0.5">
                <p className="font-medium text-fg">
                  Takvim: <span className="font-semibold">{status.calendarName}</span>
                </p>
                <p>
                  Son eşitleme: {status.lastSyncAt ? seenLabel(status.lastSyncAt) : 'henüz yapılmadı'}
                  {status.dirtyAt ? ' · yeni değişiklik sırada (≤ 5 dk)' : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {status.connected ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={RefreshCw}
                      loading={cal.isSyncing}
                      onClick={cal.onRun}
                    >
                      Şimdi eşitle
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Unlink}
                      loading={cal.isDisconnecting}
                      onClick={() =>
                        void confirmAction({
                          title: 'Google Takvim bağlantısı kesilsin mi?',
                          message:
                            'Tekrar artık Google Takvim\'e yazmaz ve takvim jetonu kasadan silinir. Google Takvim\'de oluşmuş "Tekrar" takvimi kalır.',
                          confirmLabel: 'Bağlantıyı kes',
                          tone: 'danger',
                        }).then((ok) => {
                          if (ok) cal.onDisconnect();
                        })
                      }
                    >
                      Bağlantıyı kes
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    icon={Link2}
                    disabled={!status.hasClient}
                    loading={cal.isConnecting}
                    onClick={cal.onConnect}
                  >
                    Google Takvim&apos;i bağla
                  </Button>
                )}
              </div>
            </div>

            {status.connected ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-surface-muted p-3">
                <input
                  type="checkbox"
                  checked={status.syncSchedule}
                  disabled={cal.isUpdatingSetting}
                  onChange={(event) => cal.onToggleSyncSchedule(event.target.checked)}
                  className="mt-1 size-4 accent-primary"
                />
                <span>
                  <span className="block text-sm font-medium text-fg">Sabit ders programını da eşitle</span>
                  <span className="block text-xs text-fg-muted">
                    Açıkken katıldığın haftalık ders/blok oturumları (iptal edilen günler hariç) önümüzdeki 28 gün için &ldquo;Tekrar&rdquo; takvimine yazılır.
                  </span>
                </span>
              </label>
            ) : null}
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}
