import type { FeynmanReviewArtifact, MaterialArtifact } from '@contracts/assistant.contract';
import { describe, expect, it } from 'vitest';
import { documentNoteDraft, feynmanNoteDraft } from './toNote';

const TOPIC = 'd1c00000-0000-4000-8000-000000000001';
const TASK = 'e1c00000-0000-4000-8000-000000000002';

describe('canvas → note', () => {
  it('a study material keeps its text, with its topics linked on top', () => {
    const artifact: MaterialArtifact = {
      kind: 'material',
      id: 'a1c00000-0000-4000-8000-000000000001',
      materialKind: 'summary',
      title: 'Carnot özeti',
      topicIds: [TOPIC],
      taskId: TASK,
      markdown: '# Carnot\n\nVerim $\\eta$.',
      savedAttachmentId: null,
      language: 'tr',
    };
    const draft = documentNoteDraft('m1', artifact, () => 'Carnot çevrimi');
    expect(draft.body).toBe(`Konu: [[topic:${TOPIC}|Carnot çevrimi]]\n\n# Carnot\n\nVerim $\\eta$.`);
    expect(draft.place).toEqual({ courseId: null, topicId: TOPIC, taskId: TASK });
    expect(draft.origin).toBe('assistant');
    expect(draft.sourceMessageId).toBe('m1');
  });

  it('a Feynman review becomes the topic’s Feynman sheet', () => {
    const artifact: FeynmanReviewArtifact = {
      kind: 'feynman_review',
      id: 'a1c00000-0000-4000-8000-000000000002',
      topicId: TOPIC,
      taskId: null,
      coverage: 70,
      covered: ['Verim formülü'],
      missing: [{ point: 'Tersinirlik', why: 'Carnot tersinir bir çevrimdir.', major: true }],
      misconceptions: [{ claim: 'Verim %100 olabilir', correction: 'T_C > 0 iken olamaz.' }],
      suggestedMistakes: [],
      nextStep: 'Tersinir süreçleri tekrar et.',
    };
    const draft = feynmanNoteDraft('m2', artifact, 'Carnot çevrimi');
    expect(draft.kind).toBe('feynman');
    expect(draft.body).toContain(`> Konu: [[topic:${TOPIC}|Carnot çevrimi]]`);
    expect(draft.body).toContain('- **Önemli:** Tersinirlik — Carnot tersinir bir çevrimdir.');
    expect(draft.body).toContain('- ~~Verim %100 olabilir~~ → T_C > 0 iken olamaz.');
    expect(draft.body).toContain('> [!tip] Sıradaki adım');
  });
});
