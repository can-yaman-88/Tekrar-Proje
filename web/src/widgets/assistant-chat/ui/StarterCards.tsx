import { ASSISTANT_SLASH_TEMPLATES, type StarterCard } from '@contracts/assistant.contract';
import { useAssistantStarters } from '@entities/assistant';
import { cn } from '@shared/lib/cn';
import { Skeleton } from '@shared/ui';
import { ArrowUpRight, Brain, CalendarClock, Flame, ListChecks, NotebookPen, TrendingDown, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useChatActions } from '@features/assistant-cards';

const KIND_ICON: Record<StarterCard['kind'], LucideIcon> = {
  exam_without_topics: TriangleAlert,
  term_week_missing: CalendarClock,
  low_accuracy: TrendingDown,
  overdue: Flame,
  workload_gap: ListChecks,
  reviews_due: Brain,
  exam_soon: CalendarClock,
  missing_checkins: NotebookPen,
};

const TONE: Record<StarterCard['tone'], string> = {
  urgent: 'border-danger/30 hover:border-danger/60 [--tone:var(--danger)] [--tone-muted:var(--danger-muted)]',
  warning: 'border-warning/30 hover:border-warning/60 [--tone:var(--warning)] [--tone-muted:var(--warning-muted)]',
  info: 'border-primary/25 hover:border-primary/60 [--tone:var(--primary)] [--tone-muted:var(--primary-muted)]',
};

/**
 * "Bugün ne yapmalıyım?": what a new conversation opens with, read from the
 * student's real state — an exam without its topics, late work, days without
 * a check-in. A tap asks the question for them.
 */
export function StarterCards() {
  const actions = useChatActions();
  const starters = useAssistantStarters(actions.today);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <div className="mb-8 text-center">
        <span className="mx-auto mb-4 inline-flex size-14 items-center justify-center rounded-2xl bg-linear-to-br from-primary to-primary-hover text-on-primary shadow-raised">
          <Brain className="size-7" aria-hidden />
        </span>
        <h2 className="text-2xl font-semibold tracking-tight text-fg">Bugün ne çalışalım?</h2>
        <p className="mx-auto mt-1.5 max-w-lg text-sm text-fg-muted">
          Derslerini, görevlerini, hata defterini ve sınavlarını görüyorum. Plan değiştirmeden önce sorarım; her değişiklik geri alınabilir.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {starters.isPending
          ? Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-24 rounded-xl" />)
          : (starters.data?.cards ?? []).map((card) => {
              const Icon = KIND_ICON[card.kind];
              return (
                <button
                  key={card.kind}
                  type="button"
                  disabled={actions.busy}
                  onClick={() => actions.ask({ text: card.prompt, needs: card.needs, state: true, send: true })}
                  className={cn(
                    'group flex items-start gap-3 rounded-xl border bg-surface p-4 text-left shadow-soft transition-all hover:-translate-y-0.5 hover:shadow-raised disabled:opacity-50',
                    TONE[card.tone],
                  )}
                >
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-(--tone-muted) text-(--tone)">
                    <Icon className="size-[18px]" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 text-sm font-semibold text-fg">
                      {card.title}
                      <ArrowUpRight className="size-3.5 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-fg-muted">{card.body}</span>
                  </span>
                </button>
              );
            })}
      </div>
      {!starters.isPending && (starters.data?.cards.length ?? 0) === 0 ? (
        <p className="mt-2 text-center text-sm text-fg-muted">Bugün acil bir şey görünmüyor. Aşağıdan istediğini sor.</p>
      ) : null}

      <div className="mt-8">
        <p className="mb-2 text-center text-xs font-medium tracking-wide text-fg-subtle uppercase">Hazır sorular · mesaj kutusunda / yaz</p>
        <div className="flex flex-wrap justify-center gap-2">
          {ASSISTANT_SLASH_TEMPLATES.map((template) => (
            <button
              key={template.command}
              type="button"
              title={template.description}
              onClick={() =>
                actions.ask({
                  text: template.pick ? template.command : template.prompt,
                  intent: template.intent,
                  needs: template.needs,
                  state: template.state,
                })
              }
              className="inline-flex h-8 items-center rounded-full border border-border bg-surface px-3 text-[13px] text-fg-muted transition-colors hover:border-primary/40 hover:text-fg"
            >
              {template.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
