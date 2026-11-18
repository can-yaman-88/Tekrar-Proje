import {
  type ArtifactChanges,
  type CanvasArtifact,
  type DocumentArtifact,
  type MaterialLanguage,
  type StudyMaterialKind,
} from '@contracts/assistant.contract';

/** What the document page edits, in one place. A research report has no kind and no task. */
export interface DocumentDraft {
  title: string;
  markdown: string;
  materialKind: StudyMaterialKind | null;
  language: MaterialLanguage;
  topicIds: string[];
  taskId: string | null;
}

export function draftOf(artifact: DocumentArtifact): DocumentDraft {
  return artifact.kind === 'material'
    ? {
        title: artifact.title,
        markdown: artifact.markdown,
        materialKind: artifact.materialKind,
        language: artifact.language,
        topicIds: [...artifact.topicIds],
        taskId: artifact.taskId,
      }
    : {
        title: artifact.question,
        markdown: artifact.markdown,
        materialKind: null,
        language: artifact.language,
        topicIds: [...artifact.topicIds],
        taskId: null,
      };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/** Only what differs from the stored document; an empty title is an error, not a change. */
export function changesOf(artifact: DocumentArtifact, draft: DocumentDraft): ArtifactChanges | 'empty-title' {
  const stored = draftOf(artifact);
  const title = draft.title.replace(/\s+/g, ' ').trim();
  if (!title) return 'empty-title';
  const changes: ArtifactChanges = {};
  if (title !== stored.title) changes.title = title.slice(0, 200);
  if (draft.markdown !== stored.markdown) changes.markdown = draft.markdown;
  if (artifact.kind === 'material' && draft.materialKind && draft.materialKind !== stored.materialKind) changes.materialKind = draft.materialKind;
  if (draft.language !== stored.language) changes.language = draft.language;
  if (!sameList(draft.topicIds, stored.topicIds)) changes.topicIds = draft.topicIds.slice(0, 10);
  if (artifact.kind === 'material' && draft.taskId !== stored.taskId) changes.taskId = draft.taskId;
  return changes;
}

export const hasChanges = (changes: ArtifactChanges | 'empty-title'): boolean =>
  changes === 'empty-title' || Object.keys(changes).length > 0;

/** The document as Markdown, the way "Markdown indir" hands it out: a report brings its sources. */
export function documentMarkdown(artifact: DocumentArtifact): { title: string; markdown: string } {
  if (artifact.kind === 'material') return { title: artifact.title, markdown: artifact.markdown };
  return {
    title: artifact.question,
    markdown: `${artifact.markdown}\n\n## Kaynaklar\n${artifact.sources.map((source) => `- [${source.ref}] [${source.title}](${source.url}) — ${source.site}`).join('\n')}\n`,
  };
}

/** "Gauss yasası özeti" → a name a file system takes. */
export const safeName = (title: string): string =>
  title
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'belge';

/** Hands a blob to the browser as a download. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export const downloadMarkdown = (artifact: DocumentArtifact): void => {
  const doc = documentMarkdown(artifact);
  downloadBlob(`${safeName(doc.title)}.md`, new Blob([doc.markdown], { type: 'text/markdown;charset=utf-8' }));
};

/** The PDF the server sent, base64, as a Blob the browser can show. */
export function pdfBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: 'application/pdf' });
}

/** The topic a document is first about, the one "Eklere kaydet" offers first. */
export function firstTopicOf(artifact: CanvasArtifact): string {
  switch (artifact.kind) {
    case 'material':
    case 'research_report':
      return artifact.topicIds[0] ?? '';
    case 'feynman_review':
      return artifact.topicId;
    case 'quiz':
      return artifact.questions[0]?.topicId ?? '';
  }
}
