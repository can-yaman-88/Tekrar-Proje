import { APP_NAME } from '@domain/app-name';
import { seenLabel } from '@entities/outside-ai';
import { useModuleOpen } from '@entities/profile';
import { confirmAction } from '@shared/lib/confirm';
import { paths } from '@shared/config';
import { Badge, Button, Callout, Card, CardBody, CardHeader, Skeleton } from '@shared/ui';
import { CalendarDays, Link2, RefreshCw, Unlink } from 'lucide-react';
import { Link } from 'react-router';
import { useGoogleCalendar } from '../model/useGoogleCalendar';

/**
 * Settings → Google Takvim eşitlemesi (5.2, KARARLAR #6):
 * Connects a separate calendar of the app's own under scope `calendar.app.created`,
 * syncs exams (90 & 30 min reminders), homework/lab deadlines, and optional 5.1 schedule.
 */
export function GoogleCalendarCard() {
  const cal = useGoogleCalendar();
  const status = cal.status;
  const gmailOpen = useModuleOpen('gmail_radar');

  return (
    <Card id="google-takvim">
      <CardHeader
        icon={CalendarDays}
        title="Google Takvim eşitlemesi"
        description={`Sınavlarını (90 dk ve 30 dk bildirimle), ödev/lab teslimlerini ve istersen sabit ders programını ayrı bir "${status?.calendarName ?? APP_NAME}" takvimine tek yönlü eşitler. Kişisel takvimlerine erişmez.`}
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
                  {gmailOpen ? null : 'Gmail radarı hesabında kapalı: önce yukarıdaki “Kullandığın bölümler”den aç. '}
                  <Link to={paths.radar} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    Okul takvimi sayfasından
                  </Link>{' '}
                  istemci kimliği ve sırrını kaydettikten sonra buradan bağlanabilirsin. Kurarken Google Calendar API’yi de etkinleştir.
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
                            `${APP_NAME} artık Google Takvim'e yazmaz, takvim anahtarı kasadan silinir ve Google'daki izin geri verilir (Gmail radarın da bağlıysa izin onunla ortak olduğu için kalır). Google Takvim'de oluşmuş "${status.calendarName}" takvimi durur; yeniden bağlanırsan aynı takvime yazılır.`,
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
                    Açıkken katıldığın haftalık ders/blok oturumları (iptal edilen günler hariç) önümüzdeki 28 gün için &ldquo;{status.calendarName}&rdquo; takvimine yazılır.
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
