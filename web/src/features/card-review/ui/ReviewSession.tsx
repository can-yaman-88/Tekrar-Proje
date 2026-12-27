import { CARD_SOURCE_LABELS, type CardRating, LEECH_LAPSES } from '@contracts/cards.contract';
import { type Card, CardContent, type CardFilter, CardTypeBadge, isRepairable, percent, useDeleteCards } from '@entities/card';
import { notebookPath, quizPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import {
  Badge,
  Button,
  Callout,
  Card as Panel,
  EmptyState,
  ErrorState,
  IconButton,
  Menu,
  MenuItem,
  type MenuTriggerProps,
  ProgressBar,
  Skeleton,
} from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { CheckCheck, Layers, PencilLine, Scissors, Sparkles, ThumbsDown, Trash2, Undo2, WandSparkles } from 'lucide-react';
import { type MutableRefObject, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useReviewSession } from '../model/useReviewSession';
import { CardRepairDialog, type CardRepairRequest } from './CardRepairDialog';

export interface ReviewSessionProps {
  filter: CardFilter;
  /** What the session is about, when it is not every due card: "Gauss yasası", "Vize 1". */
  scopeLabel?: string | null;
  onEdit?: (card: Card) => void;
  onAskAssistant?: (card: Card) => void;
  /** Shown when the session ends or has nothing to ask: links back, "Kart ekle". */
  footer?: ReactNode;
}

const RATING_STYLE: Record<CardRating, string> = {
  1: 'border-danger/40 text-danger hover:bg-danger-muted',
  2: 'border-warning/40 text-warning hover:bg-warning-muted',
  3: 'border-success/40 text-success hover:bg-success-muted',
  4: 'border-primary/40 text-primary hover:bg-primary-muted',
};

const REASON_LABEL = { learning: 'Öğreniliyor', review: 'Tekrar', exam: 'Sınav öncesi', new: 'Yeni' } as const;

/** Not when the student is typing, or a dialog is open over the session. */
function keyIsOurs(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return false;
  if (document.querySelector('dialog[open]')) return false;
  return !event.ctrlKey && !event.metaKey && !event.altKey;
}

type BadAction = 'delete' | 'rewrite' | 'split';

/**
 * Kartlar, one at a time: the question, "Cevabı göster", then Tekrar · Zor ·
 * İyi · Kolay with where each would send the card. Space shows the answer
 * (then means İyi), 1–4 answer, Z takes the last answer back, E edits, K
 * says the card is bad (delete, rewrite, split).
 *
 * The front is blind to its context: the course and the card's type only —
 * a topic's name would give a "which method?" card away. The topic, its
 * syllabus week and where the card came from show once it is turned.
 */
export function ReviewSession({ filter, scopeLabel, onEdit, onAskAssistant, footer }: ReviewSessionProps) {
  const session = useReviewSession(filter);
  const { current, revealed, phase } = session;
  const remove = useDeleteCards();
  const [repair, setRepair] = useState<CardRepairRequest | null>(null);
  const badTrigger = useRef<HTMLButtonElement | null>(null);

  const { dropCard, replaceCard } = session;
  const onBad = useCallback(
    (card: Card, action: BadAction) => {
      if (action !== 'delete') {
        setRepair({ card, mode: action });
        return;
      }
      remove.mutate([card.id], {
        onSuccess: () => {
          dropCard(card.id);
          showToast('Kart silindi.', 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      });
    },
    [remove, dropCard],
  );

  useEffect(() => {
    if (phase !== 'studying') return;
    const onKey = (event: KeyboardEvent) => {
      if (!keyIsOurs(event)) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        if (revealed) session.answer(3);
        else session.reveal();
        return;
      }
      if (revealed && ['1', '2', '3', '4'].includes(event.key)) {
        event.preventDefault();
        session.answer(Number(event.key) as CardRating);
        return;
      }
      if (event.key === 'z' || event.key === 'Z') {
        event.preventDefault();
        session.undoLast();
        return;
      }
      if ((event.key === 'e' || event.key === 'E') && current && onEdit) {
        event.preventDefault();
        onEdit(current.card);
        return;
      }
      if ((event.key === 'k' || event.key === 'K') && current) {
        event.preventDefault();
        badTrigger.current?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, revealed, session, current, onEdit]);

  const repairDialog = (
    <CardRepairDialog request={repair} onClose={() => setRepair(null)} onSaved={(cardId, cards) => replaceCard(cardId, cards)} />
  );

  if (phase === 'error' && session.error) {
    return <ErrorState title={session.error.title} message={session.error.message} action={{ label: 'Tekrar dene', onClick: session.retry }} />;
  }
  if (phase === 'loading') {
    return (
      <div className="mx-auto max-w-2xl space-y-4" aria-busy>
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-72 w-full rounded-2xl" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (phase === 'empty') {
    const upcoming = session.allCards
      .filter((card) => card.status === 'active' && card.schedule.state > 0)
      .map((card) => card.schedule.due)
      .sort()[0];
    return (
      <Panel className="mx-auto max-w-2xl">
        <EmptyState
          icon={CheckCheck}
          title={scopeLabel ? `${scopeLabel}: şu an çalışılacak kart yok` : 'Şu an çalışılacak kart yok'}
          message={
            upcoming
              ? `Sıradaki kart ${formatShortDate(localDateOf(upcoming))} günü gelecek. Yeni kart ekleyebilir ya da asistana kart çıkarttırabilirsin.`
              : 'Henüz kartın yok. Kartlar sayfasından ekleyebilir ya da asistana "kart çıkar" diyebilirsin.'
          }
        />
        {footer ? <div className="flex flex-wrap justify-center gap-2 px-4 pb-6">{footer}</div> : null}
      </Panel>
    );
  }
  if (phase === 'done') {
    const { summary } = session;
    return (
      <Panel className="mx-auto max-w-2xl">
        <EmptyState
          icon={CheckCheck}
          title="Bu oturum bitti"
          message={`${summary.cards} kart, ${summary.answers} cevap, ~${summary.minutes} dk. ${
            summary.learned > 0 ? `Öğrenilmiş kartlarda hatırlama ${percent(summary.recalled, summary.learned)}.` : ''
          }`}
        />
        {session.mistakePrompt ? <MistakePromptView session={session} /> : null}
        {session.leechPrompt ? (
          <LeechCallout lapses={session.leechPrompt.lapses} card={session.leechPrompt.card} onPick={onBad} onDismiss={session.dismissLeech} className="mx-4 mb-4" />
        ) : null}
        {footer ? <div className="flex flex-wrap justify-center gap-2 px-4 pb-6">{footer}</div> : null}
        {repairDialog}
      </Panel>
    );
  }
  if (!current) return null;
  const { card } = current;
  const exam = current.exam;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <ProgressBar value={session.total === 0 ? 0 : session.done / session.total} label="Oturumun ilerlemesi" className="flex-1" />
        <span className="flex shrink-0 items-center gap-2 text-xs font-semibold tabular-nums" aria-label="Kalan kartlar">
          <span className="text-primary" title="Yeni">{session.remaining.new}</span>
          <span className="text-danger" title="Öğreniliyor">{session.remaining.learning}</span>
          <span className="text-success" title="Tekrar">{session.remaining.review}</span>
        </span>
        <IconButton icon={Undo2} size="sm" label="Son cevabı geri al (Z)" disabled={!session.canUndo} onClick={session.undoLast} />
        {onEdit ? <IconButton icon={PencilLine} size="sm" label="Kartı düzenle (E)" onClick={() => onEdit(card)} /> : null}
        {onAskAssistant ? <IconButton icon={Sparkles} size="sm" label="Bu kartı asistana sor" onClick={() => onAskAssistant(card)} /> : null}
        <BadCardMenu card={card} triggerRef={badTrigger} onPick={onBad} />
      </div>

      <Panel className="min-h-72 px-6 py-6 sm:px-8">
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
          <Layers className="size-3.5" aria-hidden />
          {/* Blind front: the course only — the topic would give the answer away. */}
          <span className="min-w-0 truncate">{card.courseLabel ?? 'Derssiz kart'}</span>
          <CardTypeBadge type={card.cardType} />
          <Badge tone={current.reason === 'new' ? 'primary' : current.reason === 'learning' ? 'danger' : current.reason === 'exam' ? 'warning' : 'success'}>
            {current.reason === 'exam' && exam ? `${exam.title} · ${formatShortDate(exam.examDate)}` : REASON_LABEL[current.reason]}
          </Badge>
        </div>
        {card.schedule.lapses >= LEECH_LAPSES ? (
          <LeechCallout lapses={card.schedule.lapses} card={card} onPick={onBad} className="mb-4" />
        ) : null}
        <div className={cn('text-lg leading-relaxed text-fg', revealed && 'animate-slide-up')} key={`${card.id}-${String(revealed)}`}>
          <CardContent card={card} revealed={revealed} />
        </div>
        {revealed ? <CardContext card={card} /> : null}
      </Panel>

      {revealed ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Ne kadar hatırladın?">
          {session.ratingOptions.map((option) => (
            <button
              key={option.rating}
              type="button"
              onClick={() => session.answer(option.rating)}
              className={cn(
                'flex flex-col items-center gap-0.5 rounded-xl border bg-surface px-3 py-3 shadow-soft transition-colors',
                RATING_STYLE[option.rating],
              )}
            >
              <span className="text-sm font-semibold">
                {option.label} <kbd className="ml-1 text-xs font-normal opacity-60">{option.rating}</kbd>
              </span>
              <span className="text-xs text-fg-muted tabular-nums">{option.interval}</span>
            </button>
          ))}
        </div>
      ) : (
        <Button size="lg" fullWidth onClick={session.reveal}>
          Cevabı göster <kbd className="ml-2 text-xs font-normal opacity-70">Boşluk</kbd>
        </Button>
      )}

      {session.mistakePrompt ? <MistakePromptView session={session} /> : null}
      {session.leechPrompt ? (
        <LeechCallout lapses={session.leechPrompt.lapses} card={session.leechPrompt.card} onPick={onBad} onDismiss={session.dismissLeech} />
      ) : null}

      <p className="text-center text-xs text-fg-muted">
        Boşluk: göster, sonra İyi · 1–4: değerlendir · Z: geri al{onEdit ? ' · E: düzenle' : ''} · K: bu kart kötü
        {session.minutesLeft > 0 ? ` · kalan ~${session.minutesLeft} dk` : ''}
      </p>
      {repairDialog}
    </div>
  );
}

/** What the front kept quiet: the topic, its syllabus week, where the card came from. */
function CardContext({ card }: { card: Card }) {
  const place = [card.topicTitle ?? 'Konusuz kart', card.topicWeek !== null ? `${card.topicWeek}. hafta` : null].filter(Boolean).join(' · ');
  const source =
    card.source === 'quiz' && card.messageId ? (
      <Link to={quizPath(card.messageId)} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
        Mini sınav yanlışı
      </Link>
    ) : card.source === 'mistake' ? (
      <Link to={notebookPath('mistakes')} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
        Hata defteri
      </Link>
    ) : (
      CARD_SOURCE_LABELS[card.source]
    );
  return (
    <p className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-xs text-fg-muted">
      <span>
        <span className="font-medium text-fg">Konu:</span> {place}
      </span>
      <span aria-hidden>·</span>
      <span>
        <span className="font-medium text-fg">Kaynak:</span> {source}
      </span>
    </p>
  );
}

/** "Bu kart kötü": delete it, or have the model rewrite or split it (K). */
function BadCardMenu({
  card,
  triggerRef,
  onPick,
}: {
  card: Card;
  triggerRef: MutableRefObject<HTMLButtonElement | null>;
  onPick: (card: Card, action: BadAction) => void;
}) {
  const bind = (props: MenuTriggerProps) => (element: HTMLButtonElement | null) => {
    triggerRef.current = element;
    const { ref } = props;
    if (typeof ref === 'function') ref(element);
    else if (ref) (ref as MutableRefObject<HTMLButtonElement | null>).current = element;
  };
  return (
    <Menu
      label="Bu kart kötü"
      trigger={(props) => (
        <button
          {...props}
          ref={bind(props)}
          type="button"
          title="Bu kart kötü (K)"
          className="inline-flex h-8 items-center gap-2 rounded-lg px-2 text-xs font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <ThumbsDown className="size-4" aria-hidden />
          <span className="hidden sm:inline">Bu kart kötü</span>
        </button>
      )}
    >
      {isRepairable(card) ? (
        <>
          <MenuItem icon={WandSparkles} onSelect={() => onPick(card, 'rewrite')}>
            AI ile yeniden yaz
          </MenuItem>
          <MenuItem icon={Scissors} onSelect={() => onPick(card, 'split')}>
            İkiye böl
          </MenuItem>
        </>
      ) : null}
      <MenuItem icon={Trash2} tone="danger" onSelect={() => onPick(card, 'delete')}>
        Sil
      </MenuItem>
    </Menu>
  );
}

/** A card failed again and again: probably too much at once — rewrite, split or drop it. */
function LeechCallout({
  card,
  lapses,
  onPick,
  onDismiss,
  className,
}: {
  card: Card;
  lapses: number;
  onPick: (card: Card, action: BadAction) => void;
  onDismiss?: () => void;
  className?: string;
}) {
  const repairable = isRepairable(card);
  return (
    <Callout
      tone="warning"
      role="status"
      title={`Bu kartta ${lapses}. kez takıldın — kart çok karmaşık olabilir.`}
      className={className}
      actions={
        <>
          {repairable ? (
            <>
              <Button size="sm" variant="secondary" icon={WandSparkles} onClick={() => onPick(card, 'rewrite')}>
                Yeniden yaz
              </Button>
              <Button size="sm" variant="secondary" icon={Scissors} onClick={() => onPick(card, 'split')}>
                İkiye böl
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => onPick(card, 'delete')}>
            Sil
          </Button>
          {onDismiss ? (
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Şimdi değil
            </Button>
          ) : null}
        </>
      }
    >
      Aynı soruyu tekrar sormak yerine daha küçük, daha net bir kart dene.
    </Callout>
  );
}

function MistakePromptView({ session }: { session: ReturnType<typeof useReviewSession> }) {
  if (!session.mistakePrompt) return null;
  return (
    <Callout
      tone="info"
      title="Bu hatayı üç farklı günde doğru hatırladın"
      className="mx-4 mb-4"
      actions={
        <>
          <Button size="sm" onClick={session.resolveMistake}>
            Hata defterinde kapat
          </Button>
          <Button size="sm" variant="ghost" onClick={session.dismissMistake}>
            Şimdi değil
          </Button>
        </>
      }
    >
      “<MathText>{session.mistakePrompt.front}</MathText>” artık oturmuş görünüyor. Kapatırsan kart tekrar etmeye devam eder.
    </Callout>
  );
}
