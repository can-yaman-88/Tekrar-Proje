import { type MaterialArtifact, type ResearchReportArtifact, STUDY_MATERIAL_LABELS } from '@contracts/assistant.contract';
import type { Mentionables } from '@entities/assistant';
import { useModuleOpen } from '@entities/profile';
import { CitationBadge, useChatActions } from '@features/assistant-cards';
import { AttachmentSection } from '@features/attachments';
import { type NoteDraft, NotesSection, SaveNoteDialog, useNoteActions } from '@features/file-library';
import { documentMarkdown, downloadMarkdown, SaveDocumentPdf } from '@features/document-edit';
import { cn } from '@shared/lib/cn';
import { Badge, Button } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { Download, FileText, Maximize2, Microscope, NotebookPen } from 'lucide-react';
import { useState } from 'react';
import { documentNoteDraft } from '../model/toNote';

/** "Üretilen dosya & ek önizleyici": the document the assistant wrote, and what the topic already keeps. */
export function FilesTab({
  messageId,
  artifact,
  mentionables,
}: {
  messageId: string | null;
  artifact: MaterialArtifact | ResearchReportArtifact | null;
  mentionables: Mentionables | undefined;
}) {
  const actions = useChatActions();
  const noteActions = useNoteActions();
  const notesOpen = useModuleOpen('notes');
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [topicForAttachments, setTopicForAttachments] = useState<string | null>(null);
  const topicName = (topicId: string) => mentionables?.topics.find((topic) => topic.id === topicId)?.title ?? null;
  const shownTopic = topicForAttachments ?? artifact?.topicIds[0] ?? null;
  const sources = artifact?.kind === 'research_report' ? new Map(artifact.sources.map((source) => [source.ref, source])) : null;

  return (
    <div className="space-y-3">
      {artifact && messageId ? (
        <>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <Badge tone="primary" className="mb-2">
                {artifact.kind === 'material' ? (
                  <>
                    <FileText className="size-3" aria-hidden /> {STUDY_MATERIAL_LABELS[artifact.materialKind]}
                  </>
                ) : (
                  <>
                    <Microscope className="size-3" aria-hidden /> Araştırma raporu
                  </>
                )}
              </Badge>
              <h2 className="text-lg font-semibold tracking-tight text-fg">
                <button type="button" onClick={() => actions.openDocument(messageId)} className="text-left hover:text-primary hover:underline" title="Tam sayfa görüntüle">
                  {documentMarkdown(artifact).title}
                </button>
              </h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={Maximize2} onClick={() => actions.openDocument(messageId)}>
                Tam sayfa
              </Button>
              {notesOpen ? (
                <Button size="sm" variant="secondary" icon={NotebookPen} onClick={() => setNoteDraft(documentNoteDraft(messageId, artifact, topicName))}>
                  Nota aktar
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" icon={Download} onClick={() => downloadMarkdown(artifact)}>
                Markdown indir
              </Button>
            </div>
          </header>
          <SaveDocumentPdf threadId={actions.threadId} messageId={messageId} artifact={artifact} mentionables={mentionables} />
          <article className="rounded-xl border border-border bg-surface px-4 py-4 shadow-soft">
            <Markdown
              renderCitation={(ref) => {
                const source = sources?.get(ref);
                return source ? (
                  <CitationBadge
                    refName={ref}
                    citation={{ ref, kind: 'web', label: source.title, targetId: null, topicId: null, url: source.url, detail: source.site }}
                  />
                ) : (
                  <span className="rounded bg-surface-muted px-1 text-[0.87em] text-fg-muted">{ref}</span>
                );
              }}
            >
              {artifact.markdown}
            </Markdown>
            {artifact.kind === 'research_report' && artifact.sources.length > 0 ? (
              <section className="mt-6 border-t border-border pt-4">
                <h3 className="mb-2 text-sm font-semibold text-fg">Kaynaklar</h3>
                <ol className="space-y-2 text-sm">
                  {artifact.sources.map((source) => (
                    <li key={source.ref} className="flex gap-2">
                      <span className="shrink-0 rounded bg-primary-muted px-2 text-xs font-semibold text-primary">{source.ref}</span>
                      <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 text-fg hover:text-primary">
                        {source.title} <span className="text-xs text-fg-muted">· {source.site}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
          </article>
        </>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <FileText className="mx-auto mb-2 size-8 text-fg-muted" aria-hidden />
          <p className="text-sm font-medium text-fg">Henüz bir belge yok</p>
          <p className="mt-1 text-xs text-fg-muted">
            "📄 Dosya & Sınav Üretici"yi açıp çalışma kâğıdı, formül özeti ya da deneme sınavı iste; ya da "🌐 Web" ile derin araştırma yaptır.
          </p>
        </div>
      )}

      {mentionables && mentionables.topics.length > 0 ? (
        <section className="space-y-2">
          <label className="flex flex-wrap items-center gap-2 text-xs font-medium text-fg-muted">
            Konunun mevcut ekleri:
            <select
              value={shownTopic ?? ''}
              onChange={(event) => setTopicForAttachments(event.target.value || null)}
              className={cn('h-8 rounded-lg border border-border bg-surface px-2 text-sm text-fg')}
            >
              <option value="">Konu seç…</option>
              {mentionables.topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          {shownTopic ? <AttachmentSection key={shownTopic} topicId={shownTopic} title="Konunun ekleri" /> : null}
          {shownTopic ? (
            <NotesSection
              key={`notes-${shownTopic}`}
              topicId={shownTopic}
              courseId={mentionables.topics.find((topic) => topic.id === shownTopic)?.courseId ?? null}
              title="Konunun notları"
            />
          ) : null}
        </section>
      ) : null}
      <SaveNoteDialog draft={noteDraft} actions={noteActions} onClose={() => setNoteDraft(null)} />
    </div>
  );
}
