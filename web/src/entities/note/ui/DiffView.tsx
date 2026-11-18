import { cn } from '@shared/lib/cn';
import { useMemo } from 'react';
import { diffLines, withContext } from '../domain/diff';

export interface DiffViewProps {
  before: string;
  after: string;
  /** Kept lines shown around each change; the rest fold into "… N satır aynı". */
  context?: number;
  className?: string;
}

/** Two versions of a text, line by line: what went out in red, what came in in green. */
export function DiffView({ before, after, context = 2, className }: DiffViewProps) {
  const rows = useMemo(() => withContext(diffLines(before, after), context), [after, before, context]);
  if (rows.every((row) => row.kind === 'same' || row.kind === 'fold')) {
    return <p className={cn('text-sm text-fg-muted', className)}>Metin aynı.</p>;
  }
  return (
    <div className={cn('overflow-x-auto rounded-lg border border-border font-mono text-[12.5px] leading-relaxed', className)}>
      {rows.map((row, index) =>
        row.kind === 'fold' ? (
          <div key={index} className="bg-surface-muted px-3 py-0.5 text-fg-subtle select-none">
            … {row.count} satır aynı
          </div>
        ) : (
          <div
            key={index}
            className={cn(
              'flex gap-2 px-3 whitespace-pre-wrap break-words',
              row.kind === 'add' && 'bg-success/10 text-fg',
              row.kind === 'remove' && 'bg-danger/10 text-fg-muted line-through decoration-danger/40',
            )}
          >
            <span className={cn('w-3 shrink-0 select-none', row.kind === 'add' ? 'text-success' : row.kind === 'remove' ? 'text-danger' : 'text-fg-subtle')} aria-hidden>
              {row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ' '}
            </span>
            <span className="sr-only">{row.kind === 'add' ? 'eklendi: ' : row.kind === 'remove' ? 'çıkarıldı: ' : ''}</span>
            <span className="min-w-0">{row.text || ' '}</span>
          </div>
        ),
      )}
    </div>
  );
}
