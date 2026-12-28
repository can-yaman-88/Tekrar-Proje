import type { QuizArtifact } from '@contracts/assistant.contract';
import type { AppModuleId } from '@shared/config';
import { type Profile, profileKeys } from '@entities/profile';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { QuizReview } from './QuizReview';

const quiz = { kind: 'quiz', title: 'Mini sınav', parts: [], questions: [] } as unknown as QuizArtifact;
const result = {
  correct: 1,
  total: 2,
  byTopic: [],
  recorded: 'none',
  answers: [{ questionId: 'q1', correct: true }, { questionId: 'q2', correct: false }],
} as unknown as NonNullable<QuizArtifact['result']>;

function review(hiddenModules: readonly AppModuleId[]): string {
  const client = new QueryClient();
  client.setQueryData(profileKeys.me(), { hiddenModules, cardsFromMistakes: false } as unknown as Profile);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <QuizReview threadId="s1" messageId="m1" artifact={quiz} result={result} onRestart={null} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('biten sınavın düğmeleri', () => {
  it('kapalı bölüme yazan düğme çıkmaz', () => {
    expect(review([])).toContain('Yanlışları karta çevir (1)');
    expect(review([])).toContain('Yanlışları hata defterine yaz (1)');

    expect(review(['cards'])).not.toContain('Yanlışları karta çevir');
    expect(review(['cards'])).toContain('Yanlışları hata defterine yaz (1)');

    expect(review(['notebook'])).toContain('Yanlışları karta çevir (1)');
    expect(review(['notebook'])).not.toContain('hata defterine yaz');
  });
});
