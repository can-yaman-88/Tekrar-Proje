import { APP, APP_NAME } from '@domain/app-name';
import { seenLabel } from '@entities/outside-ai';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Card, CardBody, CardHeader, IconButton, Skeleton, TextField } from '@shared/ui';
import { Check, ClipboardCopy, FolderSync, KeyRound, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { AGENT_SYNC_URL, type IssuedAgentSyncToken } from '../data/agent-sync.repository';
import { useAgentSyncOverview, useIssueAgentSyncToken, useRevokeAgentSyncToken } from '../model/useAgentSync';

function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface-muted/60 p-3 pr-10 font-mono text-xs whitespace-pre text-fg">
        {text}
      </pre>
      <button
        type="button"
        aria-label={label}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => showToast('Kopyalanamadı; metni seçip kopyala.', 'danger'),
          )
        }
        className="absolute top-1.5 right-1.5 rounded-md p-2 text-fg-muted hover:bg-surface-hover hover:text-fg"
      >
        {copied ? <Check className="size-4 text-success" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}
      </button>
    </div>
  );
}

/**
 * Works the same in bash, zsh and fish. The token is never part of the command (so never in the
 * shell's history): `--setup` asks for it without echoing and saves it with mode 600.
 */
function buildSetupCommand(): string {
  return [
    `python3 automation/tekrar-sync/tekrar_sync.py --setup --server-url ${AGENT_SYNC_URL}`,
    'python3 automation/tekrar-sync/tekrar_sync.py --once --verbose',
  ].join('\n');
}

/**
 * Settings → Notlar eşitlemesi: issue/revoke sync tokens for `tekrar-sync`,
 * inspect last local sync timestamp and conflicts, and copy the setup command.
 */
export function AgentSyncCard() {
  const overview = useAgentSyncOverview();
  const issue = useIssueAgentSyncToken();
  const revoke = useRevokeAgentSyncToken();
  const [label, setLabel] = useState('');
  const [freshToken, setFreshToken] = useState<IssuedAgentSyncToken | null>(null);

  const onCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    issue.mutate(label, {
      onSuccess: (created) => {
        setFreshToken(created);
        setLabel('');
        showToast('Eşitleme jetonu oluşturuldu; yalnızca şimdi gösterilir.', 'success');
      },
      onError: (err) => showToast(describeError(err).message, 'danger'),
    });
  };

  const tokens = overview.data?.tokens ?? [];
  const lastSync = overview.data?.lastLocalSyncAt ?? null;
  const conflicts = overview.data?.lastConflicts ?? [];

  return (
    <Card id="notlar-esitlemesi">
      <CardHeader
        icon={FolderSync}
        title="Notlar eşitlemesi"
        description={`Bilgisayarındaki Notlar klasörünü (memory/**, _Genel/** ve üretilen PDF'ler) ${APP_NAME} ile iki yönlü eşitler. Jeton yalnızca bu uçta çalışır; başka hiçbir uçta geçerli değildir.`}
        actions={
          lastSync ? (
            <Badge tone="success">Son eşitleme {seenLabel(lastSync)}</Badge>
          ) : (
            <Badge tone="neutral">Henüz eşitlenmedi</Badge>
          )
        }
      />
      <CardBody className="space-y-3">
        {conflicts.length > 0 ? (
          <Callout tone="warning" title={`${conflicts.length} çakışma kopyası kaydedildi`}>
            <p className="text-xs text-fg-muted">
              Hem yerelde hem {APP.at} aynı anda değişen dosyalar için yerel sürüm ayrı bir kopyada saklandı:
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-fg">
              {conflicts.slice(0, 5).map((c) => (
                <li key={`${c.path}-${c.at}`}>{c.conflictPath}</li>
              ))}
            </ul>
          </Callout>
        ) : null}

        {freshToken ? (
          <Callout
            tone="warning"
            title={`Yeni jeton (${freshToken.label}) — yalnızca bir kez gösterilir`}
            actions={
              <Button size="sm" variant="ghost" onClick={() => setFreshToken(null)}>
                Gizle
              </Button>
            }
          >
            <p className="mb-2 text-xs text-fg-muted">
              Bu sayfadan çıkınca jeton bir daha görüntülenemez (yalnızca özeti saklanır). Şimdi kaydet:
            </p>
            <CopyBlock text={freshToken.token} label="Jetonu kopyala" />
          </Callout>
        ) : null}

        <form onSubmit={onCreate} className="flex flex-wrap items-end gap-3">
          <TextField
            label="Cihaz etiketi"
            placeholder="örn. Linux dizüstü"
            value={label}
            maxLength={80}
            onChange={(event) => setLabel(event.target.value)}
            className="min-w-[200px] flex-1"
          />
          <Button type="submit" icon={Plus} loading={issue.isPending}>
            Jeton oluştur
          </Button>
        </form>

        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Etkin eşitleme jetonları</p>
          {overview.isPending ? (
            <Skeleton className="h-14" />
          ) : tokens.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-fg-muted">
              Henüz eşitleme jetonu yok. Yeni bir jeton oluşturup aşağıdaki kurulum komutunu bilgisayarında çalıştır.
            </p>
          ) : (
            <ul className="space-y-2">
              {tokens.map((tok) => (
                <li
                  key={tok.id}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3"
                >
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
                    <KeyRound className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{tok.label}</p>
                    <p className="truncate text-xs text-fg-muted">
                      Oluşturulma {seenLabel(tok.createdAt)} ·{' '}
                      {tok.lastUsedAt ? `son kullanım ${seenLabel(tok.lastUsedAt)}` : 'henüz kullanılmadı'}
                    </p>
                  </div>
                  <IconButton
                    icon={Trash2}
                    label="Jetonu iptal et"
                    onClick={() =>
                      void confirmAction({
                        title: `"${tok.label}" jetonu iptal edilsin mi?`,
                        message: 'Bu jetonu kullanan bilgisayar artık eşitleme yapamaz; yereldeki dosyalar silinmez.',
                        confirmLabel: 'İptal et',
                        tone: 'danger',
                      }).then((ok) => {
                        if (!ok) return;
                        revoke.mutate(tok.id, {
                          onSuccess: () => showToast('Eşitleme jetonu iptal edildi.', 'success'),
                          onError: (err) => showToast(describeError(err).message, 'danger'),
                        });
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Kurulum komutu</p>
          <CopyBlock
            text={buildSetupCommand()}
            label="Kurulum komutunu kopyala"
          />
          <p className="text-xs text-fg-muted">
            Depo klasöründe çalıştır; ilk komut jetonu görünmeden sorar ve 600 izniyle kaydeder. Ayrıntılı systemd
            kurulumu:{' '}
            <code className="font-mono">automation/tekrar-sync/README.md</code>
          </p>
        </div>
      </CardBody>
    </Card>
  );
}
