import type { FeynmanReviewArtifact, MaterialArtifact, ResearchReportArtifact } from '@contracts/assistant.contract';
import { rowLinkText } from '@domain/note-links';
import { answerAsNote } from '@entities/note';
import type { NoteDraft } from '@features/file-library';

type TopicName = (topicId: string) => string | null;

/** "Konular: [[topic:…|Carnot]] · [[topic:…|Entropi]]" — so the kept document joins the topics' backlinks and the graph. */
function topicLine(topicIds: readonly string[], nameOf: TopicName): string | null {
  const links = topicIds.flatMap((id) => {
    const name = nameOf(id);
    return name ? [rowLinkText('topic', id, name)] : [];
  });
  return links.length > 0 ? `${links.length === 1 ? 'Konu' : 'Konular'}: ${links.join(' · ')}` : null;
}

/** "Nota aktar" on the canvas's document: the study material or research report as a note of the library. */
export function documentNoteDraft(messageId: string, artifact: MaterialArtifact | ResearchReportArtifact, nameOf: TopicName): NoteDraft {
  const topics = topicLine(artifact.topicIds, nameOf);
  const body =
    artifact.kind === 'material'
      ? artifact.markdown.trim()
      : answerAsNote(
          artifact.markdown,
          artifact.sources.map((source) => ({ ref: source.ref, kind: 'web' as const, targetId: null, label: source.title, url: source.url })),
        );
  const firstTopic = artifact.topicIds[0] ?? null;
  return {
    title: artifact.kind === 'material' ? artifact.title : artifact.question.slice(0, 120),
    body: topics ? `${topics}\n\n${body}` : body,
    origin: 'assistant',
    sourceMessageId: messageId,
    place:
      artifact.kind === 'material' && artifact.taskId && firstTopic
        ? { courseId: null, topicId: firstTopic, taskId: artifact.taskId }
        : { courseId: null, topicId: firstTopic },
  };
}

/** "Nota aktar" on a Feynman review: what the explanation carried, what it missed and got wrong, as a Feynman sheet of the topic. */
export function feynmanNoteDraft(messageId: string, artifact: FeynmanReviewArtifact, topicTitle: string): NoteDraft {
  const parts: string[] = [
    `> [!summary] Feynman kontrolü — %${artifact.coverage} kapsandı`,
    `> Konu: ${rowLinkText('topic', artifact.topicId, topicTitle)}`,
  ];
  if (artifact.covered.length > 0) parts.push('', '## Anlattıklarım', '', ...artifact.covered.map((item) => `- ${item}`));
  if (artifact.missing.length > 0) {
    parts.push('', '## Eksikler', '', ...artifact.missing.map((item) => `- ${item.major ? '**Önemli:** ' : ''}${item.point} — ${item.why}`));
  }
  if (artifact.misconceptions.length > 0) {
    parts.push('', '## Yanlış anladıklarım', '', ...artifact.misconceptions.map((item) => `- ~~${item.claim}~~ → ${item.correction}`));
  }
  if (artifact.closedSinceLast && artifact.closedSinceLast.length > 0) {
    parts.push('', '## Öncekinden kapanan eksikler', '', ...artifact.closedSinceLast.map((item) => `- ${item}`));
  }
  if (artifact.stillMissing && artifact.stillMissing.length > 0) {
    parts.push('', '## Hâlâ eksik kalanlar', '', ...artifact.stillMissing.map((item) => `- ${item}`));
  }
  if (artifact.preQuestionCheck && artifact.preQuestionCheck.length > 0) {
    parts.push(
      '',
      '## Ön soru kontrolü',
      '',
      ...artifact.preQuestionCheck.map((item) => `- **${item.question}** (${item.verdict}): ${item.note}`),
    );
  }
  if (artifact.nextStep.trim()) parts.push('', '> [!tip] Sıradaki adım', `> ${artifact.nextStep.trim().replace(/\n+/g, '\n> ')}`);
  return {
    title: `${topicTitle} — Feynman kontrolü`,
    body: parts.join('\n'),
    origin: 'assistant',
    sourceMessageId: messageId,
    kind: 'feynman',
    place: artifact.taskId ? { courseId: null, topicId: artifact.topicId, taskId: artifact.taskId } : { courseId: null, topicId: artifact.topicId },
  };
}
