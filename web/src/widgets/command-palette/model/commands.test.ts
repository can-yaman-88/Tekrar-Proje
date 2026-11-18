import { describe, expect, it } from 'vitest';
import { matchCommands } from './commands';

describe('matchCommands', () => {
  it('finds commands by name and other words, Turkish letters aside', () => {
    expect(matchCommands('gunluk').map((command) => command.id)).toEqual(expect.arrayContaining(['daily-note', 'checkin']));
    expect(matchCommands('grafik')[0]?.id).toBe('graph');
    expect(matchCommands('yok böyle bir şey')).toEqual([]);
    expect(matchCommands('').length).toBeGreaterThan(10);
  });
});
