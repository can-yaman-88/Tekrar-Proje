import type { QuizArtifact } from '@contracts/assistant.contract';
import { clearAssistantDrafts, readQuizProgress } from '@entities/assistant';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type QuizAttempt, useQuizAttempt } from './useQuizAttempt';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOPIC = '00000000-0000-4000-8000-000000000001';
const quiz = (result: QuizArtifact['result'] = null): QuizArtifact => ({
  kind: 'quiz',
  id: '00000000-0000-4000-8000-0000000000aa',
  mode: 'quiz',
  title: 'Gauss yasası',
  taskId: null,
  parts: [],
  sequence: [],
  questions: [
    { id: 'q1', topicId: TOPIC, letter: null, prompt: 'Akı?', choices: ['a', 'b'], answerIndex: 1, answer: 'b', explanation: '' },
    { id: 'q2', topicId: TOPIC, letter: null, prompt: 'Yüzey?', choices: [], answerIndex: null, answer: 'kapalı', explanation: '' },
  ],
  language: 'tr',
  savedAttachmentId: null,
  result,
});

/** Two places showing one quiz — the canvas and the peek — each with its own hook. */
function mount(artifact: QuizArtifact) {
  const seen: { canvas: QuizAttempt | null; peek: QuizAttempt | null } = { canvas: null, peek: null };
  function Canvas() {
    seen.canvas = useQuizAttempt(artifact);
    return null;
  }
  function Peek() {
    seen.peek = useQuizAttempt(artifact);
    return null;
  }
  const host = document.createElement('div');
  const root: Root = createRoot(host);
  act(() =>
    root.render(
      <>
        <Canvas />
        <Peek />
      </>,
    ),
  );
  return { seen, root };
}

describe('canlı sınav denemesi', () => {
  let unmount: (() => void) | null = null;
  beforeEach(() => clearAssistantDrafts());
  afterEach(() => {
    act(() => unmount?.());
    unmount = null;
  });

  it('tuvalde işaretlenen cevap büyük pencerede de görünür, tersi de', () => {
    const { seen, root } = mount(quiz());
    unmount = () => root.unmount();
    act(() => seen.canvas!.update({ choiceIndex: 1 }));
    expect(seen.peek!.drafts.q1?.choiceIndex).toBe(1);
    expect(seen.peek!.answered).toBe(1);

    act(() => seen.peek!.go(1));
    expect(seen.canvas!.index).toBe(1);
    act(() => seen.peek!.update({ revealed: true, selfCorrect: false }));
    expect(seen.canvas!.answered).toBe(2);
    expect(seen.canvas!.answers()).toEqual([
      { questionId: 'q1', choiceIndex: 1, selfCorrect: null },
      { questionId: 'q2', choiceIndex: null, selfCorrect: false },
    ]);
    // Kept in the browser: a reload finds it.
    expect(readQuizProgress(quiz().id)?.index).toBe(1);
  });

  it('soru sırasının dışına çıkmaz', () => {
    const { seen, root } = mount(quiz());
    unmount = () => root.unmount();
    act(() => seen.canvas!.go(9));
    expect(seen.peek!.index).toBe(1);
    act(() => seen.canvas!.go(-3));
    expect(seen.peek!.index).toBe(0);
  });

  it('puanlanmış sınavda deneme unutulur; pratik turu ayrı tutulur', () => {
    const result: NonNullable<QuizArtifact['result']> = {
      correct: 1,
      total: 2,
      byTopic: [],
      finishedAt: '2026-10-20T10:00:00.000Z',
      answers: [],
      recorded: 'none',
      dailyLogId: null,
    };
    const { seen, root } = mount(quiz(result));
    unmount = () => root.unmount();
    expect(seen.canvas!.finished).toBe(true);
    act(() => seen.canvas!.startPractice());
    expect(seen.peek!.finished).toBe(false);
    expect(seen.peek!.practice).toBe(true);
    act(() => seen.peek!.update({ choiceIndex: 0 }));
    expect(readQuizProgress(quiz().id)?.practice).toBe(true);
    act(() => seen.peek!.clear());
    expect(seen.canvas!.finished).toBe(true);
    expect(readQuizProgress(quiz().id)).toBeNull();
  });
});
