import { type Card, type CardFilter, useCardTopicOptions, useExamBoosts } from '@entities/card';
import { CardEditorDialog } from '@features/card-editor';
import { ReviewSession } from '@features/card-review';
import { cardAskPath, cardsPath, paths } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { buttonStyles, Page } from '@shared/ui';
import { ArrowLeft, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

/** A study session: every due card, or only a topic's, a course's or an exam's (?topic=, ?course=, ?exam=). */
export function CardReviewPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const today = useToday();
  const topicId = params.get('topic');
  const courseId = params.get('course');
  const examId = params.get('exam');
  const fromToday = params.get('from') === 'today';
  const filter = useMemo<CardFilter>(() => ({ topicId, courseId, examId }), [topicId, courseId, examId]);
  const topics = useCardTopicOptions();
  const boosts = useExamBoosts(today, examId);
  const [editing, setEditing] = useState<Card | null>(null);
  const [adding, setAdding] = useState(false);

  const scopeLabel = examId
    ? (boosts.data?.find((boost) => boost.examId === examId)?.title ?? 'Sınav')
    : topicId
      ? (topics.data?.find((topic) => topic.id === topicId)?.title ?? 'Konu')
      : courseId
        ? (topics.data?.find((topic) => topic.courseId === courseId)?.courseLabel ?? 'Ders')
        : null;

  return (
    <Page
      title={scopeLabel ? `Kartlar · ${scopeLabel}` : 'Kartlar · çalış'}
      width="default"
      actions={
        <Link to={fromToday ? paths.home : paths.cards} className={buttonStyles({ variant: 'ghost' })}>
          <ArrowLeft className="size-4" aria-hidden />
          {fromToday ? 'Bugün’e dön' : 'Kartlara dön'}
        </Link>
      }
    >
      <ReviewSession
        filter={filter}
        scopeLabel={scopeLabel}
        onEdit={setEditing}
        onAskAssistant={(card) => navigate(cardAskPath(card.id))}
        footer={
          <>
            {fromToday ? (
              <Link to={paths.home} className={buttonStyles({ variant: 'primary' })}>
                Bugün’e dön
              </Link>
            ) : null}
            <Link to={topicId ? cardsPath({ topic: topicId }) : paths.cards} className={buttonStyles({ variant: 'secondary' })}>
              Kartlara dön
            </Link>
            <button type="button" className={buttonStyles({ variant: 'ghost' })} onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              Kart ekle
            </button>
          </>
        }
      />
      <CardEditorDialog open={editing !== null || adding} card={editing} defaultTopicId={topicId} onClose={() => { setEditing(null); setAdding(false); }} />
    </Page>
  );
}
