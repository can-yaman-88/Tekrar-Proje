import { cn } from '@shared/lib/cn';
import { Button, Dialog, Skeleton } from '@shared/ui';
import type { MixedSetController } from '../model/useMixedSet';

const HINT_TONE = { muted: 'text-fg-muted', success: 'text-success', danger: 'text-danger' } as const;

/**
 * "Set nasıl geçti?" — one row per topic, one click for how many were right.
 * Each topic's score goes to its own review schedule.
 */
export function MixedSetDialog({ controller: vm }: { controller: MixedSetController }) {
  return (
    <Dialog
      open={vm.open}
      onClose={vm.onDismiss}
      title={vm.title}
      description={vm.subtitle}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={vm.onDismiss}>
            Vazgeç
          </Button>
          <Button disabled={!vm.canSubmit} loading={vm.isSaving} onClick={vm.onSubmit}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {vm.isLoading ? <Skeleton className="h-20 w-full" /> : null}
        {vm.error ? <p className="text-sm text-danger">{vm.error}</p> : null}
        {vm.rows.map((row) => (
          <fieldset key={row.id} className="space-y-2">
            <legend className="text-sm font-semibold text-fg">
              {row.letter ? `${row.letter} · ` : ''}
              {row.topicTitle}
            </legend>
            <p className="text-xs text-fg-muted">{row.problems} sorudan kaç doğru?</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${row.topicTitle}: doğru sayısı`}>
              {Array.from({ length: row.problems + 1 }, (_, n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={row.correct === n}
                  aria-label={`${row.problems} sorudan ${n} doğru`}
                  onClick={() => vm.onAnswer(row.id, n)}
                  className={cn(
                    'h-9 min-w-10 rounded-lg border px-2 text-sm font-semibold tabular-nums transition-colors',
                    row.correct === n
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-border bg-surface-muted text-fg hover:border-border-strong',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            <p className={cn('text-xs', HINT_TONE[row.hint.tone])}>{row.hint.text}</p>
          </fieldset>
        ))}
        <p className="text-[13px] text-fg-muted">
          %60’ın altında kalan konu yarın yeniden karşına gelir; set yine de bitmiş sayılır.
        </p>
      </div>
    </Dialog>
  );
}
