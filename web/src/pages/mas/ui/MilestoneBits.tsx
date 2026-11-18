import { cn } from '@shared/lib/cn';
import { GraduationCap } from 'lucide-react';

/** "🎓 Sınav haftası (hafifletilmiş)" — with the exams it protects as its tooltip. */
export function ExamWeekBadge({ summary, compact = false }: { summary: string | null; compact?: boolean }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-full bg-warning-muted px-2 py-0.5 text-[11px] font-medium text-warning"
      title={summary ?? undefined}
    >
      <GraduationCap className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{compact ? 'Sınav haftası' : `Sınav haftası (hafifletilmiş)${summary ? ` · ${summary}` : ''}`}</span>
    </span>
  );
}

/** A handle chip: M1, W3, P2 — the names the command box understands. */
export function HandleChip({ handle, className }: { handle: string | null; className?: string }) {
  if (!handle) return null;
  return (
    <span className={cn('inline-flex h-5 items-center rounded-md border border-primary/40 px-1.5 font-mono text-[11px] font-semibold text-primary', className)}>
      {handle}
    </span>
  );
}

/** Finished minutes against a target, as a thin bar. */
export function ProgressLine({ percent, className }: { percent: number; className?: string }) {
  return (
    <span className={cn('block h-1.5 overflow-hidden rounded-full bg-background', className)} aria-hidden>
      <span
        className={cn('block h-full rounded-full bg-primary transition-[width]', percent > 0 && 'neon:shadow-[0_0_10px_var(--neon)]')}
        style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
      />
    </span>
  );
}
