import type { LmsProbeResponse } from '@contracts/lms.contract';
import { Button, Callout, PasswordField, SegmentedControl, TextArea, TextField } from '@shared/ui';
import { CheckCircle2, ExternalLink, Globe, KeyRound, LogIn, Search, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';
import { LOGIN_TYPE_LABEL, type LmsConnectController, type LmsMethod, useLmsConnect } from '../model/useLmsConnect';

export interface LmsConnectPanelProps {
  /** The site of an earlier connection, to reconnect to. */
  initialSite?: string | null;
  onConnected?: () => void;
}

/**
 * Okul hesabını bağla — the Moodle app's key, without Moodle's "Güvenlik
 * anahtarları" page (often hidden from students): with the school password,
 * through the school's single sign-on, or a key already in hand.
 */
export function LmsConnectPanel({ initialSite = null, onConnected }: LmsConnectPanelProps) {
  const vm = useLmsConnect(initialSite, onConnected);
  return (
    <div className="space-y-5">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          vm.runProbe();
        }}
      >
        <StepTitle number={1} title="Okulunun Moodle adresi" />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <TextField
            label="Moodle adresi"
            hideLabel
            className="min-w-0 flex-1"
            value={vm.site}
            onChange={(event) => vm.changeSite(event.target.value)}
            placeholder="https://lms.okul.edu.tr"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            error={vm.siteError}
          />
          <Button type="submit" icon={Search} loading={vm.probing} disabled={!vm.site.trim() || vm.siteError !== null}>
            Siteyi tanı
          </Button>
        </div>
        <p className="text-[13px] text-fg-subtle">Moodle'a girdiğin sayfanın adresini yapıştırman da yeter; ana adresi Tekrar bulur.</p>
      </form>

      {vm.found ? <SiteCard found={vm.found} /> : null}
      {vm.found ? <KeyStep vm={vm} found={vm.found} /> : null}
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

function SiteCard({ found }: { found: LmsProbeResponse }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-muted/60 px-3.5 py-3">
        <Globe className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-fg">{found.siteName ?? new URL(found.siteUrl).host}</p>
          <p className="truncate text-[13px] text-fg-muted">{found.siteUrl}</p>
          <p className="mt-1 text-[13px] text-fg-muted">Okulun {LOGIN_TYPE_LABEL[found.loginType]} kullanıyor.</p>
        </div>
      </div>
      {found.mobileService === false ? (
        <Callout tone="danger" title="Mobil uygulama erişimi kapalı">
          Bu sitede Moodle mobil uygulama servisi kapalı görünüyor; anahtar alınamayabilir. Yine de dene; olmazsa bilgi işlemden "Moodle
          mobil uygulama erişimi"ni açmalarını iste.
        </Callout>
      ) : null}
      {found.maintenance ? (
        <Callout tone="warning" title="Moodle bakımda">
          {found.maintenance}
        </Callout>
      ) : null}
    </div>
  );
}

const METHOD_OPTIONS: { value: LmsMethod; label: string }[] = [
  { value: 'password', label: 'Şifreyle' },
  { value: 'sso', label: 'Okul girişiyle' },
  { value: 'key', label: 'Anahtarım var' },
];

function KeyStep({ vm, found }: { vm: LmsConnectController; found: LmsProbeResponse }) {
  const recommended = found.loginType === 'app' ? 'password' : 'sso';
  return (
    <div className="space-y-4">
      <StepTitle number={2} title="Moodle anahtarını al" />
      <div className="space-y-1.5">
        <SegmentedControl label="Anahtarı alma yolu" options={METHOD_OPTIONS} value={vm.method} onChange={vm.setMethod} className="max-w-full" />
        <p className="text-[13px] text-fg-subtle">
          {recommended === 'password'
            ? 'Okulun Moodle şifresiyle giriş kullanıyor: "Şifreyle" en kolayı.'
            : 'Okulun tek oturum açma (Microsoft/Google/okul hesabı) kullanıyor: "Okul girişiyle" yolunu seç.'}
        </p>
      </div>
      {vm.method === 'password' ? <PasswordForm vm={vm} /> : vm.method === 'sso' ? <SsoSteps vm={vm} found={found} /> : <KeyForm vm={vm} />}
    </div>
  );
}

function PasswordForm({ vm }: { vm: LmsConnectController }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        vm.loginWithPassword(username.trim(), password, () => setPassword(''));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Moodle kullanıcı adı"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
        <PasswordField label="Şifre" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
      </div>
      <p className="flex items-start gap-2 text-[13px] text-fg-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <span>
          Şifren yalnızca okulunun Moodle'ına, Moodle mobil uygulamasının kullandığı giriş adresine gider ve <strong className="text-fg">saklanmaz</strong>.
          Saklanan tek şey Moodle'ın verdiği uygulama anahtarı; o da şifreli kasada (Vault) durur ve uygulamaya geri gelmez.
        </span>
      </p>
      <Button type="submit" icon={LogIn} loading={vm.loggingIn} disabled={!username.trim() || !password}>
        Bağlan ve anahtarı al
      </Button>
    </form>
  );
}

