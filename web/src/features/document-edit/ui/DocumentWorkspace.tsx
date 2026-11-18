import { STUDY_MATERIAL_LABELS, StudyMaterialKindSchema, type MaterialLanguage, type StudyMaterialKind } from '@contracts/assistant.contract';
import { assistantThreadPath, filePath, taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatLongDate, localDateOf } from '@shared/lib/date';
import { Badge, Button, buttonStyles, Card, CardHeader, SegmentedControl, TextField } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { Download, Eye, FileText, Info, ListChecks, MessageSquare, Microscope, PencilLine, Plus, Settings2, X } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { Link } from 'react-router';
import { downloadMarkdown } from '../model/document';
import type { DocumentEditor, DocumentMode } from '../model/useDocumentEditor';
import { PdfPreviewDialog } from './PdfPreviewDialog';
import { SaveDocumentPdf } from './SaveDocumentPdf';

const SELECT =
  'h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-sm text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none disabled:opacity-60';
const MATERIAL_KINDS = StudyMaterialKindSchema.options;
const LANGUAGES: { value: MaterialLanguage; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'tr', label: 'Türkçe' },
];

/** The document's text: read as it prints, or written as Markdown. */
function Body({ editor }: { editor: DocumentEditor }) {
  const { draft, doc } = editor;
  const sources = doc.artifact.kind === 'research_report' ? new Map(doc.artifact.sources.map((source) => [source.ref, source])) : null;
  if (editor.mode === 'edit') {
    return (
      <div className="space-y-2 px-5 py-4">
        <label htmlFor={`${doc.messageId}-markdown`} className="sr-only">
          Belgenin metni (Markdown)
        </label>
        <textarea
          id={`${doc.messageId}-markdown`}
          value={draft.markdown}
          onChange={(event) => editor.set('markdown', event.target.value)}
          spellCheck={false}
          className="block min-h-[55dvh] w-full resize-y rounded-lg border border-border bg-surface px-3.5 py-3 font-mono text-[13px] leading-relaxed text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none"
        />
        <p className="text-xs text-fg-subtle">
          Markdown: <code># Başlık</code>, <code>**kalın**</code>, <code>- madde</code>, formül <code>$x^2$</code> ya da <code>$$…$$</code>, tablo <code>| a | b |</code>.
          “Görüntüle”ye geçip sonucu görebilir, “Önizle” ile PDF’ini açabilirsin.
        </p>
      </div>
    );
  }
  return (
    <article className="px-5 py-5 sm:px-7">
      {draft.markdown.trim() ? (
        <Markdown
          renderCitation={(ref) => {
            const source = sources?.get(ref);
            return source ? (
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                title={`${source.title} · ${source.site}`}
                className="rounded bg-primary-muted px-1 text-[0.8em] font-semibold text-primary no-underline hover:underline"
              >
                {ref}
              </a>
            ) : (
              <span className="rounded bg-surface-muted px-1 text-[0.85em] text-fg-muted">{ref}</span>
            );
          }}
        >
          {draft.markdown}
        </Markdown>
      ) : (
        <p className="text-sm text-fg-muted">Belge boş. “Düzenle” ile yazabilirsin.</p>
      )}
      {doc.artifact.kind === 'research_report' && doc.artifact.sources.length > 0 ? (
        <section className="mt-6 border-t border-border pt-4">
          <h3 className="mb-2 text-sm font-semibold text-fg">Kaynaklar</h3>
          <ol className="space-y-1.5 text-sm">
            {doc.artifact.sources.map((source) => (
              <li key={source.ref} className="flex gap-2">
                <span className="shrink-0 rounded bg-primary-muted px-1.5 text-xs font-semibold text-primary">{source.ref}</span>
                <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 text-fg hover:text-primary">
                  {source.title} <span className="text-xs text-fg-subtle">· {source.site}</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </article>
  );
}

/** Kind, language, topics and task: what the document is and where it belongs. */
function Settings({ editor }: { editor: DocumentEditor }) {
  const id = useId();
  const { draft, doc } = editor;
  const isMaterial = doc.artifact.kind === 'material';
  const addable = editor.topics.filter((topic) => !draft.topicIds.includes(topic.id));
  return (
    <Card>
      <CardHeader icon={Settings2} title="Belge bilgileri" description="Türü, dili, konuları ve görevi. “Kaydet” ile metinle birlikte kaydedilir." />
      <div className="grid gap-4 border-t border-border px-5 py-4 sm:grid-cols-2">
        {isMaterial ? (
          <div className="space-y-1.5">
            <label htmlFor={`${id}-kind`} className="text-[13px] font-medium text-fg">
              Türü
            </label>
            <select
              id={`${id}-kind`}
              value={draft.materialKind ?? 'summary'}
              onChange={(event) => editor.set('materialKind', event.target.value as StudyMaterialKind)}
              className={SELECT}
            >
              {MATERIAL_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {STUDY_MATERIAL_LABELS[kind]}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Dili</p>
          <SegmentedControl<MaterialLanguage> label="Belgenin dili" options={LANGUAGES} value={draft.language} onChange={(value) => editor.set('language', value)} />
          <p className="text-xs text-fg-subtle">PDF’in başlıkları ve tarihi bu dilde yazılır.</p>
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-[13px] font-medium text-fg">Konuları</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {draft.topicIds.map((topicId) => (
              <span key={topicId} className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-surface pr-1 pl-3 text-[13px] text-fg">
                <span className="truncate">{editor.topicLabel(topicId)}</span>
                <button
                  type="button"
                  aria-label={`${editor.topicLabel(topicId)} konusunu çıkar`}
                  onClick={() => editor.set('topicIds', draft.topicIds.filter((item) => item !== topicId))}
                  className="inline-flex size-6 items-center justify-center rounded-full text-fg-subtle hover:bg-surface-hover hover:text-fg"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </span>
            ))}
            {draft.topicIds.length < 10 ? (
              <label className="relative inline-flex">
                <span className="sr-only">Konu ekle</span>
                <Plus className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-muted" aria-hidden />
                <select
                  value=""
                  onChange={(event) => {
                    if (event.target.value) editor.set('topicIds', [...draft.topicIds, event.target.value]);
                  }}
                  className="h-8 max-w-64 rounded-full border border-dashed border-border-strong bg-transparent pr-3 pl-7 text-[13px] text-fg-muted hover:text-fg"
                >
                  <option value="">Konu ekle</option>
                  {addable.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.courseName} › {topic.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </div>

        {isMaterial ? (
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor={`${id}-task`} className="text-[13px] font-medium text-fg">
              Görevi
            </label>
            <select
              id={`${id}-task`}
              value={draft.taskId ?? ''}
              onChange={(event) => editor.set('taskId', event.target.value || null)}
              disabled={draft.topicIds.length === 0 && !draft.taskId}
              className={SELECT}
            >
              <option value="">Görevsiz</option>
              {editor.tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title} · {task.dueDate}
                </option>
              ))}
            </select>
            <p className="text-xs text-fg-subtle">Konularının görevleri listelenir.</p>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 text-right text-fg">{children}</dd>
    </div>
  );
}

/**
 * A document the assistant wrote, on a page of its own — or in the center
 * peek over the conversation. Read as it prints or edited as Markdown, its
 * kind, language, topics and task beside it, saved together; "Önizle" opens
 * the PDF as it would be kept, unsaved edits included.
 */
export function DocumentWorkspace({ editor, variant }: { editor: DocumentEditor; variant: 'page' | 'peek' }) {
  const { doc, draft } = editor;
  const artifact = doc.artifact;
  const kindLabel = artifact.kind === 'material' ? STUDY_MATERIAL_LABELS[draft.materialKind ?? artifact.materialKind] : 'Araştırma raporu';
  const KindIcon = artifact.kind === 'material' ? FileText : Microscope;
  const taskTitle = editor.taskTitle(draft.taskId);
  const savedId = artifact.kind === 'material' ? artifact.savedAttachmentId : null;

  return (
    <div className={cn('grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]', variant === 'peek' && 'px-4 py-5 sm:px-8 sm:py-7')}>
      <div className="min-w-0 space-y-5">
        <header className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="primary">
              <KindIcon className="size-3" aria-hidden /> {kindLabel}
            </Badge>
            <Badge>{draft.language === 'en' ? 'English' : 'Türkçe'}</Badge>
            {editor.dirty ? <Badge tone="warning">Kaydedilmemiş değişiklik var</Badge> : null}
          </div>
          {editor.mode === 'edit' ? (
            <TextField
              label="Başlık"
              hideLabel
              value={draft.title}
              maxLength={200}
              onChange={(event) => editor.set('title', event.target.value)}
              error={editor.titleError ? 'Bir başlık yaz.' : null}
              className="text-xl font-semibold"
            />
          ) : (
            <h1 className={cn('font-semibold tracking-tight break-words text-fg', variant === 'peek' ? 'text-3xl' : 'text-2xl')}>{draft.title || 'Başlıksız belge'}</h1>
          )}
          {draft.topicIds.length > 0 || taskTitle ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
              {draft.topicIds.map((topicId) => (
                <Link key={topicId} to={topicPath(topicId)} className="rounded-full bg-surface-muted px-2.5 py-1 text-fg-muted hover:text-primary">
                  {editor.topicLabel(topicId)}
                </Link>
              ))}
              {draft.taskId && taskTitle ? (
                <Link to={taskPath(draft.taskId)} className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-fg-muted hover:text-primary">
                  <ListChecks className="size-3.5" aria-hidden />
                  {taskTitle}
                </Link>
              ) : null}
            </div>
          ) : null}
        </header>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted/40 px-4 py-2">
            <SegmentedControl<DocumentMode>
              label="Görünüm"
              value={editor.mode}
              onChange={editor.setMode}
              options={[
                { value: 'view', label: 'Görüntüle', icon: Eye },
                { value: 'edit', label: 'Düzenle', icon: PencilLine },
              ]}
            />
            {editor.mode === 'edit' ? (
              <Button size="sm" variant="ghost" icon={Eye} loading={editor.preview.busy} onClick={editor.preview.open}>
                PDF önizlemesi
              </Button>
            ) : null}
          </div>
          <Body editor={editor} />
        </Card>

        {editor.mode === 'edit' ? <Settings editor={editor} /> : null}

        {editor.dirty ? (
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-2.5 shadow-raised">
            <p className="min-w-0 flex-1 text-sm text-fg">Kaydedilmemiş değişiklikler</p>
            <Button variant="ghost" onClick={editor.discard}>
              Vazgeç
            </Button>
            <Button loading={editor.saving} onClick={editor.save}>
              Kaydet
            </Button>
          </div>
        ) : null}
      </div>

      <aside className="space-y-5" aria-label="Belge eylemleri">
        <div className="space-y-2.5">
          <Button fullWidth size="lg" icon={Eye} loading={editor.preview.busy} onClick={editor.preview.open}>
            Önizle
          </Button>
          {editor.mode === 'view' ? (
            <Button fullWidth variant="secondary" icon={PencilLine} onClick={() => editor.setMode('edit')}>
              Düzenle
            </Button>
          ) : null}
          <Button fullWidth variant="secondary" icon={Download} onClick={() => downloadMarkdown(artifact)}>
            Markdown indir
          </Button>
          {variant === 'page' ? (
            <Link to={assistantThreadPath(doc.threadId)} className={buttonStyles({ variant: 'ghost', fullWidth: true })}>
              <MessageSquare className="size-4" aria-hidden />
              Sohbette aç
            </Link>
          ) : null}
        </div>

        <section className="space-y-2">
          <h2 className="text-[13px] font-semibold text-fg">Eklere kaydet</h2>
          <SaveDocumentPdf
            threadId={doc.threadId}
            messageId={doc.messageId}
            artifact={artifact}
            mentionables={editor.mentionables}
            blockedBy={editor.dirty ? 'Önce değişiklikleri kaydet; PDF kaydedilmiş belgeden yapılır.' : null}
            compact
          />
        </section>

        <Card>
          <CardHeader icon={Info} title="Bilgiler" />
          <dl className="divide-y divide-border border-t border-border px-5">
            <InfoRow label="Yazıldı">{formatLongDate(localDateOf(doc.createdAt))}</InfoRow>
            {doc.threadTitle ? (
              <InfoRow label="Sohbet">
                <Link to={assistantThreadPath(doc.threadId)} className="hover:text-primary hover:underline">
                  {doc.threadTitle}
                </Link>
              </InfoRow>
            ) : null}
            {savedId ? (
              <InfoRow label="Eklerde">
                <Link to={filePath(savedId)} className="hover:text-primary hover:underline">
                  PDF’i aç
                </Link>
              </InfoRow>
            ) : null}
          </dl>
        </Card>
      </aside>

      <PdfPreviewDialog pdf={editor.preview.pdf} dirty={editor.dirty} onClose={editor.preview.close} />
    </div>
  );
}
