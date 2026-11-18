import {
  agoLabel,
  type AutomationJobKind,
  type AutomationWorker,
  envSnippet,
  isOnline,
  JOB_KIND_LABEL,
  useIssueWorker,
  useRevokeWorker,
} from '@entities/automation';
import { env } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Card, Dialog, Spinner, TextField } from '@shared/ui';
import { Check, CircleCheck, Copy, KeyRound, Laptop, PlugZap, Plus, Server, Trash2, TriangleAlert, Unplug } from 'lucide-react';
import { type ReactNode, useState } from 'react';

function StatusDot({ online }: { online: boolean }) {
  return (
    <span className="relative inline-flex size-2.5 shrink-0" aria-hidden>
      {online ? <span className="absolute inset-0 animate-ping rounded-full bg-success/50" /> : null}
      <span className={cn('relative inline-flex size-2.5 rounded-full', online ? 'bg-success' : 'bg-fg-subtle')} />
    </span>
  );
}

function Capability({ ok, children, title }: { ok: boolean; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
        ok ? 'border-success/25 bg-success-muted text-success' : 'border-danger/25 bg-danger-muted text-danger',
      )}
    >
      {ok ? <Check className="size-3" aria-hidden /> : <TriangleAlert className="size-3" aria-hidden />}
      {children}
    </span>
  );
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      },
      () => showToast('Kopyalanamadı; metni seçip elle kopyala.', 'danger'),
    );
  };
  return (
    <div className="overflow-hidden rounded-lg border border-black/30 bg-[#1e1f22]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5">
        <span className="text-[11px] font-medium tracking-wide text-[#9aa3af] uppercase">{label}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-[#d7dae0] hover:bg-white/10"
        >
          {copied ? <Check className="size-3.5 text-[#7fd18b]" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? 'Kopyalandı' : 'Kopyala'}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12.5px] leading-relaxed whitespace-pre text-[#d7dae0] select-all">{text}</pre>
    </div>
  );
}

const SETUP_STEPS: { title: string; body: ReactNode }[] = [
  {
    title: 'Klasörü makineye koy',
    body: (
      <>
        Depodaki <code className="font-mono text-[12.5px]">automation/</code> klasörünü (sync.py, main.py, examiner_5.py) otomasyonun çalışacağı
        makineye kopyala. LaTeX (lualatex) ve poppler orada kurulu olmalı.
      </>
    ),
  },
  {
    title: 'Paketleri kur',
    body: <code className="font-mono text-[12.5px]">pip install -r requirements.txt</code>,
  },
  {
    title: '.env dosyasını doldur',
    body: (
      <>
        Anahtarla verilen üç satırı ve <code className="font-mono text-[12.5px]">OPENROUTER_API_KEY=sk-or-…</code> satırını klasördeki{' '}
        <code className="font-mono text-[12.5px]">.env</code> dosyasına ekle.
      </>
    ),
  },
  {
    title: 'Başlat',
    body: (
      <>
        <code className="font-mono text-[12.5px]">python sync.py</code> — sürekli açık kalsın diye klasördeki{' '}
        <code className="font-mono text-[12.5px]">tekrar-otomasyon.service</code> ile servis olarak da kurabilirsin.
      </>
    ),
  },
];

/**
 * "Çalıştırıcı bağla": a token for one machine, shown once, as the three
 * lines its .env needs — then the dialog waits for the machine to call in.
 */
