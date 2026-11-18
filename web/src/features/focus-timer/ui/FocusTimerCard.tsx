import { confirmAction } from '@shared/lib/confirm';
import { Button, Card, CardHeader, Skeleton } from '@shared/ui';
import { Smartphone, Trash2 } from 'lucide-react';
import type { CodeState, FocusTimerLinkController } from '../model/useFocusTimerLink';

export function FocusTimerCard({ link }: { link: FocusTimerLinkController }) {
  return (
    <Card>
      <CardHeader
        icon={Smartphone}
        title="Focus Timer cihaz bağlantısı"
        description="Focus Timer'da ders, konu ya da görev seçip çalıştığında süre buraya gelir; ders ve konu ekranlarında, haftalık özette görünür. Timer'ı en fazla 5 cihazda kullanabilirsin. Bağlantı yalnızca ders, konu ve görev adlarını okuyup çalışma süresi yazabilir."
      />
      <div className="space-y-3 px-5 pb-5">
        {link.isLoading ? (
          <Skeleton className="h-9 w-full" />
        ) : link.devices.length === 0 ? (
          <p className="text-sm text-fg-muted">Bağlı cihaz yok.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {link.devices.map((device) => (
              <li key={device.id} className="flex items-center gap-3 px-3 py-2.5">
                <Smartphone className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fg">{device.name}</p>
                  <p className="text-[13px] text-fg-muted">{device.status}</p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Trash2}
                  aria-label={`${device.name} bağlantısını kaldır`}
                  loading={link.removingId === device.id}
                  disabled={link.removingId !== null}
                  onClick={() => {
                    void confirmAction({
                      title: `${device.name} kaldırılsın mı?`,
                      message:
                        'Bu cihazdaki Focus Timer bundan sonra süre gönderemez. Şimdiye kadar gelen süreler silinmez.',
                      confirmLabel: 'Kaldır',
                      tone: 'danger',
                    }).then((confirmed) => {
                      if (confirmed) link.onRemove(device.id);
                    });
                  }}
                >
                  Kaldır
                </Button>
              </li>
            ))}
          </ul>
        )}

        {link.code ? <CodePanel code={link.code} link={link} /> : null}

        {link.code?.kind !== 'waiting' ? (
          <Button
            variant={link.devices.length > 0 ? 'secondary' : 'primary'}
            loading={link.isIssuingCode}
            disabled={link.isFull && link.code === null}
            onClick={link.onIssueCode}
          >
            Başka bir cihaz için kod al
          </Button>
        ) : null}
        {link.isFull && link.code === null ? (
          <p className="text-[13px] text-fg-muted">
            5 cihaz bağlı. Yeni bir cihaz bağlamak için önce listeden birini kaldır.
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function CodePanel({ code, link }: { code: CodeState; link: FocusTimerLinkController }) {
  if (code.kind === 'linked') {
    return (
      <div className="space-y-2 rounded-lg bg-success-muted/40 p-3">
        <p className="text-sm font-medium text-success">{code.deviceName} bağlandı.</p>
        <Button variant="ghost" size="sm" onClick={link.onCloseCode}>
          Tamam
        </Button>
      </div>
    );
  }

  if (code.kind === 'expired') {
    return (
      <div className="space-y-2 rounded-lg bg-surface-muted p-3">
        <p className="text-sm text-fg-muted">Kodun süresi doldu. Gerekirse yenisini al.</p>
        <Button variant="ghost" size="sm" onClick={link.onCloseCode}>
          Kapat
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg bg-surface-muted p-3">
      <p className="text-[13px] text-fg-muted">
        Diğer cihazda Focus Timer&apos;ı aç: DATA → TEKRAR → CONNECT WITH CODE, ve bu kodu yaz.
      </p>
      <p
        className="text-center text-2xl font-semibold tracking-[0.25em] text-fg tabular-nums"
        aria-label={code.code.split('').join(' ')}
      >
        {code.code}
      </p>
      <p className="text-center text-[13px] text-fg-muted">
        Bir kez kullanılır; son geçerlilik saati {code.validUntil}. Cihaz bağlanınca yukarıda görünür.
      </p>
      <Button variant="ghost" size="sm" onClick={link.onCloseCode}>
        Vazgeç
      </Button>
    </div>
  );
}
