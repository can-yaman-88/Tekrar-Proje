import { describe, expect, it } from 'vitest';
import { diagnosisPrompt, sortStruggles, type CheckinStruggle } from './struggles';

const struggle = (over: Partial<CheckinStruggle>): CheckinStruggle => ({
  topicId: 'a0000000-0000-4000-8000-000000000001',
  topicTitle: 'İntegral',
  taskId: null,
  label: 'İntegral',
  detail: null,
  inMistakeBook: false,
  resolved: false,
  ...over,
});

describe('check-in struggles', () => {
  it('asks for a diagnostic quiz in the student’s own words, on the chip K1', () => {
    const prompt = diagnosisPrompt(struggle({ detail: 'integral kısmında zorlandım' }));
    expect(prompt.startsWith('K1 konusunda zorlandım: "integral kısmında zorlandım".')).toBe(true);
    expect(prompt).toContain('teşhis sınavı');
  });

  it('names the label when it narrows the topic, and falls back on it without words', () => {
    const prompt = diagnosisPrompt(struggle({ label: 'Kısmi integral' }));
    expect(prompt.startsWith('K1 konusunda (Kısmi integral) zorlandım: "Kısmi integral".')).toBe(true);
  });

  it('lists what still needs the student first', () => {
    const sorted = sortStruggles([
      struggle({ label: 'çözüldü', resolved: true }),
      struggle({ label: 'defterde', inMistakeBook: true }),
      struggle({ label: 'belirsiz' }),
    ]);
    expect(sorted.map((row) => row.label)).toEqual(['belirsiz', 'defterde', 'çözüldü']);
  });
});
