import { MAS_ASSIST_TEXT_MAX } from '@contracts/mas.contract';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatRelativeDay, formatShortDate } from '@shared/lib/date';
import { Button, Spinner } from '@shared/ui';
import { ArrowRight, Bot, CalendarClock, Check, CornerDownLeft, GraduationCap, Plus, Zap } from 'lucide-react';
import { useMasCommandBox } from '../model/useMasAssist';

const EXAMPLES = ['Bu hafta portfolyoya 3 saat ayır', 'Yarın neye yetişirim?', 'Market ve fatura işlerini cumartesiye koy'];

/**
 * A terminal-style box: the MAS assistant sees the MAS lists and — read-only —
 * the study load, answers in a few sentences and proposes MAS tasks to tick.
 */
export function MasCommandBox() {
  const box = useMasCommandBox();
  const { answer } = box;

  return (
    <section aria-labelledby="mas-assist-title" className="neon-panel neon-scan overflow-hidden">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Bot className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-assist-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Komut
        </h2>
        <span className="text-xs text-fg-subtle">akademik yükü görür, yalnızca MAS'a yazar</span>
      </header>
      <form
        className="p-4"
        onSubmit={(event) => {
          event.preventDefault();
          box.submit();
        }}
      >
        <label className="flex items-start gap-2 rounded-xl border border-border-strong bg-background/70 px-3 py-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/35">
          <span className="mt-0.5 font-mono text-primary" aria-hidden>
            &gt;
          </span>
          <span className="sr-only">MAS asistanına yaz</span>
          <textarea
            value={box.text}
            onChange={(event) => box.setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                box.submit();
              }
            }}
            rows={2}
            maxLength={MAS_ASSIST_TEXT_MAX}
            placeholder="Yarın P1 için 2 saat tasarım, perşembe market…"
            className="min-h-11 w-full resize-none bg-transparent font-mono text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          <Button type="submit" size="sm" disabled={!box.text.trim()} loading={box.isAsking} aria-label="Gönder" className="mt-0.5">
            <CornerDownLeft className="size-3.5" aria-hidden />
          </Button>
        </label>
        {!answer && !box.isAsking ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => box.setText(example)}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-fg-muted transition-colors hover:border-primary hover:text-primary"
              >
                {example}
              </button>
            ))}
          </div>
        ) : null}
      </form>

      {box.isAsking ? (
        <p className="flex items-center gap-2 px-4 pb-4 font-mono text-xs text-fg-muted">
          <Spinner className="size-3.5" /> akademik yük ve MAS listesi okunuyor…
        </p>
      ) : null}

      {answer ? (
        <div className="space-y-3 border-t border-border px-4 py-4" aria-live="polite">
          <p className={cn('text-sm', answer.source === 'model' ? 'text-fg' : 'text-warning')}>{answer.reply}</p>
          {answer.academic.examsSoon.length > 0 || answer.academic.todayOpenMinutes > 0 ? (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_oklab,var(--neon-cyan)_14%,transparent)] px-2.5 py-1 text-[var(--neon-cyan)]">
                <GraduationCap className="size-3.5" aria-hidden />
                bugün {formatMinutes(answer.academic.todayOpenMinutes)} ders işi
              </span>
              {answer.academic.examsSoon.map((exam) => (
                <span key={`${exam.title}-${exam.date}`} className="inline-flex items-center gap-1 rounded-full bg-warning-muted px-2.5 py-1 text-warning">
                  <CalendarClock className="size-3.5" aria-hidden />
                  {exam.title} · {formatRelativeDay(exam.date, box.today)}
                </span>
              ))}
            </div>
          ) : null}
          {box.rows.length > 0 ? (
            <div className="space-y-2">
              <ul className="space-y-1.5">
                {box.rows.map((row) => (
                  <li key={row.key}>
                    <button
                      type="button"
                      aria-pressed={row.selected}
                      onClick={() => box.toggle(row.key)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                        row.selected ? 'border-primary/60 bg-primary-muted/50' : 'border-border opacity-60 hover:opacity-100',
                      )}
                    >
                      <span className={cn('grid size-4 shrink-0 place-items-center rounded border', row.selected ? 'border-primary bg-primary text-on-primary' : 'border-border-strong')}>
                        {row.selected ? <Check className="size-3" aria-hidden /> : null}
                      </span>
                      {row.proposal.kind === 'new_task' ? (
                        <>
                          <Plus className="size-3.5 shrink-0 text-primary" aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-fg">{row.proposal.title}</span>
                          <span className="shrink-0 text-xs text-fg-muted">
                            {row.proposal.projectTitle ?? 'günlük iş'} · {formatMinutes(row.proposal.estimatedMinutes)}
                            {row.proposal.scheduledDate ? ` · ${formatShortDate(row.proposal.scheduledDate)}` : ''}
                          </span>
                          {row.proposal.consumesCapacity ? <Zap className="size-3.5 shrink-0 text-primary" aria-label="akademik kapasiteden düşer" /> : null}
                        </>
                      ) : (
                        <>
                          <ArrowRight className="size-3.5 shrink-0 text-[var(--neon-cyan)]" aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-fg">{row.proposal.taskTitle}</span>
                          <span className="shrink-0 text-xs text-fg-muted">→ {formatShortDate(row.proposal.scheduledDate)}</span>
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <Button size="sm" icon={Check} onClick={box.accept} loading={box.isApplying} disabled={!box.rows.some((row) => row.selected)}>
                  Seçilenleri uygula
                </Button>
                <Button size="sm" variant="ghost" onClick={box.clear}>
                  Kapat
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={box.clear}>
              Kapat
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
