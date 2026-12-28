import type { CardOp } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { useCardAction } from '@entities/assistant';
import {
  ageText,
  outsideAiKeys,
  PENDING_KIND_LABEL,
  type PendingApproval,
  type StudentQuestion,
  StudentQuestionRow,
} from '@entities/outside-ai';
import { AssistantCardView, type ChatActions, ChatActionsContext, cardOpKey } from '@features/assistant-cards';
import { assistantThreadPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, EmptyState, Skeleton, ToggleChip } from '@shared/ui';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Clock, MessageSquareReply, MessagesSquare } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';

type PendingFilter = 'all' | PendingApproval['kind'];

/**
 * One waiting card, drawn exactly as in the assistant chat (Uygula / Geri al
 * / Vazgeç work the same), with where it came from on top.
 */
function PendingCard({
  item,
  today,
  pendingCardOp,
  setPendingCardOp,
}: {
  item: PendingApproval;
  today: IsoDate;
  pendingCardOp: string | null;
  setPendingCardOp: (key: string | null) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const card = useCardAction();
  const toThread = () => navigate(assistantThreadPath(item.threadId, item.messageId));

  const actions: ChatActions = {
    threadId: item.threadId,
    today,
    linkedTask: null,
    busy: false,
    pendingCardOp,
    cardAction: (messageId: string, cardId: string, op: CardOp, selectedIds?: string[]) => {
      setPendingCardOp(cardOpKey(messageId, cardId, op));
      card.mutate(
        { threadId: item.threadId, messageId, cardId, op, today, selectedIds },
        {
          onSuccess: () => {
            if (op === 'apply') showToast('Uygulandı. Ekranlar güncellendi.', 'success');
            if (op === 'undo') showToast('Geri alındı.', 'success');
            if (op === 'dismiss') showToast('Öneri kaldırıldı.', 'info');
            if (op === 'add_on_top') showToast('Mevcut görevlere dokunmayan yeni önizleme hazır.', 'info');
          },
          onError: (error) => showToast(describeError(error).message, 'danger'),
          onSettled: () => {
            setPendingCardOp(null);
            void queryClient.invalidateQueries({ queryKey: outsideAiKeys.pending() });
            void queryClient.invalidateQueries({ queryKey: outsideAiKeys.log() });
          },
        },
      );
    },
    // Anything that needs the conversation itself opens it.
    ask: toThread,
    answerExamScope: toThread,
    openCanvas: toThread,
    openDocument: toThread,
    openQuiz: toThread,
    openMemory: () => navigate(paths.assistant),
    openCitation: toThread,
  };

  return (
    <li className={cn('rounded-xl border border-border bg-surface-muted/30 p-3', item.expired && 'opacity-80')}>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-fg-muted">
        <Badge tone={item.expired ? 'warning' : 'primary'}>{PENDING_KIND_LABEL[item.kind]}</Badge>
        <span>{item.client}</span>
        <span>· {ageText(item.createdAt)}</span>
        {item.expired ? (
          <span className="inline-flex items-center gap-1 text-warning">
            <Clock className="size-3" aria-hidden /> Süresi geçti
          </span>
        ) : null}
        <Link
          to={assistantThreadPath(item.threadId, item.messageId)}
          className="ml-auto inline-flex items-center gap-1 rounded px-1 text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          <MessagesSquare className="size-3.5" aria-hidden /> Sohbet
        </Link>
      </div>
      <ChatActionsContext.Provider value={actions}>
        <AssistantCardView messageId={item.messageId} card={item.card} hasReport={false} createdAt={item.createdAt} />
      </ChatActionsContext.Provider>
    </li>
  );
}

export function PendingPanel({
  items,
  loading,
  error,
  questions,
  today,
  pendingCardOp,
  setPendingCardOp,
  onDismissAll,
}: {
  items: PendingApproval[];
  loading: boolean;
  error: boolean;
  questions: StudentQuestion[];
  today: IsoDate;
  pendingCardOp: string | null;
  setPendingCardOp: (key: string | null) => void;
  onDismissAll: (items: PendingApproval[]) => void;
}) {
  const [filter, setFilter] = useState<PendingFilter>('all');
  const counts = useMemo(() => {
    const map = new Map<PendingFilter, number>();
    for (const item of items) map.set(item.kind, (map.get(item.kind) ?? 0) + 1);
    return map;
  }, [items]);
  const shown = filter === 'all' ? items : items.filter((item) => item.kind === filter);
  const expired = items.filter((item) => item.expired);

  return (
    <div className="space-y-3">
      {questions.length > 0 ? (
        <section aria-labelledby="outside-questions">
          <h2 id="outside-questions" className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
            <MessageSquareReply className="size-4 text-fg-muted" aria-hidden /> Sana sorulanlar
            <Badge tone={questions.some((q) => q.urgent) ? 'warning' : 'primary'}>{questions.length}</Badge>
          </h2>
          <ul className="space-y-3">
            {questions.map((question) => (
              <StudentQuestionRow key={question.id} question={question} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="outside-pending">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 id="outside-pending" className="flex items-center gap-2 text-sm font-semibold text-fg">
            <CheckCheck className="size-4 text-fg-muted" aria-hidden /> Bekleyen onaylar
            {items.length > 0 ? <Badge tone="primary">{items.length}</Badge> : null}
          </h2>
          {expired.length > 0 ? (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onDismissAll(expired)}>
              Süresi geçenleri kaldır ({expired.length})
            </Button>
          ) : null}
        </div>
        {items.length > 1 ? (
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Onay türü">
            <ToggleChip selected={filter === 'all'} onClick={() => setFilter('all')} count={items.length}>
              Hepsi
            </ToggleChip>
            {(Object.keys(PENDING_KIND_LABEL) as PendingApproval['kind'][])
              .filter((kind) => counts.has(kind))
              .map((kind) => (
                <ToggleChip key={kind} selected={filter === kind} onClick={() => setFilter(kind)} count={counts.get(kind)}>
                  {PENDING_KIND_LABEL[kind]}
                </ToggleChip>
              ))}
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
        ) : error ? (
          <p className="text-sm text-danger">Bekleyen onaylar okunamadı. Sayfayı yenilemeyi dene.</p>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={CheckCheck}
            title="Bekleyen onay yok"
            message="Dış yapay zekâ bir plan ya da değişiklik önerdiğinde burada kart olarak görünür; Uygula, Geri al ya da Vazgeç diyebilirsin."
          />
        ) : (
          <ul className="space-y-3">
            {shown.map((item) => (
              <PendingCard
                key={item.key}
                item={item}
                today={today}
                pendingCardOp={pendingCardOp}
                setPendingCardOp={setPendingCardOp}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