function PastedStatus({ vm }: { vm: LmsConnectController }) {
  if (!vm.pasted.trim()) return null;
  return vm.parsed ? (
    <p className="flex items-center gap-1.5 text-[13px] text-success">
      <CheckCircle2 className="size-4" aria-hidden /> Anahtar bulundu (…{vm.parsed.token.slice(-4)}).
    </p>
  ) : (
    <p className="flex items-center gap-1.5 text-[13px] text-danger">
      <XCircle className="size-4" aria-hidden /> Bu metinde anahtar yok. "moodlemobile://token=…" ile başlayan bağlantının tamamını kopyala.
    </p>
  );
}

function SsoSteps({ vm, found }: { vm: LmsConnectController; found: LmsProbeResponse }) {
  const providers = found.providers.filter((provider) => provider.id !== null);
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-3 pl-5 text-[13px] text-fg-muted marker:font-semibold marker:text-primary">
        <li className="space-y-2">
          <p>Okulunun giriş sayfasını yeni sekmede aç ve her zamanki gibi oturum aç.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={ExternalLink} onClick={() => vm.openSso(null)}>
              Okul girişini aç
            </Button>
            {providers.map((provider) => (
              <Button key={provider.id} size="sm" variant="secondary" icon={ExternalLink} onClick={() => vm.openSso(provider.id)}>
                {provider.name} ile aç
              </Button>
            ))}
          </div>
        </li>
        <li>
          Giriş bitince Moodle <strong className="text-fg">"Onaylandı"</strong> der ve altında{' '}
          <strong className="text-fg">"Uygulamayı başlatmak için buraya tıklayın"</strong> bağlantısını gösterir. Tarayıcı "Moodle uygulaması
          açılsın mı?" diye sorarsa <strong className="text-fg">İptal</strong> de.
        </li>
        <li>
          O bağlantıya <strong className="text-fg">sağ tıkla → "Bağlantı adresini kopyala"</strong> (telefonda: basılı tut → bağlantıyı kopyala) ve
          aşağıya yapıştır. <code className="font-mono text-xs text-primary">moodlemobile://token=…</code> ile başlar.
        </li>
      </ol>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          vm.connectWithPasted();
        }}
      >
        <TextArea
          label="Kopyaladığın bağlantı"
          rows={2}
          value={vm.pasted}
          onChange={(event) => vm.setPasted(event.target.value)}
          placeholder="moodlemobile://token=…"
          spellCheck={false}
          autoComplete="off"
        />
        <PastedStatus vm={vm} />
        <Button type="submit" icon={KeyRound} loading={vm.connecting} disabled={!vm.parsed}>
          Bağlan
        </Button>
      </form>
      <details className="rounded-xl border border-border px-3.5 py-2.5 text-[13px] text-fg-muted">
        <summary className="cursor-pointer font-medium text-fg">Bağlantıyı göremiyor musun?</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>
            Sayfa boş kaldıysa: <strong className="text-fg">F12 → Konsol (Console)</strong> sekmesinde "Failed to launch 'moodlemobile://token=…'" satırı
            görünür; o satırın tamamını kopyalayıp yapıştırman yeter.
          </li>
          <li>
            Ya da <strong className="text-fg">F12 → Ağ (Network)</strong> sekmesinde "Kayıtları koru"yu (Preserve log) aç, girişi yeniden başlat;{' '}
            <code className="font-mono text-xs">launch.php</code> isteğinin yanıt başlıklarındaki{' '}
            <code className="font-mono text-xs">Location: moodlemobile://token=…</code> değerini kopyala.
          </li>
          <li>Telefonunda Moodle uygulaması yüklüyse bağlantıyı uygulama kapar: bu adımı bilgisayardan yap.</li>
          <li>"Eklenti etkin değil ya da yapılandırılmamış" hatası çıkarsa okulun şifreyle girişe izin veriyor demektir: "Şifreyle" yolunu dene.</li>
        </ul>
      </details>
    </div>
  );
}

function KeyForm({ vm }: { vm: LmsConnectController }) {
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        vm.connectWithPasted();
      }}
    >
      <p className="text-[13px] text-fg-muted">
        Moodle'da Tercihler → Güvenlik anahtarları sayfası açıksa oradaki <strong className="text-fg">Moodle mobile web service</strong> anahtarını
        (32 karakter) ya da bir <code className="font-mono text-xs">moodlemobile://token=…</code> bağlantısını yapıştır.
      </p>
      <TextField
        label="Anahtar"
        value={vm.pasted}
        onChange={(event) => vm.setPasted(event.target.value)}
        placeholder="0123456789abcdef0123456789abcdef"
        autoComplete="off"
        spellCheck={false}
      />
      <PastedStatus vm={vm} />
      <Button type="submit" icon={KeyRound} loading={vm.connecting} disabled={!vm.parsed}>
        Bağlan
      </Button>
    </form>
  );
}
