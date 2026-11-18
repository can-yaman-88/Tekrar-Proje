import type { ExamScopePickerCard, ExamScopeSetCard } from '@contracts/assistant.contract';
import { examPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort } from '@shared/lib/date';
import { Badge, Button } from '@shared/ui';
import { CheckCheck, ListChecks, RotateCcw, Send } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { cardOpKey, useChatActions } from '../../model/chatActions';
import { CardShell } from '../CardShell';

const REASON: Record<ExamScopePickerCard['reason'], string> = {
  no_topics: 'Bu sınav için henüz konu kapsamı seçilmemiş. Hangi konulardan sorumlusun?',
  no_term_week: 'Dersin dönem haftası bilinmiyor; "5. haftaya kadar" gibi bir kapsamı yerleştirmek için bu haftanın kaçıncı hafta olduğunu da seç.',
  confirm: 'Sınavın kapsadığı konular bunlar mı? Değiştirmek istediklerini işaretle.',
};

/**
 * "Matematik vizesi için henüz konu kapsamı seçilmemiş": the course's topics
 * in syllabus order, picked by week or one by one. The pick goes back with
 * the next question; the assistant writes it with set_exam_topics and plans.
 */
export function ExamScopePickerCardView({ messageId, card }: { messageId: string; card: ExamScopePickerCard }) {
  const actions = useChatActions();
  const weekId = useId();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(card.topics.filter((topic) => topic.selected).map((topic) => topic.id)));
  const [currentWeek, setCurrentWeek] = useState<number | null>(card.currentWeek);
  const [sent, setSent] = useState(false);
  const weeks = useMemo(() => {
    const groups = new Map<number | null, ExamScopePickerCard['topics']>();
    for (const topic of [...card.topics].sort((a, b) => (a.week ?? 99) - (b.week ?? 99) || a.position - b.position)) {
      groups.set(topic.week, [...(groups.get(topic.week) ?? []), topic]);
    }
    return [...groups.entries()];
  }, [card.topics]);
  const knownWeeks = weeks.map(([week]) => week).filter((week): week is number => week !== null);
  const toggle = (ids: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const upTo = (week: number) => setSelected(new Set(card.topics.filter((topic) => topic.week !== null && topic.week <= week).map((topic) => topic.id)));
  const chosenWeeks = card.topics.flatMap((topic) => (selected.has(topic.id) && topic.week !== null ? [topic.week] : []));
  const termWeek = card.currentWeek;
  const summary =
    selected.size === 0
      ? ''
      : `${card.exam.title} için ${selected.size} konu seçtim${chosenWeeks.length ? ` (${Math.min(...chosenWeeks)}–${Math.max(...chosenWeeks)}. haftalar)` : ''}.${
          currentWeek && card.reason === 'no_term_week' ? ` Şu an ${currentWeek}. haftadayız.` : ''
        } Planı buna göre çıkar.`;

  return (
    <CardShell
      icon={ListChecks}
      accent="warning"
      title={`${card.exam.title} · kapsam`}
      subtitle={
        <>
          <Link to={examPath(card.exam.id)} className="hover:text-primary hover:underline">
            {card.exam.courseName}
          </Link>{' '}
          · {formatDayShort(card.exam.date)} · {card.exam.daysLeft} gün kaldı
        </>
      }
      badge={<Badge tone={selected.size ? 'primary' : 'warning'}>{selected.size} seçili</Badge>}
      footer={
        <>
          <Button
            size="sm"
            icon={Send}
            disabled={selected.size === 0 || sent || actions.busy || (card.reason === 'no_term_week' && !currentWeek)}
            onClick={() => {
              setSent(true);
              // The teaching week goes along only when the card asked for it.
              actions.answerExamScope({ messageId, cardId: card.id, topicIds: [...selected], currentWeek: card.reason === 'no_term_week' ? currentWeek : null, summary });
            }}
          >
            {sent ? 'Gönderildi' : 'Kapsamı kaydet ve planla'}
          </Button>
          <Button size="sm" variant="ghost" icon={CheckCheck} onClick={() => setSelected(new Set(card.topics.map((topic) => topic.id)))}>
            Tümünü seç
          </Button>
          {selected.size > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Temizle
            </Button>
          ) : null}
        </>
      }
    >
      <p className="mb-3 text-sm text-fg-muted">{REASON[card.reason]}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        {termWeek ? (
          <Button size="sm" variant="secondary" onClick={() => upTo(termWeek)}>
            Bu haftaya kadar ({termWeek}. hafta)
          </Button>
        ) : null}
        {knownWeeks.length > 1 ? (
          <label className="inline-flex items-center gap-1.5 text-fg-muted">
            Hafta 1 –
            <select
              className="h-8 rounded-md border border-border bg-surface px-2 text-fg"
              defaultValue=""
              onChange={(event) => event.target.value && upTo(Number(event.target.value))}
            >
              <option value="" disabled>
                son hafta
              </option>
              {knownWeeks.map((week) => (
                <option key={week} value={week}>
                  {week}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {card.reason === 'no_term_week' ? (
          <label htmlFor={weekId} className="inline-flex items-center gap-1.5 text-fg-muted">
            Bu hafta kaçıncı hafta?
            <input
              id={weekId}
              type="number"
              min={1}
              max={30}
              value={currentWeek ?? ''}
              onChange={(event) => setCurrentWeek(event.target.value ? Math.max(1, Math.min(30, Number(event.target.value))) : null)}
              className="h-8 w-16 rounded-md border border-border bg-surface px-2 text-fg"
            />
          </label>
        ) : null}
      </div>
      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        {weeks.map(([week, topics]) => {
          const all = topics.every((topic) => selected.has(topic.id));
          return (
            <div key={week ?? 'none'} className="rounded-lg border border-border">
              <button
                type="button"
                onClick={() => toggle(topics.map((topic) => topic.id), !all)}
                className="flex w-full items-center justify-between rounded-t-lg bg-surface-muted/60 px-3 py-1.5 text-xs font-semibold text-fg-muted hover:bg-surface-hover"
              >
                <span>{week === null ? 'Haftası belirsiz' : `${week}. hafta`}</span>
                <span className={cn(all ? 'text-primary' : 'text-fg-subtle')}>{all ? 'Haftayı çıkar' : 'Haftayı ekle'}</span>
              </button>
              <ul className="divide-y divide-border">
                {topics.map((topic) => (
                  <li key={topic.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-surface-hover">
                      <input
                        type="checkbox"
                        checked={selected.has(topic.id)}
                        onChange={(event) => toggle([topic.id], event.target.checked)}
                        className="size-4 accent-primary"
                      />
                      <span className="min-w-0 flex-1 truncate text-fg">{topic.title}</span>
                      <span className="text-[11px] text-fg-subtle">{topic.handle}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </CardShell>
  );
}

export function ExamScopeSetCardView({ messageId, card }: { messageId: string; card: ExamScopeSetCard }) {
  const actions = useChatActions();
  const pending = actions.pendingCardOp === cardOpKey(messageId, card.id, 'undo');
  return (
    <CardShell
      icon={ListChecks}
      accent={card.status === 'set' ? 'success' : 'neutral'}
      title={`${card.examTitle} kapsamı ${card.status === 'set' ? 'kaydedildi' : 'geri alındı'}`}
      subtitle={`${card.topicIds.length} konu${card.weeks?.from || card.weeks?.until ? ` · ${card.weeks.from ?? 1}–${card.weeks.until ?? '…'}. haftalar` : ''}${
        card.previousTopicIds.length ? ` · önceden ${card.previousTopicIds.length} konu vardı` : ''
      }`}
      footer={
        card.status === 'set' ? (
          <Button size="sm" variant="secondary" icon={RotateCcw} loading={pending} onClick={() => actions.cardAction(messageId, card.id, 'undo')}>
            Geri al
          </Button>
        ) : undefined
      }
    >
      <p className="text-xs leading-relaxed text-fg-muted">{card.topicTitles.join(' · ')}</p>
    </CardShell>
  );
}
