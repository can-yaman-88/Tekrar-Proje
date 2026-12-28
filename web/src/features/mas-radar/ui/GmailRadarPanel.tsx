import { RADAR_CATEGORY_LABEL, senderName, type RadarAlert } from '@entities/mas';
import { useModuleOpen } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { Badge, Button, Callout, Menu, MenuItem, PasswordField, Skeleton, TextField } from '@shared/ui';
import { ExternalLink, Inbox, ListPlus, Link2, MailCheck, MoreHorizontal, Radar, RefreshCw, ShieldCheck, Unplug, X } from 'lucide-react';
import { useState } from 'react';
import type { GmailRadarController } from '../model/useGmailRadar';

const ago = (iso: string): string => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes <= 1 ? 'az önce' : `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} sa önce`;
  return `${Math.round(hours / 24)} gün önce`;
};

/** 📬 Gmail Radarı: read-only alerts, and the way to connect Gmail in the first place. */
export function GmailRadarPanel({ radar }: { radar: GmailRadarController }) {
  return (
    <section aria-labelledby="mas-radar-title" className="neon-panel flex min-w-0 flex-col">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <Radar className="size-[18px] text-fg-muted neon-blink" aria-hidden />
        <h2 id="mas-radar-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Gmail Radarı
        </h2>
        {radar.stage === 'connected' ? (
          <Badge tone="success" className="font-mono">
            {radar.alerts.length} bekliyor
          </Badge>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {radar.stage === 'connected' ? (
            <>
              <Button size="sm" variant="secondary" icon={RefreshCw} loading={radar.isScanning} onClick={radar.runScan}>
                Tara
              </Button>
              <Menu
                label="Gmail bağlantısı"
                trigger={(props) => (
                  <button {...props} aria-label="Gmail bağlantısı" className="grid size-8 place-items-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg">
                    <MoreHorizontal className="size-4" aria-hidden />
                  </button>
                )}
              >
                <MenuItem
                  icon={Unplug}
                  onSelect={async () => {
                    const ok = await confirmAction({
                      title: 'Gmail bağlantısı kesilsin mi?',
                      message: 'Yenileme anahtarı kasadan silinir. Radardaki uyarılar ve görevlerin durur.',
                      confirmLabel: 'Bağlantıyı kes',
                      tone: 'danger',
                    });
                    if (ok) radar.disconnect(false);
                  }}
                >
                  Bağlantıyı kes
                </MenuItem>
              </Menu>
            </>
          ) : null}
        </div>
      </header>
      <div className="flex-1 space-y-4 p-4">
        <RadarBody radar={radar} />
        {/* Alerts already on the radar stay, connected or not. */}
        {(radar.stage === 'setup' || radar.stage === 'connect') && radar.alerts.length > 0 ? <AlertCards radar={radar} /> : null}
      </div>
    </section>
  );
}

function RadarBody({ radar }: { radar: GmailRadarController }) {
  switch (radar.stage) {
    case 'loading':
      return (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      );
    case 'needs_db':
      return <Callout tone="warning" title="Veritabanı güncellemesi gerekiyor">MAS tabloları henüz yok: önce `supabase db push`.</Callout>;
    case 'setup':
      return <GmailSetup radar={radar} />;
    case 'connect':
      return (
        <div className="space-y-4">
          <p className="text-sm text-fg-muted">
            OAuth istemcisi hazır{radar.clientHint ? ` (${radar.clientHint}…)` : ''}. Bağlanınca radar yalnızca birincil gelen kutunun son 7 gününü{' '}
            <strong className="text-fg">okur</strong>; mail gönderemez, silemez, etiketleyemez.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button icon={Link2} loading={radar.isConnecting} onClick={radar.startConnect}>
              Gmail'i bağla
            </Button>
            {radar.clientSource === 'own' ? (
              <Button
                variant="ghost"
                onClick={async () => {
                  const ok = await confirmAction({
                    title: 'İstemci silinsin mi?',
                    message: 'Kasadaki istemci kimliği ve gizli anahtar silinir; yenisini girebilirsin.',
                    confirmLabel: 'Sil',
                    tone: 'danger',
                  });
                  if (ok) radar.disconnect(true);
                }}
              >
                İstemciyi değiştir
              </Button>
            ) : null}
          </div>
          {radar.lastScanError ? <p className="text-xs text-warning">{radar.lastScanError}</p> : null}
        </div>
      );
    case 'connected':
      return <AlertList radar={radar} />;
  }
}

function AlertList({ radar }: { radar: GmailRadarController }) {
  if (radar.alertsLoading) return <Skeleton className="h-20 w-full" />;
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
        <ShieldCheck className="size-3.5 text-fg-muted" aria-hidden />
        <span>salt-okunur · {radar.email ?? 'Gmail'}</span>
        <span aria-hidden>·</span>
        <span>{radar.lastScanAt ? `son tarama ${ago(radar.lastScanAt)}` : 'henüz taranmadı'}</span>
      </p>
      {radar.lastScanError ? <p className="text-xs text-warning">{radar.lastScanError}</p> : null}
      {radar.alerts.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <MailCheck className="size-6 text-fg-muted" aria-hidden />
          <p className="text-sm text-fg">Radar temiz.</p>
          <p className="text-xs text-fg-muted">Yanıt bekleyen ya da kaçırmaman gereken bir mail yok. "Tara" ile yeniden bak.</p>
        </div>
      ) : (
        <AlertCards radar={radar} />
      )}
    </div>
  );
}

