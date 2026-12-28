import { type Profile, profileKeys } from '@entities/profile';
import { type RadarTopic, topicKeys } from '@entities/topic';
import type { AppModuleId } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { useReviewRadarPage } from './useReviewRadarPage';

const topic = (id: string, nextReviewOn: string | null): RadarTopic => ({
  id,
  courseId: 'c1',
  courseLabel: 'ME201',
  title: id,
  weekNumber: 1,
  position: 1,
  easeFactor: 2.5,
  repetitions: 0,
  intervalDays: 0,
  nextReviewOn,
  lastReviewedAt: null,
  hasAdvancedMaterial: false,
  inStudyCycle: true,
  chapter: null,
  notCovered: false,
  loopStyle: null,
  openTasks: 0,
  failedTasks: 0,
  solvedProblems: 0,
});

function Probe() {
  const vm = useReviewRadarPage();
  return <output>{vm.sections.map((section) => `${section.key}:${section.data.map((row) => row.id).join(',')}`).join(' ')}</output>;
}

function sections(hiddenModules: readonly AppModuleId[]): string {
  const client = new QueryClient();
  client.setQueryData(profileKeys.me(), { hiddenModules } as unknown as Profile);
  client.setQueryData(topicKeys.radar(), [topic('biten', '2100-01-01'), topic('yeni', null)]);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
}

describe('Zayıf konular', () => {
  it('düzeniyle biten konu, tekrarlar kapalıyken “hiç çalışılmamış” görünmez', () => {
    expect(sections(['spaced_review'])).toBe('<output>weak: untouched:yeni</output>');
    expect(sections([])).toContain('untouched:yeni</output>');
  });
});
