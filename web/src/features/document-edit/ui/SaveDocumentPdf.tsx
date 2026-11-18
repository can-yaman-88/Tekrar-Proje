import type { CanvasArtifact } from '@contracts/assistant.contract';
import { type Mentionables, useSaveArtifact } from '@entities/assistant';
import { filePath } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button } from '@shared/ui';
import { CheckCircle2, FileDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { firstTopicOf } from '../model/document';

const SELECT = 'mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm text-fg disabled:opacity-60';

/**
 * "Konu/Görev eklerine kaydet": the document as a PDF next to a topic (and a
 * task of it), where the task and topic screens — and the phone — find it.
 * Kept from the stored document: unsaved edits on its page wait (`blockedBy`).
 */
export function SaveDocumentPdf({
  threadId,
  messageId,
  artifact,
  mentionables,
  blockedBy = null,
  compact = false,
}: {
  threadId: string;
  messageId: string;
  artifact: CanvasArtifact;
  mentionables: Mentionables | undefined;
  /** Why it cannot be saved right now ("Önce değişiklikleri kaydet"). */
  blockedBy?: string | null;
  /** One column, for a side panel. */
  compact?: boolean;
}) {
  const save = useSaveArtifact();
  const initialTopic = firstTopicOf(artifact);
  const initialTask = artifact.kind === 'material' || artifact.kind === 'quiz' || artifact.kind === 'feynman_review' ? (artifact.taskId ?? '') : '';
  const [topicId, setTopicId] = useState(initialTopic);
  const [taskId, setTaskId] = useState(initialTask);
  const savedId = artifact.kind === 'material' || artifact.kind === 'quiz' ? artifact.savedAttachmentId : null;
  const [justSaved, setJustSaved] = useState<{ id: string; title: string } | null>(null);

  const topics = useMemo(() => {
    const courseName = new Map((mentionables?.courses ?? []).map((course) => [course.id, course.name]));
    const preferred = new Set(artifact.kind === 'material' || artifact.kind === 'research_report' ? artifact.topicIds : [initialTopic]);
    return [...(mentionables?.topics ?? [])]
      .map((topic) => ({ ...topic, courseName: courseName.get(topic.courseId) ?? '' }))
      .sort(
        (a, b) =>
          Number(preferred.has(b.id)) - Number(preferred.has(a.id)) ||
          a.courseName.localeCompare(b.courseName, 'tr') ||
          (a.week ?? 99) - (b.week ?? 99) ||
          a.position - b.position,
      );
  }, [artifact, initialTopic, mentionables]);
  const tasks = (mentionables?.tasks ?? []).filter((task) => task.topicId === topicId);
  const keptId = justSaved?.id ?? savedId;

  return (
    <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
      <div className={compact ? 'space-y-2' : 'flex flex-wrap items-end gap-2'}>
        <label className="block min-w-40 flex-1 text-xs font-medium text-fg-muted">
          Konu
          <select
            value={topicId}
            onChange={(event) => {
              setTopicId(event.target.value);
              setTaskId('');
            }}
            className={SELECT}
          >
            <option value="">Konu seç…</option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.courseName} › {topic.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-40 flex-1 text-xs font-medium text-fg-muted">
          Görev (isteğe bağlı)
          <select value={taskId} onChange={(event) => setTaskId(event.target.value)} className={SELECT} disabled={!topicId}>
            <option value="">Yalnızca konuya</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title} · {task.dueDate}
              </option>
            ))}
          </select>
        </label>
        <Button
          icon={FileDown}
          variant={compact ? 'secondary' : 'primary'}
          fullWidth={compact}
          loading={save.isPending}
          disabled={!topicId || blockedBy !== null}
          title={blockedBy ?? undefined}
          onClick={() =>
            save.mutate(
              { threadId, messageId, topicId, taskId: taskId || null },
              {
                onSuccess: (response) => {
                  setJustSaved({ id: response.attachmentId, title: response.title });
                  showToast(`"${response.title}" PDF olarak eklere kaydedildi.`, 'success');
                },
                onError: (error) => showToast(describeError(error).message, 'danger'),
              },
            )
          }
        >
          Eklere kaydet (PDF)
        </Button>
      </div>
      {blockedBy ? <p className="mt-2 text-xs text-warning">{blockedBy}</p> : null}
      {keptId ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-success">
          <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            {justSaved ? `"${justSaved.title}" kaydedildi.` : 'Bu belge daha önce eklere kaydedildi.'} Görev ve konu ekranlarında, telefonda da görünür.{' '}
            <Link to={filePath(keptId)} className="font-medium underline-offset-2 hover:underline">
              Dosyayı aç
            </Link>
          </span>
        </p>
      ) : null}
    </div>
  );
}
