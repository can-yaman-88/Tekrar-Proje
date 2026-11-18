import { McpServerInputSchema, type McpTransport } from '@contracts/assistant.contract';
import {
  type McpServer,
  useAddMcpServer,
  useDeleteMcpServer,
  useMcpServers,
  useRefreshMcpServer,
  useSetMcpToken,
  useUpdateMcpServer,
} from '@entities/assistant';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Card, CardBody, CardHeader, IconButton, Skeleton } from '@shared/ui';
import { ChevronDown, KeyRound, Plug, Plus, RefreshCw, Trash2, Wrench } from 'lucide-react';
import { useState } from 'react';

const NAME_HINT = 'küçük harf, rakam ve _ (asistan "notion.search" diye çağırır)';

function AddServerForm({ onDone }: { onDone: () => void }) {
  const add = useAddMcpServer();
  const refresh = useRefreshMcpServer();
  const [label, setLabel] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [transport, setTransport] = useState<McpTransport>('streamable_http');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="space-y-3 rounded-xl border border-border bg-surface-muted/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = McpServerInputSchema.safeParse({ name: name.trim(), label: label.trim(), url: url.trim(), transport });
        if (!parsed.success) {
          setError('Ad (küçük harf ve _), görünen ad ve https:// ile başlayan bir adres gerekli.');
          return;
        }
        setError(null);
        add.mutate(
          { input: parsed.data, token: token.trim() || null },
          {
            onSuccess: (id) => {
              showToast(`${parsed.data.label} eklendi; araçları soruluyor…`, 'success');
              refresh.mutate(id, {
                onSuccess: (response) =>
                  showToast(response.error ? `Araç listesi alınamadı: ${response.error}` : `${response.tools.length} araç bulundu.`, response.error ? 'danger' : 'success'),
              });
              onDone();
            },
            onError: (cause) => setError(describeError(cause).message),
          },
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-fg-muted">
          Görünen ad
          <input value={label} onChange={(event) => setLabel(event.target.value)} maxLength={60} placeholder="Notion" className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary" />
        </label>
        <label className="text-xs font-medium text-fg-muted">
          Kısa ad <span className="font-normal text-fg-subtle">({NAME_HINT})</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            maxLength={32}
            placeholder="notion"
            className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 font-mono text-sm text-fg outline-none focus:border-primary"
          />
        </label>
      </div>
      <label className="block text-xs font-medium text-fg-muted">
        Sunucu adresi (https)
        <input value={url} onChange={(event) => setUrl(event.target.value)} type="url" placeholder="https://mcp.ornek.com/mcp" className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-fg-muted">
          Taşıma
          <select value={transport} onChange={(event) => setTransport(event.target.value as McpTransport)} className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm text-fg">
            <option value="streamable_http">Streamable HTTP (önerilen)</option>
            <option value="sse">SSE (eski sunucular)</option>
          </select>
        </label>
        <label className="text-xs font-medium text-fg-muted">
          Token <span className="font-normal text-fg-subtle">(isteğe bağlı, kasada saklanır)</span>
          <input value={token} onChange={(event) => setToken(event.target.value)} type="password" autoComplete="off" placeholder="Bearer token" className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary" />
        </label>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" icon={Plus} loading={add.isPending}>
          Bağlantıyı ekle
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Vazgeç
        </Button>
      </div>
    </form>
  );
}

