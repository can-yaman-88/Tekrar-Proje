import { type StudentQuestion, seenLabel } from '../domain/outside-ai';
import { useAnswerStudentQuestion, useStudentQuestions } from '../model/outside-ai.queries';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Card, CardBody, CardHeader } from '@shared/ui';
import { Check, MessageSquareReply } from 'lucide-react';
import { useState } from 'react';

/** One open question of an outside AI, answered in place (option and/or a short text). */
export function StudentQuestionRow({ question }: { question: StudentQuestion }) {
  const answer = useAnswerStudentQuestion();
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [text, setText] = useState('');

  const trimmed = text.trim();
  const canSubmit = !answer.isPending && (selectedOption !== null || trimmed.length > 0);

  const submit = () => {
    if (!canSubmit) return;
    answer.mutate(
      {
        questionId: question.id,
        answeredOption: selectedOption,
        answerText: trimmed || null,
      },
      {
        onSuccess: () => {
          setSelectedOption(null);
          setText('');
          showToast('Cevabın kaydedildi; bir sonraki Claude oturumunda görünecek.', 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <li
      className={cn(
        'rounded-xl border p-3.5 transition-colors',
        question.urgent ? 'border-warning/50 bg-warning-muted/25' : 'border-border bg-surface-muted/35',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {question.urgent ? <Badge tone="warning">Acil</Badge> : null}
        <span className="text-xs text-fg-subtle">{seenLabel(question.createdAt)}</span>
        {question.rows.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {question.rows.map((code) => (
              <span key={code} className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-fg-muted ring-1 ring-border">
                {code}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <p className="mt-2 text-sm leading-relaxed font-medium text-fg whitespace-pre-wrap">{question.text}</p>

      {question.options.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Seçenekler">
          {question.options.map((option) => {
            const active = selectedOption === option;
            return (
              <button
                key={option}
                type="button"
                disabled={answer.isPending}
                onClick={() => setSelectedOption((current) => (current === option ? null : option))}
                aria-pressed={active}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                  active
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-border bg-surface text-fg hover:border-primary/50 hover:bg-primary-muted/40',
                )}
              >
                {option}
              </button>
            );
          })}
        </div>
      ) : null}

      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          type="text"
          value={text}
          maxLength={4000}
          disabled={answer.isPending}
          onChange={(event) => setText(event.target.value)}
          placeholder={question.options.length > 0 ? 'İstersen kısa bir not ekle…' : 'Cevabını yaz…'}
          aria-label="Soruya cevabın"
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none placeholder:text-fg-subtle focus:border-primary disabled:opacity-60"
        />
        <Button type="submit" size="sm" icon={Check} loading={answer.isPending} disabled={!canSubmit}>
          Cevapla
        </Button>
      </form>
    </li>
  );
}

/**
 * Pending async questions left by Claude (ask_student). Shown on Bugün until
 * answered; hidden completely when there are no open questions.
 */
export function ClaudeQuestionsCard() {
  const questions = useStudentQuestions();
  const open = (questions.data ?? []).filter((row) => row.answeredAt === null);

  if (open.length === 0) return null;

  const hasUrgent = open.some((row) => row.urgent);

  return (
    <Card aria-label="Claude soruyor">
      <CardHeader
        icon={MessageSquareReply}
        title="Claude soruyor"
        description="Cevabın bir sonraki Claude oturumunda doğrudan görünür."
        actions={<Badge tone={hasUrgent ? 'warning' : 'primary'}>{open.length} açık</Badge>}
      />
      <CardBody>
        <ul className="space-y-3">
          {open.map((question) => (
            <StudentQuestionRow key={question.id} question={question} />
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