function AlertCards({ radar }: { radar: GmailRadarController }) {
  return (
    <ul className="space-y-3" aria-label="Bekleyen Gmail uyarıları">
      {radar.alerts.map((alert) => (
        <li key={alert.id}>
          <AlertCard alert={alert} radar={radar} />
        </li>
      ))}
    </ul>
  );
}

function AlertCard({ alert, radar }: { alert: RadarAlert; radar: GmailRadarController }) {
  // The task would go to MAS: no button for it with MAS turned off.
  const masOpen = useModuleOpen('mas');
  const reply = alert.category === 'needs_reply';
  return (
    <article className="group rounded-xl border border-border bg-background/60 p-3 transition-colors hover:border-border-strong">
      <div className="flex items-start gap-2">
        <span className={cn('mt-2 size-2 shrink-0 rounded-full', reply ? 'bg-primary neon-ring' : 'bg-warning')} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="truncate text-sm font-semibold text-fg">{senderName(alert.sender)}</p>
            <Badge tone={reply ? 'success' : 'warning'} className="h-5 px-2 text-xs">
              {RADAR_CATEGORY_LABEL[alert.category]}
            </Badge>
            <span className="text-xs text-fg-muted">{ago(alert.receivedAt)}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-fg-muted">{alert.subject}</p>
          <p className="mt-2 text-xs text-fg">{alert.summary}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-4">
        {masOpen ? (
          <Button size="sm" icon={ListPlus} onClick={() => radar.toTask(alert)}>
            Görev yap
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => radar.openInGmail(alert)}>
          Gmail'de aç
        </Button>
        <Button size="sm" variant="ghost" icon={X} onClick={() => radar.ignore(alert)}>
          Yoksay
        </Button>
      </div>
    </article>
  );
}

/** The student's own Google OAuth client, in a few steps — it goes into Vault and never comes back out. */
function GmailSetup({ radar }: { radar: GmailRadarController }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-3">
        <div className="flex items-start gap-3">
          <Inbox className="mt-0.5 size-5 shrink-0 text-fg-muted" aria-hidden />
          <p className="text-sm text-fg-muted">
            Radar, Gmail'inde <strong className="text-fg">yanıt bekleyen</strong> ve <strong className="text-fg">kaçırmaman gereken</strong> mailleri
            bulur. Yalnızca okur (gmail.readonly); kimlik bilgileri şifreli kasada (Vault) durur.
          </p>
        </div>
        <Button icon={Link2} onClick={() => setOpen(true)}>
          Gmail radarını kur
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        radar.saveClient(clientId, clientSecret, () => {
          setClientId('');
          setClientSecret('');
        });
      }}
    >
      <ol className="list-decimal space-y-2 pl-5 text-xs text-fg-muted marker:text-primary">
        <li>
          Radarın okuyacağı Google hesabıyla Google Cloud Console'da bir proje aç, Gmail API'yi etkinleştir. Google Takvim'i de bağlayacaksan
          Google Calendar API'yi de.
        </li>
        <li>
          Yeni projede kullanıcı türü olarak <strong className="text-fg">Personal</strong> seç: yalnızca projeyi açan hesap bağlanabilir ve izin
          kendiliğinden düşmez. Bu seçim sonradan değişmez.
        </li>
        <li>
          Projen eskiyse ya da <strong className="text-fg">External</strong> seçtiysen Audience sayfasında{' '}
          <strong className="text-fg">Publish app</strong>'e bas. "Testing" durumunda kalırsa Google izni 7 günde bir düşürür. Bağlanırken
          "doğrulanmamış uygulama" uyarısı çıkar; uygulama kendi projen olduğu için devam edebilirsin.
        </li>
        <li>
          "Web uygulaması" türünde bir OAuth istemcisi oluştur; yetkili yönlendirme adresi:
          <code className="mt-1 block rounded-md bg-background px-2 py-1 font-mono text-xs break-all text-primary">{radar.redirectUri}</code>
        </li>
        <li>İstemci kimliğini ve gizli anahtarı buraya yapıştır.</li>
      </ol>
      <TextField
        label="İstemci kimliği"
        value={clientId}
        onChange={(event) => setClientId(event.target.value)}
        placeholder="1234…apps.googleusercontent.com"
        autoComplete="off"
        spellCheck={false}
      />
      <PasswordField label="Gizli anahtar" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} autoComplete="off" />
      <div className="flex gap-2">
        <Button type="submit" loading={radar.isSavingClient} disabled={!clientId.trim() || !clientSecret.trim()}>
          Kasaya kaydet
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Vazgeç
        </Button>
      </div>
    </form>
  );
}
