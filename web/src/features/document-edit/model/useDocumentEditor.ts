import type { ArtifactChanges } from '@contracts/assistant.contract';
import { type AssistantDocument, useMentionables, usePreviewArtifact, useUpdateArtifact } from '@entities/assistant';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { changesOf, type DocumentDraft, draftOf, hasChanges, pdfBlob, safeName } from './document';

export type DocumentMode = 'view' | 'edit';

/**
 * The document page's state: the draft (title, text, kind, language, topics,
 * task), saved together like a task's edit form; and "Önizle", the PDF as it
 * would be kept — with the unsaved edits, so they can be checked before saving.
 */
export function useDocumentEditor(doc: AssistantDocument) {
  const today = useToday();
  const mentionables = useMentionables(today);
  const update = useUpdateArtifact();
  const preview = usePreviewArtifact();

  const stored = useMemo(() => JSON.stringify(doc.artifact), [doc.artifact]);
  const [draft, setDraft] = useState<DocumentDraft>(() => draftOf(doc.artifact));
  const [base, setBase] = useState(stored);
  const [mode, setMode] = useState<DocumentMode>('view');
  const [titleError, setTitleError] = useState(false);
  const [pdf, setPdf] = useState<{ url: string; blob: Blob; title: string } | null>(null);

  const pending = changesOf(doc.artifact, draft);
  const dirty = hasChanges(pending);
  // Saved here or changed elsewhere (the canvas, another tab): the form starts from the stored
  // document again — unless the student is in the middle of an edit.
  if (stored !== base) {
    setBase(stored);
    if (!dirty) setDraft(draftOf(doc.artifact));
  }

  // The preview's address lives only while it is shown.
  useEffect(() => () => {
    if (pdf) URL.revokeObjectURL(pdf.url);
  }, [pdf]);

  const report = useCallback((error: unknown) => showToast(describeError(error).message, 'danger'), []);

  const topics = useMemo(() => {
    const courseName = new Map((mentionables.data?.courses ?? []).map((course) => [course.id, course.code ?? course.name]));
    return [...(mentionables.data?.topics ?? [])]
      .map((topic) => ({ ...topic, courseName: courseName.get(topic.courseId) ?? '' }))
      .sort((a, b) => a.courseName.localeCompare(b.courseName, 'tr') || (a.week ?? 99) - (b.week ?? 99) || a.position - b.position);
  }, [mentionables.data]);
  const topicById = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics]);
  const tasks = useMemo(
    () => (mentionables.data?.tasks ?? []).filter((task) => draft.topicIds.includes(task.topicId) || task.id === draft.taskId),
    [draft.taskId, draft.topicIds, mentionables.data],
  );

  const save = () => {
    const changes = changesOf(doc.artifact, draft);
    if (changes === 'empty-title') {
      setTitleError(true);
      setMode('edit');
      return;
    }
    if (Object.keys(changes).length === 0) return;
    update.mutate(
      { threadId: doc.threadId, messageId: doc.messageId, changes },
      {
        onSuccess: () => {
          showToast('Belge kaydedildi.', 'success');
          setTitleError(false);
        },
        onError: report,
      },
    );
  };

  return {
    doc,
    mentionables: mentionables.data,
    topics,
    topicTitle: (id: string) => topicById.get(id)?.title ?? null,
    topicLabel: (id: string) => {
      const topic = topicById.get(id);
      return topic ? `${topic.courseName ? `${topic.courseName} › ` : ''}${topic.title}` : 'Konu';
    },
    tasks,
    taskTitle: (id: string | null) => (id ? ((mentionables.data?.tasks ?? []).find((task) => task.id === id)?.title ?? null) : null),

    draft,
    set: <K extends keyof DocumentDraft>(key: K, value: DocumentDraft[K]) => {
      if (key === 'title') setTitleError(false);
      setDraft((current) => ({
        ...current,
        [key]: value,
        // A task goes with its topics: taking its topic away unlinks it.
        ...(key === 'topicIds' && current.taskId && !(value as string[]).length ? { taskId: null } : {}),
      }));
    },
    titleError,
    dirty,
    mode,
    setMode,
    discard: () => {
      setDraft(draftOf(doc.artifact));
      setTitleError(false);
    },
    save,
    saving: update.isPending,

    preview: {
      busy: preview.isPending,
      pdf,
      open: () => {
        const changes: ArtifactChanges | 'empty-title' = changesOf(doc.artifact, draft);
        if (changes === 'empty-title') {
          setTitleError(true);
          return;
        }
        preview.mutate(
          { messageId: doc.messageId, ...(Object.keys(changes).length > 0 ? { draft: changes } : {}) },
          {
            onSuccess: (response) => {
              const blob = pdfBlob(response.pdfBase64);
              setPdf({ url: URL.createObjectURL(blob), blob, title: safeName(response.title) });
            },
            onError: report,
          },
        );
      },
      close: () => setPdf(null),
    },
  };
}

export type DocumentEditor = ReturnType<typeof useDocumentEditor>;
