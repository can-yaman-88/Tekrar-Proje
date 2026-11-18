import { describe, expect, it } from 'vitest';
import { describeCapacityDay } from './capacity.view';

describe('describeCapacityDay', () => {
  const base = { weekday: 1, minutes: 150, observedMinutes: 90 as number | null, observations: 4, activeDays: 3 };

  it('explains a closed day', () => {
    expect(describeCapacityDay({ ...base, source: 'blocked' }, 6)).toContain('hiç iş konmaz');
  });

  it('mentions the observed minutes next to an override', () => {
    expect(describeCapacityDay({ ...base, source: 'override' }, 6)).toContain('1 sa 30 dk');
  });

  it('handles an override without observations', () => {
    expect(describeCapacityDay({ ...base, source: 'override', observedMinutes: null }, 6)).toContain(
      'senin girdiğin sayı',
    );
  });

  it('handles a learned day with no active days', () => {
    expect(describeCapacityDay({ ...base, source: 'learned', activeDays: 0 }, 6)).toContain('kapatmak ister misin');
  });

  it('says the default waits for history', () => {
    expect(describeCapacityDay({ ...base, source: 'default' }, 6)).toContain('Henüz geçmiş yok');
  });
});
