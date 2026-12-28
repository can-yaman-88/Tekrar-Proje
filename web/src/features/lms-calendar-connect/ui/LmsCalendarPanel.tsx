import { APP_NAME } from '@domain/app-name';
import { calendarExportPage, normalizeSiteUrl, parseCalendarUrl } from '@domain/lms';
import { useConnectLmsCalendar } from '@entities/lms';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, TextArea, TextField } from '@shared/ui';
import { CalendarCheck2, CheckCircle2, ExternalLink, ShieldCheck, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';

export interface LmsCalendarPanelProps {
  /** The site of an earlier connection, for the "open Moodle's export page" button. */
  initialSite?: string | null;
  onConnected?: () => void;
}

/**
 * Okul radarı through Moodle's calendar link: the address Moodle's "Takvimi
 * dışa aktar" page gives for Google or Outlook. It carries deadlines and
 * course events (no announcements, no files), and it works where the school
 * refuses the Moodle app's key from outside servers.
 */
export function LmsCalendarPanel({ initialSite = null, onConnected }: LmsCalendarPanelProps) {
  const connect = useConnectLmsCalendar();
  const [site, setSite] = useState(initialSite ?? '');
  const [pasted, setPasted] = useState('');
  // Only the shape is checked here; the server decides what it will read (https).
  const parsed = useMemo(() => (pasted.trim() ? parseCalendarUrl(pasted, { allowHttp: true }) : null), [pasted]);
  const siteUrl = site.trim() ? normalizeSiteUrl(site, { allowHttp: true }) : null;

  const submit = () => {
    if (!parsed) return;
    connect.mutate(parsed.url, {
      onSuccess: (status) => {
        showToast(`Moodle takvimi bağlandı · takvimde ${status.courses.length} ders var.`, 'success');
        setPasted('');
        onConnected?.();
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-3">
        <StepTitle number={1} title="Moodle'da takvim bağlantısını al" />
        <ol className="list-decimal space-y-3 pl-5 text-xs text-fg-muted marker:font-semibold marker:text-primary">
          <li className="space-y-2">
            <p>
              Bu sayfa Moodle mobil uygulamasında yok ve bazı okullar takvimdeki düğmesini gizliyor: sitenin adresini yazıp sayfayı tarayıcıda{' '}
              <strong className="text-fg">doğrudan aç</strong> (gerekirse okul hesabınla giriş yap). Düğme görünüyorsa yolu: Takvim →{' '}
              <strong className="text-fg">Import or export calendars</strong> → <strong className="text-fg">Export calendar</strong>.
            </p>
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                if (siteUrl) window.open(calendarExportPage(siteUrl), '_blank', 'noopener,noreferrer');
              }}
            >
              <TextField
                label="Moodle adresi"
                hideLabel
                className="min-w-0 flex-1"
                value={site}
                onChange={(event) => setSite(event.target.value)}
                placeholder="https://lms.okul.edu.tr"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                error={site.trim() && !siteUrl ? 'Bir web adresi yaz, ör. https://lms.okul.edu.tr' : undefined}
              />
              <Button type="submit" size="sm" variant="secondary" icon={ExternalLink} disabled={!siteUrl}>
                Dışa aktarma sayfasını aç
              </Button>
            </form>
          </li>
          <li>
            Seçimlere takılma: {APP_NAME} her zaman tüm etkinlikleri ister; Moodle bu bağlantıyla son 5 günü ve önümüzdeki 60 günü verir.{' '}
            <strong className="text-fg">Get calendar URL</strong> (Takvim URL'sini al) düğmesine bas.
          </li>
          <li>
            Sayfanın üstünde çıkan adresi kopyala. <code className="font-mono text-xs text-primary">…/calendar/export_execute.php?userid=…&amp;authtoken=…</code>{' '}
            gibi görünür.
          </li>
        </ol>
      </div>

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <StepTitle number={2} title="Bağlantıyı yapıştır" />
        <TextArea
          label="Takvim bağlantısı"
          hideLabel
          rows={2}
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          placeholder="https://lms.okul.edu.tr/calendar/export_execute.php?userid=…&authtoken=…"
          spellCheck={false}
          autoComplete="off"
        />
        {pasted.trim() ? (
          parsed ? (
            <p className="flex items-center gap-2 text-xs text-success">
              <CheckCircle2 className="size-4" aria-hidden /> Takvim bağlantısı: {new URL(parsed.siteUrl).host} (…{parsed.hint}).
            </p>
          ) : (
            <p className="flex items-center gap-2 text-xs text-danger">
              <XCircle className="size-4" aria-hidden /> Bu bir takvim bağlantısı değil. "export_execute.php" ve "authtoken=" içeren adresin tamamını kopyala.
            </p>
          )
        ) : null}
        <Button type="submit" icon={CalendarCheck2} loading={connect.isPending} disabled={!parsed}>
          Takvimi bağla
        </Button>
      </form>

      <p className="flex items-start gap-2 text-xs text-fg-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <span>
          Bu adres yalnızca takvimini okumaya yarar; şifren ya da Moodle anahtarın değildir. Yine de adresi bilen takvimini görebilir: başka yerde
          paylaşma. {APP_NAME} onu <strong className="text-fg">şifreli kasada</strong> (Vault) tutar, uygulamaya geri göndermez.
        </span>
      </p>

      <details className="rounded-xl border border-border px-4 py-3 text-xs text-fg-muted">
        <summary className="cursor-pointer font-medium text-fg">Takvimden neler gelir?</summary>
        <ul className="mt-2 list-disc space-y-2 pl-5">
          <li>
            <strong className="text-fg">Ödev ve proje teslimleri</strong> → ödev önerisi, teslim gününe göre.
          </li>
          <li>
            <strong className="text-fg">Sınavlar</strong> (hocanın takvime koyduğu vize, final) ve <strong className="text-fg">quiz kapanışları</strong> →
            sınav önerisi.
          </li>
          <li>Derslerin diğer etkinlikleri → bilgi olarak.</li>
          <li>
            <strong className="text-fg">Duyurular ve ders dosyaları takvimde yok</strong>: onlar için Moodle'a bakmaya devam et.
          </li>
          <li>Takvim dersleri kısa adıyla bilir (ör. PHYS 102.A); bir dersin ilk etkinliği gelince eşleştirme listesine girer.</li>
        </ul>
      </details>
    </div>
  );
}

function StepTitle({ number, title }: { number: number; title: string }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
      <span className="grid size-6 place-items-center rounded-full bg-primary-muted text-xs text-primary tabular-nums">{number}</span>
      {title}
    </h3>
  );
}
