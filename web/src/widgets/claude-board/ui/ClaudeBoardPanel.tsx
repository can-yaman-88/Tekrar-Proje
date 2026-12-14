import {
  type ClaudeBoardSection,
  type ClaudeBoardVersion,
  seenLabel,
  useClaudeBoard,
  useClaudeBoardVersions,
} from '@entities/outside-ai';
import { cn } from '@shared/lib/cn';
import { Badge, Button, Spinner } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { ChevronDown, History, RotateCcw, StickyNote } from 'lucide-react';
import { useState } from 'react';

function BoardBody({ sections, markdown }: { sections: readonly ClaudeBoardSection[]; markdown: string }) {
  if (sections.length > 0) {
    return (
      <div className="grid gap-3 md:grid-cols-2">
        {sections.map((section) => (
          <article key={section.id} className="rounded-xl border border-border bg-surface px-3.5 py-3">
            <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-primary uppercase">{section.title ?? section.id}</h3>
            <div className="text-sm text-fg">
              <Markdown compact>{section.markdown}</Markdown>
            </div>
          </article>
        ))}
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-fg">
      <Markdown compact>{markdown}</Markdown>
    </div>
  );
}

/**
 * The single pinned "Claude panosu" on the Dış Asistan page: the latest
 * Markdown / sections an outside AI wrote with set_board, and its archived
 * versions (claude_board_versions). The badge (v1, v2…) is how many times it
 * was written.
 */
export function ClaudeBoardPanel({ defaultOpen = false, className }: { defaultOpen?: boolean; className?: string }) {
  const boardQuery = useClaudeBoard();
  const [expandedChoice, setExpandedChoice] = useState<boolean | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<ClaudeBoardVersion | null>(null);
  const versionsQuery = useClaudeBoardVersions(showHistory);

  const board = boardQuery.data;
  if (!board) return null;

  const open = expandedChoice ?? defaultOpen;
  const active = selectedVersion ?? board;

  return (
    <section
      aria-label="Claude panosu"
      className={cn('rounded-xl border border-border bg-surface-muted/40 px-3 py-2 sm:px-3.5', className)}
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExpandedChoice(!open)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-0.5 text-left hover:text-primary"
          >
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary-muted text-primary">
              <StickyNote className="size-3.5" aria-hidden />
            </span>
            <span className="text-[13px] font-semibold text-fg">Claude panosu</span>
            <Badge tone="primary">sürüm {board.version}</Badge>
            <span className="hidden truncate text-xs text-fg-subtle sm:inline">
              son güncelleme {seenLabel(board.updatedAt)}
            </span>
            <ChevronDown
              className={cn('ml-auto size-4 shrink-0 text-fg-muted transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          </button>
          {open ? (
            <Button
              size="sm"
              variant={showHistory ? 'secondary' : 'ghost'}
              icon={History}
              onClick={() => setShowHistory((current) => !current)}
            >
              Sürümler
            </Button>
          ) : null}
        </div>

        {open ? (
          <div className="mt-3 space-y-3 pb-1">
            {selectedVersion ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-muted/40 px-3 py-1.5 text-xs">
                <span className="font-medium text-fg">
                  Eski sürüm v{selectedVersion.version} görüntüleniyor ({seenLabel(selectedVersion.createdAt)})
                </span>
                <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setSelectedVersion(null)}>
                  Güncel sürüme dön
                </Button>
              </div>
            ) : null}

            <BoardBody sections={active.sections} markdown={active.markdown} />

            {showHistory ? (
              <div className="rounded-xl border border-border bg-surface px-3.5 py-2.5">
                <p className="mb-2 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">
                  Sürüm geçmişi
                </p>
                {versionsQuery.isPending ? (
                  <div className="flex items-center gap-2 py-1 text-xs text-fg-muted">
                    <Spinner className="size-3.5" /> Sürümler yükleniyor…
                  </div>
                ) : (versionsQuery.data ?? []).length === 0 ? (
                  <p className="text-xs text-fg-subtle">Henüz eski sürüm yok; bir sonraki güncellemede saklanır.</p>
                ) : (
                  <ul className="space-y-1">
                    <li>
                      <button
                        type="button"
                        onClick={() => setSelectedVersion(null)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition-colors',
                          selectedVersion === null ? 'bg-primary-muted font-medium text-primary' : 'text-fg hover:bg-surface-hover',
                        )}
                      >
                        <span>v{board.version} (güncel)</span>
                        <span className="text-fg-subtle">{seenLabel(board.updatedAt)}</span>
                      </button>
                    </li>
                    {(versionsQuery.data ?? []).map((ver) => {
                      const picked = selectedVersion?.id === ver.id;
                      return (
                        <li key={ver.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedVersion(ver)}
                            className={cn(
                              'flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition-colors',
                              picked ? 'bg-primary-muted font-medium text-primary' : 'text-fg hover:bg-surface-hover',
                            )}
                          >
                            <span>
                              v{ver.version} · {ver.actor}
                            </span>
                            <span className="text-fg-subtle">{seenLabel(ver.createdAt)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
