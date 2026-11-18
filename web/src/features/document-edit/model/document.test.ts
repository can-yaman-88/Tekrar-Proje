import type { MaterialArtifact, ResearchReportArtifact } from '@contracts/assistant.contract';
import { describe, expect, it } from 'vitest';
import { changesOf, documentMarkdown, draftOf, firstTopicOf, hasChanges, safeName } from './document';

const TOPIC_A = 'a0000000-0000-4000-8000-000000000001';
const TOPIC_B = 'a0000000-0000-4000-8000-000000000002';
const TASK = 'b0000000-0000-4000-8000-000000000001';

const material: MaterialArtifact = {
  kind: 'material',
  id: 'd0000000-0000-4000-8000-000000000001',
  materialKind: 'summary',
  title: 'Gauss yasası özeti',
  topicIds: [TOPIC_A],
  taskId: null,
  markdown: '# Gauss',
  savedAttachmentId: null,
  language: 'en',
};

const report: ResearchReportArtifact = {
  kind: 'research_report',
  id: 'd0000000-0000-4000-8000-000000000002',
  question: 'Nerede kullanılır?',
  markdown: 'Simetride [W1].',
  sources: [{ ref: 'W1', title: 'Kaynak', url: 'https://example.com/a', site: 'example.com', snippet: '' }],
  topicIds: [],
  language: 'tr',
};

describe('document page draft', () => {
  it('an untouched draft has nothing to save', () => {
    expect(changesOf(material, draftOf(material))).toEqual({});
    expect(hasChanges(changesOf(report, draftOf(report)))).toBe(false);
  });

  it('sends only what changed, the title tidied', () => {
    const draft = { ...draftOf(material), title: '  Yeni   ad ', topicIds: [TOPIC_A, TOPIC_B], taskId: TASK, materialKind: 'worksheet' as const };
    expect(changesOf(material, draft)).toEqual({ title: 'Yeni ad', topicIds: [TOPIC_A, TOPIC_B], taskId: TASK, materialKind: 'worksheet' });
  });

  it('an empty title is an error, not a change', () => {
    const changes = changesOf(material, { ...draftOf(material), title: '   ' });
    expect(changes).toBe('empty-title');
    expect(hasChanges(changes)).toBe(true);
  });

  it('a report edits its question as its title and has no kind or task', () => {
    const draft = { ...draftOf(report), title: 'Yeni soru', materialKind: 'summary' as const, taskId: TASK };
    expect(draftOf(report).title).toBe('Nerede kullanılır?');
    expect(changesOf(report, draft)).toEqual({ title: 'Yeni soru' });
  });

  it('a report downloads with its sources; names are file-safe', () => {
    expect(documentMarkdown(report).markdown).toContain('- [W1] [Kaynak](https://example.com/a) — example.com');
    expect(safeName('a/b: c?')).toBe('a b c');
    expect(safeName('   ')).toBe('belge');
    expect(firstTopicOf(material)).toBe(TOPIC_A);
    expect(firstTopicOf(report)).toBe('');
  });
});
