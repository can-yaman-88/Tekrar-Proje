import type { AssistantSlashTemplate } from '@contracts/assistant.contract';
import { REF_VISUAL } from '@entities/assistant';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { CalendarDays, CornerDownLeft, Slash, X } from 'lucide-react';
import { Fragment, useEffect, useRef } from 'react';
import type { MenuRow } from '../model/useComposer';

const PICK_PROMPT: Record<NonNullable<AssistantSlashTemplate['pick']>, string> = {
  exam: 'Hangi sınav?',
  course: 'Hangi ders?',
  topic: 'Hangi konu?',
  day: 'Hangi gün?',
};

const groupOf = (row: MenuRow): string => (row.kind === 'template' ? 'Hazır sorular' : row.option.group);

/** The list under the caret: references to point at, "/" templates, or what a template needs picked. */
export function MentionMenu({
  rows,
  highlighted,
  loading,
  picking,
  pickQuery,
  onChoose,
  onHover,
  onClose,
}: {
  rows: MenuRow[];
  highlighted: number;
  loading: boolean;
  picking: AssistantSlashTemplate | null;
  pickQuery: string;
  onChoose: (row: MenuRow) => void;
  onHover: (index: number) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);

  return (
    <div className="absolute inset-x-0 bottom-full z-30 mb-2 animate-slide-up overflow-hidden rounded-xl border border-border bg-surface shadow-raised">
      <div className="flex items-center justify-between border-b border-border px-3 py-2 text-xs text-fg-muted">
        <span className="font-medium">
          {picking ? (
            <>
              <span className="text-fg">{picking.command}</span> · {picking.pick ? PICK_PROMPT[picking.pick] : ''}
              {pickQuery ? <span className="ml-1 rounded bg-surface-muted px-1.5 py-0.5 text-fg">{pickQuery}</span> : null}
            </>
          ) : (
            'Seç: ↑ ↓ · Enter · Esc'
          )}
        </span>
        <button type="button" onClick={onClose} aria-label="Menüyü kapat" className="rounded p-0.5 hover:bg-surface-hover">
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <div ref={listRef} role="listbox" aria-label="Öneriler" className="max-h-72 overflow-y-auto p-1">
        {loading ? (
          <div className="flex items-center gap-2 px-3 py-3 text-sm text-fg-muted">
            <Spinner className="size-4" /> Dersler ve konular okunuyor…
          </div>
        ) : rows.length === 0 ? (
          <p className="px-3 py-3 text-sm text-fg-muted">Eşleşen bir şey yok.</p>
        ) : (
          rows.map((row, index) => {
            const group = groupOf(row);
            const previous = rows[index - 1];
            const showGroup = !previous || groupOf(previous) !== group;
            const active = index === highlighted;
            return (
              <Fragment key={row.kind === 'template' ? row.template.command : `${row.option.kind}:${row.option.id}`}>
                {showGroup ? <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">{group}</p> : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-index={index}
                  onMouseEnter={() => onHover(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onChoose(row)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                    active ? 'bg-primary-muted text-fg' : 'text-fg hover:bg-surface-hover',
                  )}
                >
                  {row.kind === 'template' ? (
                    <>
                      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
                        <Slash className="size-3.5" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">
                          {row.template.label} <span className="font-normal text-fg-subtle">{row.template.command}</span>
                        </span>
                        <span className="block truncate text-xs text-fg-muted">{row.template.description}</span>
                      </span>
                    </>
                  ) : (
                    <>
                      {(() => {
                        const visual = REF_VISUAL[row.option.kind];
                        const Icon = row.option.group === 'Günler' ? CalendarDays : visual.icon;
                        return (
                          <span className={cn('inline-flex size-7 shrink-0 items-center justify-center rounded-lg', visual.tone)}>
                            <Icon className="size-3.5" aria-hidden />
                          </span>
                        );
                      })()}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{row.option.label}</span>
                        <span className="block truncate text-xs text-fg-muted">{row.option.detail}</span>
                      </span>
                    </>
                  )}
                  {active ? <CornerDownLeft className="size-3.5 shrink-0 text-fg-subtle" aria-hidden /> : null}
                </button>
              </Fragment>
            );
          })
        )}
      </div>
    </div>
  );
}
