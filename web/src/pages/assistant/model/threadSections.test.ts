import type { AssistantThread } from '@entities/assistant';
import { describe, expect, it } from 'vitest';
import { threadSections } from './threadSections';

const TODAY = '2026-10-16';
const thread = (id: string, fields: Partial<AssistantThread> = {}): AssistantThread => ({
  id,
  title: `Sohbet ${id}`,
  activeLeafId: null,
  capabilities: { write: false, web: false, files: false, mcp: false },
  llmModel: null,
  llmEffort: null,
  folder: null,
  taskId: null,
  outsideClient: null,
  archivedAt: null,
  lastMessageAt: `${TODAY}T10:00:00`,
  createdAt: `${TODAY}T09:00:00`,
  ...fields,
});

describe('threadSections', () => {
  it('groups the student made come first, by name; the rest by when they last moved; the archive last', () => {
    const sections = threadSections(
      [
        thread('1'),
        thread('2', { folder: 'Termo' }),
        thread('3', { folder: 'Araştırma' }),
        thread('4', { lastMessageAt: '2026-10-15T08:00:00' }),
        thread('5', { folder: 'Termo', archivedAt: '2026-10-16T11:00:00' }),
        thread('6', { folder: 'Termo' }),
      ],
      TODAY,
    );
    expect(sections.map((section) => [section.key, section.threads.map((row) => row.id)])).toEqual([
      ['folder:Araştırma', ['3']],
      ['folder:Termo', ['2', '6']],
      ['date:Bugün', ['1']],
      ['date:Dün', ['4']],
      ['archive', ['5']],
    ]);
    expect(sections[0]?.folder).toBe('Araştırma');
    expect(sections[2]?.folder).toBeNull();
  });

  it('without groups the list reads as before: by day', () => {
    expect(threadSections([thread('1'), thread('2', { lastMessageAt: '2026-09-01T10:00:00' })], TODAY).map((section) => section.label)).toEqual(['Bugün', 'Daha eski']);
  });
});