function PairDialog({ open, onClose, workers }: { open: boolean; onClose: () => void; workers: readonly AutomationWorker[] }) {
  const issue = useIssueWorker();
  const [label, setLabel] = useState('Ev bilgisayarı');
  const [issued, setIssued] = useState<{ id: string; token: string } | null>(null);
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setIssued(null);
      issue.reset();
    }
  }
  const connected = issued ? workers.find((worker) => worker.id === issued.id && worker.lastSeenAt !== null) : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Çalıştırıcı bağla"
      description="Otomasyon (sync.py) senin makinende çalışır: LaTeX orada derlenir. Bu makineye bir anahtar ver, işleri o yapsın."
      size="lg"
      footer={
        issued ? (
          <Button onClick={onClose} variant={connected ? 'primary' : 'secondary'}>
            {connected ? 'Tamam' : 'Kapat'}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Vazgeç
            </Button>
            <Button
              icon={KeyRound}
              loading={issue.isPending}
              disabled={label.trim().length === 0}
              onClick={() =>
                issue.mutate(label.trim(), {
                  onSuccess: setIssued,
                  onError: (error) => showToast(describeError(error).message, 'danger'),
                })
              }
            >
              Anahtar oluştur
            </Button>
          </>
        )
      }
    >
      {!issued ? (
        <div className="space-y-4">
          <TextField
            label="Bu makinenin adı"
            hint="Listede böyle görünür: “Ev bilgisayarı”, “Sunucu”…"
            value={label}
            maxLength={60}
            onChange={(event) => setLabel(event.target.value)}
            data-autofocus
          />
          <ol className="space-y-2.5">
            {SETUP_STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-muted text-xs font-semibold text-primary">
                  {index + 1}
                </span>
                <div className="min-w-0 text-[13px] text-fg-muted">
                  <p className="font-medium text-fg">{step.title}</p>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="space-y-4">
          <Callout tone="warning" title="Anahtar yalnızca şimdi gösterilir">
            Kaybedersen sorun değil: buradan yeni bir anahtar alıp eskisini kaldırırsın. Her makineye ayrı anahtar ver.
          </Callout>
          <CopyBox
            label=".env satırları"
            text={envSnippet({ url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY, token: issued.token })}
          />
          <ol className="space-y-1.5 text-[13px] text-fg-muted">
            {SETUP_STEPS.map((step, index) => (
              <li key={step.title}>
                <span className="font-medium text-fg">
                  {index + 1}. {step.title}:
                </span>{' '}
                {step.body}
              </li>
            ))}
          </ol>
          <div
            className={cn(
              'flex items-center gap-3 rounded-lg border px-3.5 py-3 text-sm',
              connected ? 'border-success/30 bg-success-muted text-success' : 'border-border bg-surface-muted text-fg-muted',
            )}
            role="status"
          >
            {connected ? <CircleCheck className="size-5 shrink-0" aria-hidden /> : <Spinner className="size-4 shrink-0 text-primary" />}
            {connected
              ? `Bağlandı: ${connected.host ?? connected.label}. Artık işler bu makinede yapılacak.`
              : 'Makinenin bağlanması bekleniyor… sync.py başlayınca burada görünür.'}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function WorkerRow({ worker }: { worker: AutomationWorker }) {
  const revoke = useRevokeWorker();
  const online = isOnline(worker);
  const onRevoke = async () => {
    const confirmed = await confirmAction({
      title: `“${worker.label}” kaldırılsın mı?`,
      message: 'Anahtarı hemen geçersiz olur; o makinedeki sync.py siteye bağlanamaz. Çalışan işi yarıda kalır.',
      confirmLabel: 'Kaldır',
      tone: 'danger',
    });
    if (confirmed) revoke.mutate(worker.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
  };
  return (
    <li className="flex items-center gap-3 py-2.5">
      <StatusDot online={online} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">
          {worker.label}
          {worker.host ? <span className="font-normal text-fg-muted"> · {worker.host}</span> : null}
        </p>
        <p className="text-xs text-fg-muted">
          {online ? 'Açık' : worker.stopped ? 'Kapatıldı' : worker.lastSeenAt ? 'Kapalı' : 'Hiç bağlanmadı'}
          {worker.lastSeenAt ? ` · son görülme ${agoLabel(worker.secondsAgo)}` : ''}
          {worker.info.version ? ` · sync.py ${worker.info.version}` : ''}
        </p>
      </div>
      <Button size="sm" variant="ghost" icon={Trash2} loading={revoke.isPending} onClick={() => void onRevoke()}>
        Kaldır
      </Button>
    </li>
  );
}

function ManageDialog({
  open,
  onClose,
  workers,
  onPair,
}: {
  open: boolean;
  onClose: () => void;
  workers: readonly AutomationWorker[];
  onPair: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Çalıştırıcılar"
      description="sync.py çalıştıran makinelerin. Bir anahtarı aynı anda tek sync.py kullanabilir."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Kapat
          </Button>
          <Button icon={Plus} onClick={onPair}>
            Yeni makine bağla
          </Button>
        </>
      }
    >
      {workers.length === 0 ? (
        <p className="text-sm text-fg-muted">Henüz bağlı makine yok.</p>
      ) : (
        <ul className="divide-y divide-border">
          {workers.map((worker) => (
            <WorkerRow key={worker.id} worker={worker} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export interface WorkerPanelProps {
  workers: readonly AutomationWorker[];
  /** What the student uses: with the exam maker off, only notes — a machine without pdftotext is fine then. */
  kinds: readonly AutomationJobKind[];
  loading: boolean;
  queued: number;
  running: number;
}

/**
 * The machine doing the work: on or off, what it can do and what it is
 * missing — or, before one is paired, how to pair it.
 */
export function WorkerPanel({ workers, kinds, loading, queued, running }: WorkerPanelProps) {
  const [dialog, setDialog] = useState<'pair' | 'manage' | null>(null);
  const main = workers.find(isOnline) ?? workers[0];
  const online = main ? isOnline(main) : false;
  const info = main?.info;
  const missing = kinds.filter((kind) => info && !info.kinds.includes(kind));
  // Problems matter while they stop something the student uses.
  const warn = info !== undefined && (missing.length > 0 || (kinds.length === 3 && info.problems.length > 0));

  return (
    <>
      {loading ? (
        <Card className="flex h-[76px] items-center gap-3 px-5">
          <Spinner className="size-4 text-primary" />
          <span className="text-sm text-fg-muted">Çalıştırıcı durumu okunuyor…</span>
        </Card>
      ) : !main ? (
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
            <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-muted text-primary">
              <PlugZap className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-semibold text-fg">Otomasyonu bir makineye bağla</h2>
              <p className="mt-0.5 text-[13px] text-fg-muted">
                Notları temize çeken ve sınav hazırlayan scriptler (main.py, examiner_5.py) LaTeX gerektirdiği için senin makinende ya da sunucunda
                çalışır. sync.py o makineyi siteye bağlar: buraya yüklediğin her şeyi o işler, sonuç Dosyalar’a düşer.
              </p>
            </div>
            <Button icon={PlugZap} onClick={() => setDialog('pair')}>
              Çalıştırıcı bağla
            </Button>
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
            <span
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-xl',
                online ? 'bg-success-muted text-success' : 'bg-surface-muted text-fg-subtle',
              )}
              aria-hidden
            >
              {main.host && /server|srv|vps|worldof/i.test(main.host) ? <Server className="size-5" /> : <Laptop className="size-5" />}
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <StatusDot online={online} />
                <span className="font-semibold text-fg">{online ? 'Çalıştırıcı açık' : 'Çalıştırıcı kapalı'}</span>
                <span className="text-fg-muted">
                  · {main.label}
                  {main.host ? ` (${main.host})` : ''} · {main.stopped && !online ? 'kapatıldı, ' : ''}
                  {main.lastSeenAt ? `son görülme ${agoLabel(main.secondsAgo)}` : 'hiç bağlanmadı'}
                </span>
                {workers.length > 1 ? <Badge>{workers.length} makine</Badge> : null}
              </p>
              {info && main.lastSeenAt ? (
                <div className="flex flex-wrap gap-1.5">
                  <Capability ok={info.latex !== null} title={info.latex ?? 'LaTeX bulunamadı'}>
                    {info.latex ? info.latex.split(' ')[0] : 'LaTeX yok'}
                  </Capability>
                  <Capability ok={info.poppler && info.pdftotext} title="pdftoppm (el yazısı → görüntü) ve pdftotext (sınav kaynakları)">
                    poppler
                  </Capability>
                  <Capability ok={info.apiKey}>OpenRouter anahtarı</Capability>
                  {info.noteModel ? (
                    <span
                      className="inline-flex items-center rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] text-fg-muted"
                      title="Not modeli · sınav modeli"
                    >
                      {info.noteModel}
                      {info.examModel && info.examModel !== info.noteModel ? ` · ${info.examModel}` : ''}
                    </span>
                  ) : null}
                  {info.watchFolder ? (
                    <span className="inline-flex items-center rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] text-fg-muted">
                      watch_folder izleniyor
                    </span>
                  ) : null}
                  {info.drive ? (
                    <span className="inline-flex items-center rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] text-fg-muted">
                      Drive senkronu açık
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {queued + running > 0 ? (
                <p className="text-right text-xs text-fg-muted">
                  {running > 0 ? <span className="block font-medium text-primary">{running} iş çalışıyor</span> : null}
                  {queued > 0 ? <span className="block">{queued} iş sırada</span> : null}
                </p>
              ) : null}
              <Button size="sm" variant="secondary" icon={Unplug} onClick={() => setDialog('manage')}>
                Çalıştırıcılar
              </Button>
            </div>
          </div>
          {info && main.lastSeenAt && warn ? (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <Callout
                tone="warning"
                title={
                  missing.length > 0
                    ? `Bu makine şunları yapamıyor: ${missing.map((kind) => JOB_KIND_LABEL[kind]).join(', ')}`
                    : 'Makinede eksikler var'
                }
              >
                <ul className="space-y-1">
                  {info.problems.map((problem) => (
                    <li key={problem.problem}>
                      {problem.problem}
                      {problem.fix ? <span className="block font-mono text-xs opacity-80">→ {problem.fix}</span> : null}
                    </li>
                  ))}
                </ul>
              </Callout>
            </div>
          ) : null}
          {!online && main.lastSeenAt === null ? (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <p className="text-[13px] text-fg-muted">
                Anahtar verildi ama makine henüz bağlanmadı: .env’e satırları ekleyip <code className="font-mono">python sync.py</code> çalıştır.
              </p>
            </div>
          ) : null}
        </Card>
      )}

      <PairDialog open={dialog === 'pair'} onClose={() => setDialog(null)} workers={workers} />
      <ManageDialog open={dialog === 'manage'} onClose={() => setDialog(null)} workers={workers} onPair={() => setDialog('pair')} />
    </>
  );
}
