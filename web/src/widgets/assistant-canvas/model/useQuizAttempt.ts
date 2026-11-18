import type { QuizAnswer, QuizArtifact, QuizQuestion } from '@contracts/assistant.contract';
import { type QuizDraftAnswer, type QuizProgress, readQuizProgress, saveQuizProgress, useQuizProgress } from '@entities/assistant';
import { useCallback, useEffect, useMemo } from 'react';

/** A choice's letter: A) B) C)… */
export const LETTER = ['A', 'B', 'C', 'D', 'E', 'F'];

export const EMPTY_ANSWER: QuizDraftAnswer = { choiceIndex: null, selfCorrect: null, revealed: false, openAnswer: '' };
const START: QuizProgress = { index: 0, answers: {}, practice: false };

/** A choice picked, or — for an open question — the student's own verdict given. */
export const isAnswered = (question: QuizQuestion, value: QuizDraftAnswer | undefined): boolean =>
  value !== undefined && (question.choices.length > 0 ? value.choiceIndex !== null : value.selfCorrect !== null);

/**
 * One attempt at a canvas quiz. The answers live in the browser's draft store
 * (entities/assistant drafts), not in the component: the canvas, the center
 * peek and the quiz's page all read and write the same attempt, and leaving
 * the page does not lose it. Once the quiz is scored, the attempt is
 * forgotten; "Yeniden çöz" starts a practice round that is never sent.
 */
export function useQuizAttempt(artifact: QuizArtifact) {
  const stored = useQuizProgress(artifact.id);
  const progress = stored ?? START;
  const total = artifact.questions.length;
  const index = Math.min(Math.max(0, progress.index), Math.max(0, total - 1));
  const question = artifact.questions[index] ?? null;
  const finished = artifact.result !== null && !progress.practice;

  // Scored here or elsewhere: nothing of the attempt is left to keep.
  useEffect(() => {
    if (artifact.result !== null && stored && !stored.practice) saveQuizProgress(artifact.id, null);
  }, [artifact.id, artifact.result, stored]);

  /** Read fresh from the store, so two quick changes never undo each other. */
  const change = useCallback(
    (next: (current: QuizProgress) => QuizProgress | null) => saveQuizProgress(artifact.id, next(readQuizProgress(artifact.id) ?? START)),
    [artifact.id],
  );

  const go = useCallback(
    (to: number) => change((current) => ({ ...current, index: Math.min(Math.max(0, to), Math.max(0, total - 1)) })),
    [change, total],
  );

  const update = useCallback(
    (patch: Partial<QuizDraftAnswer>) => {
      if (!question) return;
      change((current) => ({
        ...current,
        answers: { ...current.answers, [question.id]: { ...(current.answers[question.id] ?? EMPTY_ANSWER), ...patch } },
      }));
    },
    [change, question],
  );

  const answered = useMemo(
    () => artifact.questions.filter((item) => isAnswered(item, progress.answers[item.id])).length,
    [artifact.questions, progress.answers],
  );

  /** What is sent when the quiz is finished: every question, a blank one as no answer. */
  const answers = useCallback(
    (): QuizAnswer[] =>
      artifact.questions.map((item) => {
        const value = progress.answers[item.id] ?? EMPTY_ANSWER;
        return { questionId: item.id, choiceIndex: value.choiceIndex, selfCorrect: item.choices.length > 0 ? null : value.selfCorrect };
      }),
    [artifact.questions, progress.answers],
  );

  return {
    index,
    total,
    question,
    draft: (question && progress.answers[question.id]) || EMPTY_ANSWER,
    drafts: progress.answers,
    practice: progress.practice,
    finished,
    answered,
    go,
    update,
    answers,
    /** "Yeniden çöz": the scored quiz again, from the start, never sent. */
    startPractice: () => saveQuizProgress(artifact.id, { index: 0, answers: {}, practice: true }),
    /** The attempt forgotten: sent, or the practice round over. */
    clear: () => saveQuizProgress(artifact.id, null),
  };
}

export type QuizAttempt = ReturnType<typeof useQuizAttempt>;
