import type { StudyStep } from '@contracts/enums.contract';
import { type Profile, profileKeys } from '@entities/profile';
import { type TopicDetail, topicKeys } from '@entities/topic';
import type { AppModuleId } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { TopicReviewPage } from './TopicReviewPage';

const topic = (completedSteps: readonly StudyStep[]): TopicDetail => ({
  id: 't1',
  courseId: 'c1',
  courseLabel: 'ME201',
  courseName: 'Termodinamik',
  title: 'Entropi',
  weekNumber: 3,
  position: 1,
  easeFactor: 2.5,
  repetitions: 0,
  intervalDays: 0,
  nextReviewOn: null,
  lastReviewedAt: null,
  hasAdvancedMaterial: false,
  inStudyCycle: true,
  chapter: null,
  notCovered: false,
  loopStyle: null,
  openTasks: 0,
  failedTasks: 0,
  solvedProblems: 0,
  completedSteps,
});

function draw(hiddenModules: readonly AppModuleId[], completedSteps: readonly StudyStep[] = []): string {
  const client = new QueryClient();
  client.setQueryData(profileKeys.me(), { hiddenModules, studyStyle: 'feynman' } as unknown as Profile);
  client.setQueryData(topicKeys.detail('t1'), topic(completedSteps));
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/konu/t1']}>
        <Routes>
          <Route path="/konu/:topicId" element={<TopicReviewPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('konu sayfası', () => {
  it('biten konuda “Bugün tekrar ettim” çıkar: adım görev listesinden değil konudan okunur', () => {
    expect(draw([], ['concept_note', 'quiz', 'feynman'])).toContain('Bugün tekrar ettim');
    expect(draw([], ['concept_note'])).not.toContain('Bugün tekrar ettim');
  });

  it('kapalı bölümün kartı çıkmaz', () => {
    const all = draw([]);
    expect(all).toContain('Tekrar geçmişi');
    expect(all).toContain('Konunun notları');

    const closed = draw(['spaced_review', 'notes']);
    expect(closed).not.toContain('Tekrar geçmişi');
    expect(closed).not.toContain('Konunun notları');
    expect(closed).toContain('Çalışma durumu');
  });
});
