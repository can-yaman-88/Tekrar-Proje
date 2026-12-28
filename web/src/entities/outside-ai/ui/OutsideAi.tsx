import { AI_CONNECTION_NAME, APP, APP_NAME } from '@domain/app-name';
import { useHiddenModules } from '@entities/profile';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { localStore } from '@shared/lib/storage';
import { Badge, Button, type ButtonSize, type ButtonVariant, Callout, Dialog, Skeleton, Spinner } from '@shared/ui';
import { Bot, Check, ClipboardCopy, ExternalLink, Plug, ScrollText, Terminal } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { type HandoffRef, OUTSIDE_AI_LABEL, type OutsideAiKind, outsideButtonLabel, type OutsideConnection, seenLabel } from '../domain/outside-ai';
import { useOutsideConnections } from '../model/outside-ai.queries';
import { startOutsideAi, useOutsideAiStore } from '../model/outside-ai.store';
import { type HandoffAsk, useHandoff } from '../model/useHandoff';

/** The AI picked last, first in the list next time. */
const LAST_PICK_KEY = 'tekrar.outside-ai.last';
const isString = (value: unknown): value is string => typeof value === 'string';

const TERMINAL_KINDS: ReadonlySet<OutsideAiKind> = new Set(['claude_code', 'gemini', 'codex']);

/** A terminal for the AIs that live in one, a bot for the rest. */
export function OutsideAiGlyph({ kind, className }: { kind: OutsideAiKind; className?: string }) {
  return TERMINAL_KINDS.has(kind) ? <Terminal className={className} aria-hidden /> : <Bot className={className} aria-hidden />;
}

/** The question, shown as it will be handed over. */
function AskPreview({ ask }: { ask: HandoffAsk }) {
  return (
    <blockquote className="rounded-lg border-l-2 border-primary bg-surface-muted/60 px-3 py-2 text-sm text-fg-muted">
      {ask.text.length > 400 ? `${ask.text.slice(0, 399)}…` : ask.text}
      {ask.refs.length > 0 ? <span className="mt-1 block text-xs text-fg-muted">{ask.refs.length} etiketli satırla birlikte</span> : null}
    </blockquote>
  );
}

function NoConnection({ onClose }: { onClose: () => void }) {
  return (
    <div className="space-y-3 text-sm text-fg-muted">
      <p>
        Henüz {APP.to} bağlı bir yapay zekâ yok. Claude, ChatGPT, Gemini CLI, Claude Code ya da Cursor'a {APP.it} bir MCP
        bağlayıcısı olarak ekleyip {APP_NAME} hesabınla izin verdiğinde burada görünür.
      </p>
      <Link to={`${paths.settings}#dis-yapay-zeka`} onClick={onClose} className="inline-flex items-center gap-2 font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
        <Plug className="size-4" aria-hidden />
        Ayarlar → Gelişmiş → Dış yapay zekâ bağlantıları
      </Link>
    </div>
  );
}

function ConnectionChoice({ connection, onPick, disabled }: { connection: OutsideConnection; onPick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-left transition-colors hover:border-primary hover:bg-surface-hover disabled:opacity-60"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
        <OutsideAiGlyph kind={connection.kind} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-fg">{connection.name}</span>
        <span className="block truncate text-xs text-fg-muted">
          {connection.label ? `${OUTSIDE_AI_LABEL[connection.kind]} · ` : ''}son görülme {seenLabel(connection.lastSeenAt)}
        </span>
      </span>
      {connection.canWrite ? null : <Badge tone="neutral">salt okunur</Badge>}
      <ExternalLink className="size-4 shrink-0 text-fg-muted" aria-hidden />
    </button>
  );
}

function sortByLastPick(rows: readonly OutsideConnection[]): OutsideConnection[] {
  const last = localStore.get(LAST_PICK_KEY, '', isString);
  return [...rows].sort((a, b) => Number(b.id === last) - Number(a.id === last));
}

/**
 * The one "Dış yapay zekâyla çalış" dialog, in the app's frame: it takes the
 * question startOutsideAi was given, sends it straight to the one AI
 * connected (or lets the student pick one of several), and says how to go on
 * — with the way to the live canvas in this tab.
 */
