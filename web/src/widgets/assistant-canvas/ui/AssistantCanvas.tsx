import type { CanvasTab, PlanDiffCard, TelemetryCard } from '@contracts/assistant.contract';
import type { AssistantMessage, Mentionables } from '@entities/assistant';
import { PlanDiffCardView, TelemetryCardView, useChatActions } from '@features/assistant-cards';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { CalendarRange, ClipboardCheck, FileText, NotebookPen, X, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { FeynmanTab } from './FeynmanTab';
import { FilesTab } from './FilesTab';
import { QuizWorkspace } from './quiz/QuizWorkspace';

const TABS: { value: CanvasTab; label: string; icon: LucideIcon }[] = [
  { value: 'plan', label: 'Plan & Gidişat', icon: CalendarRange },
  { value: 'feynman', label: 'Feynman', icon: NotebookPen },
  { value: 'quiz', label: 'Canlı sınav', icon: ClipboardCheck },
  { value: 'files', label: 'Dosyalar', icon: FileText },
];

export interface CanvasSelection {
  tab: CanvasTab;
  /** The answer whose document or card is shown; null shows the newest of its kind. */
  messageId: string | null;
}

/** The newest answer (or the selected one) carrying what a tab shows. */
function pick<T>(answers: readonly AssistantMessage[], selected: string | null, read: (message: AssistantMessage) => T | null): { messageId: string; value: T } | null {
  const chosen = selected ? answers.find((message) => message.id === selected) : undefined;
  const fromChosen = chosen ? read(chosen) : null;
  if (chosen && fromChosen) return { messageId: chosen.id, value: fromChosen };
  for (const message of [...answers].reverse()) {
    const value = read(message);
    if (value) return { messageId: message.id, value };
  }
  return null;
}

function PlanTab({ answers, selected }: { answers: AssistantMessage[]; selected: string | null }) {
  const actions = useChatActions();
  const diffs = useMemo(() => {
    const rows: { messageId: string; card: PlanDiffCard; createdAt: string }[] = [];
    for (const message of answers) for (const card of message.cards) if (card.type === 'plan_diff') rows.push({ messageId: message.id, card, createdAt: message.createdAt });
    // Newest first, the one opened from an answer before all of them (sort is stable).
    return rows.reverse().sort((a, b) => Number(b.messageId === selected) - Number(a.messageId === selected));
  }, [answers, selected]);
  const telemetry = pick<TelemetryCard>(answers, selected, (message) => {
    const cards = message.cards.filter((card): card is TelemetryCard => card.type === 'telemetry');
    return cards.find((card) => card.exams.length > 0) ?? cards[0] ?? null;
  });

  if (diffs.length === 0 && !telemetry) {
    return (
      <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center">
        <CalendarRange className="mx-auto mb-2 size-8 text-fg-subtle" aria-hidden />
        <p className="text-sm font-medium text-fg">Bu sohbette henüz plan ya da gidişat yok</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {[
            { text: 'Gelecek haftamı planla ve önizlemesini göster.', needs: 'write' as const, label: 'Gelecek haftayı planla' },
            { text: 'Son 2 haftadır gidişatım nasıl? Kapasitem ve çalışma sürelerim ne durumda?', needs: null, label: 'Gidişatım nasıl?' },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={actions.busy}
              onClick={() => actions.ask({ text: item.text, needs: item.needs, send: true })}
              className="inline-flex h-8 items-center rounded-full border border-primary/30 bg-primary-muted/50 px-3 text-[13px] font-medium text-primary hover:border-primary disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {telemetry ? <TelemetryCardView card={telemetry.value} /> : null}
      {diffs.map(({ messageId, card, createdAt }) => (
        <PlanDiffCardView key={`${messageId}:${card.id}`} messageId={messageId} card={card} createdAt={createdAt} compact />
      ))}
    </div>
  );
}

/**
 * The right half of the workspace: plans and pace, the Feynman check, the
 * live quiz, and the documents — each tab showing the newest of its kind in
 * this conversation, or the one the student opened from an answer.
 */
export function AssistantCanvas({
  answers,
  selection,
  mentionables,
  onSelect,
  onClose,
}: {
  answers: AssistantMessage[];
  selection: CanvasSelection;
  mentionables: Mentionables | undefined;
  onSelect: (selection: CanvasSelection) => void;
  onClose: () => void;
}) {
  const actions = useChatActions();
  const feynman = pick(answers, selection.messageId, (message) => (message.canvas?.kind === 'feynman_review' ? message.canvas : null));
  const quiz = pick(answers, selection.messageId, (message) => (message.canvas?.kind === 'quiz' ? message.canvas : null));
  const document = pick(answers, selection.messageId, (message) =>
    message.canvas?.kind === 'material' || message.canvas?.kind === 'research_report' ? message.canvas : null,
  );
  const counts: Record<CanvasTab, number> = {
    plan: answers.reduce((sum, message) => sum + message.cards.filter((card) => card.type === 'plan_diff' || card.type === 'telemetry').length, 0),
    feynman: answers.filter((message) => message.canvas?.kind === 'feynman_review').length,
    quiz: answers.filter((message) => message.canvas?.kind === 'quiz').length,
    files: answers.filter((message) => message.canvas?.kind === 'material' || message.canvas?.kind === 'research_report').length,
  };

  return (
    <aside aria-label="Çalışma tuvali" className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex items-center gap-1 border-b border-border bg-surface px-2 py-1.5">
        <div role="tablist" aria-label="Tuval sekmeleri" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
          {TABS.map((tab) => {
            const active = selection.tab === tab.value;
            const Icon = tab.icon;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelect({ tab: tab.value, messageId: null })}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
                  active ? 'bg-primary-muted text-primary' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {tab.label}
                {counts[tab.value] > 0 ? (
                  <span className={cn('rounded-full px-1.5 text-[10px] tabular-nums', active ? 'bg-primary/15' : 'bg-surface-muted')}>{counts[tab.value]}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <IconButton icon={X} label="Tuvali kapat" size="sm" onClick={onClose} />
      </header>
      {/* relative: hidden labels (sr-only, absolute) deep in a quiz stay inside this scroller instead of stretching the page. */}
      <div role="tabpanel" className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {selection.tab === 'plan' ? <PlanTab answers={answers} selected={selection.messageId} /> : null}
        {selection.tab === 'feynman' ? <FeynmanTab artifact={feynman?.value ?? null} messageId={feynman?.messageId ?? null} mentionables={mentionables} /> : null}
        {selection.tab === 'quiz' ? (
          quiz ? (
            <QuizWorkspace
              threadId={actions.threadId}
              today={actions.today}
              messageId={quiz.messageId}
              artifact={quiz.value}
              mentionables={mentionables}
              variant="canvas"
              onExpand={() => actions.openQuiz(quiz.messageId)}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center">
              <ClipboardCheck className="mx-auto mb-2 size-8 text-fg-subtle" aria-hidden />
              <p className="text-sm font-medium text-fg">Çözülecek bir sınav yok</p>
              <p className="mt-1 text-xs text-fg-muted">"📄 Dosya & Sınav Üretici" açıkken bir konu için mini sınav ya da iki-dört konudan karışık set iste.</p>
            </div>
          )
        ) : null}
        {selection.tab === 'files' ? (
          <FilesTab key={document?.messageId ?? 'none'} messageId={document?.messageId ?? null} artifact={document?.value ?? null} mentionables={mentionables} />
        ) : null}
      </div>
    </aside>
  );
}
