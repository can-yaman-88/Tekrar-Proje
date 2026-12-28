// A topic with a history, for the coach's tests.
import type { CoachContext } from './coach.ts';

export const MISTAKE_A = '0f8a1c7e-0000-4000-8000-000000000001';
export const MISTAKE_B = '0f8a1c7e-0000-4000-8000-000000000002';
export const TASK = '0f8a1c7e-0000-4000-8000-0000000000aa';
export const TOPIC = '0f8a1c7e-0000-4000-8000-0000000000bb';

export const context = (over: Partial<CoachContext> = {}): CoachContext => ({
  task: {
    id: TASK,
    title: 'Carnot · 10 soru',
    type: 'quiz',
    source: 'ai_weekly_plan',
    instructions: null,
    estimate: 30,
    measured: 0,
    groupTitle: null,
  },
  topic: { id: TOPIC, title: 'Carnot çevrimi', course: 'TERM201 Termodinamik' },
  studyStyle: 'feynman',
  mistakes: [
    { id: MISTAKE_A, body: 'Verimde sıcaklıkları Kelvin yerine Celsius aldım', concept: 'Carnot verimi', correction: 'η = 1 − T2/T1, T Kelvin' },
    { id: MISTAKE_B, body: 'İzotermal adımda işin işaretini ters yazdım', concept: null, correction: null },
  ],
  reviews: [{ on: '2026-10-18', quality: 2, confidence: 2, correct: 4, attempted: 10 }],
  notes: [],
  overruns: 1,
  ...over,
});