export function OutsideAiDialogHost() {
  const { ask, picked, tab, close } = useOutsideAiStore();
  const connections = useOutsideConnections();
  const handoff = useHandoff();
  const navigate = useNavigate();
  const list = sortByLastPick(connections.data ?? []);
  const sentFor = useRef<HandoffAsk | null>(null);

  // One AI, picked in the click: on its way at once.
  useEffect(() => {
    if (!ask || !picked || sentFor.current === ask) return;
    sentFor.current = ask;
    handoff.send(ask, picked, tab);
  }, [ask, picked, tab, handoff]);

  const finish = () => {
    sentFor.current = null;
    handoff.reset();
    close();
  };
  const pick = (current: HandoffAsk, connection: OutsideConnection) => {
    localStore.set(LAST_PICK_KEY, connection.id);
    sentFor.current = current;
    handoff.send(current, connection);
  };

  const { sent } = handoff;
  return (
    <Dialog
      open={ask !== null}
      onClose={finish}
      title="Dış yapay zekâyla çalış"
      description={`Soru ve etiketlediğin satırlar kısa bir kodla bekler; yapay zekâ onu “${AI_CONNECTION_NAME}” bağlantısıyla açar. Yaptığı her şeyi Dış Asistan sayfasında adım adım görürsün.`}
      size="sm"
      footer={
        sent ? (
          <>
            <Button variant="ghost" onClick={finish}>
              Kapat
            </Button>
            <Button
              icon={ScrollText}
              data-autofocus
              onClick={() => {
                const path = sent.threadPath;
                finish();
                navigate(path);
              }}
            >
              İşlemleri izle
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={finish}>
            Vazgeç
          </Button>
        )
      }
    >
      {ask ? (
        <div className="space-y-4">
          {sent ? null : <AskPreview ask={ask} />}
          {handoff.error ? <Callout tone="danger">{handoff.error}</Callout> : null}
          {sent ? (
            <div className="space-y-3 text-sm">
              <p className="flex items-center gap-2 font-medium text-fg">
                <Check className="size-4 text-success" aria-hidden />
                {sent.connection.name} için hazır · kod <span className="font-mono tracking-wider">{sent.code}</span>
              </p>
              <p className="text-fg-muted">
                {sent.opened ? `${sent.connection.name} yeni sekmede açıldı. ` : ''}
                {sent.hint}
              </p>
              <div className="relative">
                <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-surface-muted/60 p-3 pr-10 font-mono text-xs whitespace-pre-wrap text-fg">{sent.copy}</pre>
                <button
                  type="button"
                  aria-label="Kopyala"
                  onClick={() => void navigator.clipboard.writeText(sent.copy).catch(() => undefined)}
                  className="absolute top-2 right-2 rounded-md p-2 text-fg-muted hover:bg-surface-hover hover:text-fg"
                >
                  <ClipboardCopy className="size-4" aria-hidden />
                </button>
              </div>
              <p className="text-xs text-fg-muted">
                {sent.copied ? 'Panoya kopyalandı. ' : ''}Bu sekmede Dış Asistan'ı açık bırakırsan yapay zekânın her adımı ve senden onay bekleyen kartları orada belirir.
              </p>
            </div>
          ) : handoff.pending || (picked && !handoff.error) ? (
            <p className="flex items-center gap-2 text-sm text-fg-muted">
              <Spinner className="size-4" /> Devir hazırlanıyor…
            </p>
          ) : connections.isPending ? (
            <Skeleton className="h-28" />
          ) : list.length === 0 ? (
            <NoConnection onClose={finish} />
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-medium text-fg-muted">Hangi yapay zekâyla?</p>
              {list.map((connection) => (
                <ConnectionChoice key={connection.id} connection={connection} disabled={handoff.pending} onPick={() => pick(ask, connection)} />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}

const refsList = (refs: HandoffRef | readonly HandoffRef[] | undefined): HandoffRef[] =>
  refs === undefined ? [] : 'kind' in refs ? [refs as HandoffRef] : [...(refs as readonly HandoffRef[])];

export interface OutsideAiButtonProps {
  /** The question, as the "Asistanla" button next to it would ask it. */
  text: string;
  refs?: HandoffRef | readonly HandoffRef[];
  needs?: 'files' | 'web' | 'write' | null;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Only the icon (with the label for screen readers): beside an icon button. */
  iconOnly?: boolean;
  className?: string;
}

/** The button beside every "Asistanla …": the same question, to an outside AI connected over MCP. */
export function OutsideAiButton({ text, refs, needs = null, variant = 'secondary', size = 'md', iconOnly = false, className }: OutsideAiButtonProps) {
  const connections = useOutsideConnections();
  const hidden = useHiddenModules();
  const label = outsideButtonLabel(connections.data);
  const title = connections.data?.length ? `Bu soruyu ${label} aç; yaptığı ${APP.at} canlı izlenir` : 'Dış bir yapay zekâyla çalış (MCP)';
  const start = () => startOutsideAi({ text, refs: refsList(refs), needs });
  // Dış Asistan is off for a student who never asked for it: no button that leads to connecting one.
  if (hidden.includes('outside_assistant')) return null;
  if (iconOnly) {
    return (
      <button
        type="button"
        title={title}
        aria-label={title}
        onClick={start}
        className={cn('inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg', className)}
      >
        <Plug className="size-4" aria-hidden />
      </button>
    );
  }
  return (
    <Button variant={variant} size={size} icon={Plug} title={title} className={className} onClick={start}>
      {label}
    </Button>
  );
}
