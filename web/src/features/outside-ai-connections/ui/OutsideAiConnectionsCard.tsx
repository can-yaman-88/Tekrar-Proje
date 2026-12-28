import { APP, APP_NAME } from '@domain/app-name';
import {
  MCP_SERVER_URL,
  OUTSIDE_AI_LABEL,
  type OutsideConnection,
  OutsideAiGlyph,
  seenLabel,
  setupGuides,
  usePendingGrants,
  useOutsideConnections,
  useRemoveConnection,
  useRenameConnection,
  useSetConnectionWrite,
} from '@entities/outside-ai';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Card, CardBody, CardHeader, IconButton, Skeleton, Switch } from '@shared/ui';
import { Check, ChevronDown, ClipboardCopy, PencilLine, Plug, Trash2 } from 'lucide-react';
import { useState } from 'react';

function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface-muted/60 p-3 pr-10 font-mono text-xs whitespace-pre text-fg">{text}</pre>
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

function ConnectionRow({ connection }: { connection: OutsideConnection }) {
  const rename = useRenameConnection();
  const setWrite = useSetConnectionWrite();
  const remove = useRemoveConnection();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(connection.label ?? '');
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');

  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
        <OutsideAiGlyph kind={connection.kind} className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        {editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              rename.mutate({ id: connection.id, label: label.trim() || null }, { onError, onSettled: () => setEditing(false) });
            }}
          >
            <input
              autoFocus
              value={label}
              maxLength={60}
              placeholder={OUTSIDE_AI_LABEL[connection.kind]}
              onChange={(event) => setLabel(event.target.value)}
              onBlur={(event) => event.currentTarget.form?.requestSubmit()}
              onKeyDown={(event) => event.key === 'Escape' && setEditing(false)}
              aria-label="Bağlantının adı"
              className="h-8 w-full max-w-xs rounded-lg border border-primary bg-surface px-2 text-sm text-fg outline-none"
            />
          </form>
        ) : (
          <p className="flex items-center gap-2 text-sm font-semibold text-fg">
            <span className="truncate">{connection.name}</span>
            <IconButton icon={PencilLine} size="sm" label="Yeniden adlandır" className="size-6" onClick={() => setEditing(true)} />
          </p>
        )}
        <p className="truncate text-xs text-fg-muted">
          {connection.clientName} · son görülme {seenLabel(connection.lastSeenAt)}
        </p>
      </div>
      <span className="flex items-center gap-2 text-xs text-fg-muted" title="Kapalıyken plana, görevlere, hata defterine, notlara ve MAS'a (projeler, Günüm) dokunamaz; yalnızca okur ve önerir.">
        <Switch
          checked={connection.canWrite}
          onChange={(canWrite) => setWrite.mutate({ id: connection.id, canWrite }, { onError })}
          label="Değişiklik yapabilir"
        />
        {connection.canWrite ? 'Değişiklik yapabilir' : 'Salt okunur'}
      </span>
      <IconButton
        icon={Trash2}
        label="Bağlantıyı kes"
        onClick={() =>
          void confirmAction({
            title: `${connection.name} bağlantısı kesilsin mi?`,
            message: `Oturumu hemen kapanır; yeniden bağlanmak için yapay zekâda ${APP.it} tekrar onaylaman gerekir. Yazdığı sohbetler kalır.`,
            confirmLabel: 'Bağlantıyı kes',
            tone: 'danger',
          }).then((ok) => {
            if (ok) remove.mutate({ clientId: connection.clientId, connectionId: connection.id }, { onError, onSuccess: () => showToast(`${connection.name} bağlantısı kesildi.`, 'success') });
          })
        }
      />
    </li>
  );
}

/**
 * Settings → Dış yapay zekâ bağlantıları: the address outside AIs reach Tekrar
 * at over MCP, how each one is connected, and the ones the student approved —
 * renamed, writing turned off, signed out.
 */
export function OutsideAiConnectionsCard() {
  const connections = useOutsideConnections();
  const pending = usePendingGrants(connections.data);
  const remove = useRemoveConnection();
  const [open, setOpen] = useState<string | null>(null);
  const guides = setupGuides();

  return (
    <Card id="dis-yapay-zeka">
      <CardHeader
        icon={Plug}
        title="Dış yapay zekâ bağlantıları (MCP)"
        description={`Claude, ChatGPT, Gemini CLI, Claude Code ya da Cursor ${APP.to} bağlanır ve asistanın yapabildiği her şeyi yapar (üyeliğin dışarıdan bağlantıya izin veriyorsa; ChatGPT’de her üyelik vermez); MAS tarafında da Projeler, Günüm, rutinler, aylık hedefler, sayaç ve Gmail radarı dahil elle yapabildiğin her şeyi. Yaptıkları açık ${APP_NAME} sekmesinde canlı görünür; her ekrandaki 🔌 düğmesi soruyu onlara devreder.`}
      />
      <CardBody className="space-y-3">
        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Sunucu adresi</p>
          <CopyLine text={MCP_SERVER_URL} label="Adresi kopyala" />
          <p className="text-xs text-fg-muted">Anahtar kopyalamak yok: yapay zekâ bağlanırken {APP_NAME} hesabınla giriş yapıp izin verirsin.</p>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Nasıl bağlanır?</p>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {guides.map((guide) => (
              <li key={guide.kind}>
                <button
                  type="button"
                  aria-expanded={open === guide.kind}
                  onClick={() => setOpen((current) => (current === guide.kind ? null : guide.kind))}
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-fg hover:bg-surface-hover"
                >
                  <span className="flex-1">{guide.title}</span>
                  <ChevronDown className={cn('size-4 text-fg-muted transition-transform', open === guide.kind && 'rotate-180')} aria-hidden />
                </button>
                {open === guide.kind ? (
                  <div className="space-y-2 px-4 pb-3">
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-fg-muted">
                      {guide.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    {guide.snippet ? <CopyLine text={guide.snippet} label="Kopyala" /> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Bağlı yapay zekâlar</p>
          {connections.isPending ? (
            <Skeleton className="h-16" />
          ) : (connections.data?.length ?? 0) === 0 && (pending.data?.length ?? 0) === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-fg-muted">
              Henüz bağlanan yok. Yukarıdaki adımlardan birini izle; ilk araç çağrısında burada belirir.
            </p>
          ) : (
            <ul className="space-y-2">
              {connections.data?.map((connection) => <ConnectionRow key={connection.id} connection={connection} />)}
              {pending.data?.map((grant) => (
                <li key={grant.clientId} className="flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3">
                  <span className="min-w-0 flex-1 text-sm text-fg">
                    <span className="font-semibold">{grant.name}</span>
                    <span className="block text-xs text-fg-muted">İzin verildi; henüz bir araç çağırmadı.</span>
                  </span>
                  <Badge tone="neutral">bekliyor</Badge>
                  <IconButton
                    icon={Trash2}
                    label="İzni geri al"
                    onClick={() => remove.mutate({ clientId: grant.clientId, connectionId: null }, { onError: (error) => showToast(describeError(error).message, 'danger') })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