function ServerRow({ server }: { server: McpServer }) {
  const update = useUpdateMcpServer();
  const remove = useDeleteMcpServer();
  const refresh = useRefreshMcpServer();
  const setToken = useSetMcpToken();
  const [open, setOpen] = useState(false);
  const [token, setTokenText] = useState('');
  const allowed = server.allowedTools === null ? null : new Set(server.allowedTools);
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');

  return (
    <li className="rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <Plug className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold text-fg">
            {server.label} <span className="font-mono text-xs font-normal text-fg-subtle">{server.name}</span>
            {server.lastError ? <Badge tone="danger">hata</Badge> : server.tools.length > 0 ? <Badge tone="success">{server.tools.length} araç</Badge> : <Badge>araç yok</Badge>}
          </p>
          <p className="truncate text-xs text-fg-muted">
            {server.url} · {server.transport === 'sse' ? 'SSE' : 'HTTP'}
            {server.tokenHint ? ` · token …${server.tokenHint}` : ' · tokensız'}
          </p>
          {server.lastError ? <p className="mt-0.5 text-xs text-danger">{server.lastError}</p> : null}
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
          <input type="checkbox" className="size-4 accent-primary" checked={server.enabled} onChange={(event) => update.mutate({ id: server.id, enabled: event.target.checked }, { onError })} />
          Açık
        </label>
        <IconButton
          icon={RefreshCw}
          size="sm"
          label="Araç listesini yenile"
          disabled={refresh.isPending}
          className={refresh.isPending ? 'animate-spin' : undefined}
          onClick={() =>
            refresh.mutate(server.id, {
              onSuccess: (response) => showToast(response.error ? response.error : `${response.tools.length} araç bulundu.`, response.error ? 'danger' : 'success'),
              onError,
            })
          }
        />
        <IconButton icon={ChevronDown} size="sm" label="Ayrıntılar" active={open} onClick={() => setOpen((value) => !value)} />
        <IconButton
          icon={Trash2}
          size="sm"
          label="Bağlantıyı sil"
          onClick={async () => {
            const ok = await confirmAction({ title: `${server.label} silinsin mi?`, message: 'Bağlantı ve kasadaki token silinir.', confirmLabel: 'Sil', tone: 'danger' });
            if (ok) remove.mutate(server.id, { onError });
          }}
        />
      </div>
      {open ? (
        <div className="space-y-4 border-t border-border px-4 py-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setToken.mutate({ id: server.id, token: token.trim() }, { onSuccess: () => setTokenText(''), onError });
            }}
          >
            <label className="min-w-48 flex-1 text-xs font-medium text-fg-muted">
              <span className="flex items-center gap-1">
                <KeyRound className="size-3" aria-hidden /> Token {server.tokenHint ? `(…${server.tokenHint} kayıtlı)` : ''}
              </span>
              <input value={token} onChange={(event) => setTokenText(event.target.value)} type="password" autoComplete="off" placeholder="Yeni token" className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary" />
            </label>
            <Button type="submit" size="sm" variant="secondary" disabled={token.trim().length < 8} loading={setToken.isPending}>
              Kaydet
            </Button>
            {server.tokenHint ? (
              <Button size="sm" variant="danger-soft" onClick={() => setToken.mutate({ id: server.id, token: null }, { onError })}>
                Tokenı sil
              </Button>
            ) : null}
          </form>
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
              <Wrench className="size-3.5" aria-hidden /> Asistanın kullanabileceği araçlar
            </p>
            {server.tools.length === 0 ? (
              <p className="text-xs text-fg-subtle">Araç listesi boş; "Yenile" ile sunucuya sor.</p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {server.tools.map((tool) => (
                  <li key={tool.name}>
                    <label className="flex items-start gap-2 rounded-lg px-2 py-1 text-sm hover:bg-surface-hover">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-primary"
                        checked={allowed === null || allowed.has(tool.name)}
                        onChange={(event) => {
                          const current = allowed ?? new Set(server.tools.map((item) => item.name));
                          const next = new Set(current);
                          if (event.target.checked) next.add(tool.name);
                          else next.delete(tool.name);
                          const all = server.tools.every((item) => next.has(item.name));
                          update.mutate({ id: server.id, allowedTools: all ? null : [...next] }, { onError });
                        }}
                      />
                      <span className="min-w-0">
                        <span className="font-mono text-[13px] text-fg">{tool.name}</span>
                        {tool.description ? <span className="block truncate text-xs text-fg-muted">{tool.description}</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/**
 * "🔌 MCP bağlantıları": the outside tools the assistant may call — Notion,
 * Obsidian, a calendar — each with its address, an optional token kept in
 * Vault, and the tools the student allows.
 */
export function McpConnectionsCard() {
  const servers = useMcpServers();
  const [adding, setAdding] = useState(false);
  return (
    <Card>
      <CardHeader
        icon={Plug}
        title="MCP bağlantıları"
        description="Asistanın çağırabileceği dış araçlar (Model Context Protocol). Sohbette 🔌 anahtarı açıkken kullanılır."
        actions={
          !adding ? (
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => setAdding(true)}>
              Ekle
            </Button>
          ) : null
        }
      />
      <CardBody className="space-y-3">
        {adding ? <AddServerForm onDone={() => setAdding(false)} /> : null}
        {servers.isPending ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : (servers.data ?? []).length === 0 && !adding ? (
          <p className="text-sm text-fg-muted">Henüz bağlantı yok. En çok 10 sunucu eklenebilir; adresler https olmalı.</p>
        ) : (
          <ul className="space-y-2">
            {(servers.data ?? []).map((server) => (
              <ServerRow key={server.id} server={server} />
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
