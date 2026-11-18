import {
  ATTACHMENT_CATEGORIES,
  type AttachmentCategory,
  CATEGORY_HINT,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  type FileChanges,
  type LibraryFile,
  normalizeUrl,
} from '@entities/attachment';
import { type Destination, DestinationPicker } from '@features/file-library';
import { cn } from '@shared/lib/cn';
import { Button, Card, CardHeader, Switch, TextField } from '@shared/ui';
import { PencilLine, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { FileDetailPageModel } from '../model/useFileDetailPage';

interface Draft {
  title: string;
  url: string;
  category: AttachmentCategory;
  place: Destination;
}

const draftOf = (file: LibraryFile): Draft => ({
  title: file.title,
  url: file.url ?? '',
  category: file.category,
  place: { courseId: file.courseId, topicId: file.topicId },
});

/** What changed between the file and the form, as one write. */
function changesOf(file: LibraryFile, draft: Draft): FileChanges | string {
  const changes: FileChanges = {};
  const title = draft.title.replace(/\s+/g, ' ').trim();
  if (!title) return 'Bir ad yaz.';
  if (title !== file.title) changes.title = title.slice(0, 200);
  if (file.kind === 'link' && draft.url.trim() !== (file.url ?? '')) {
    const url = normalizeUrl(draft.url);
    if (!url) return 'Geçerli bir web adresi yaz; örneğin https://www.youtube.com/…';
    if (url !== file.url) changes.url = url;
  }
  if (draft.category !== file.category) changes.category = draft.category;
  if (draft.place.courseId !== file.courseId || draft.place.topicId !== file.topicId) {
    changes.place = { courseId: draft.place.courseId, topicId: draft.place.topicId };
  }
  return changes;
}

/**
 * "Dosyayı düzenle": its name (and a link's address), its kind and its place,
 * saved together like a task's edit form; "El yazısı yok" takes effect at once.
 */
export function FileEditCard({ vm, file }: { vm: FileDetailPageModel; file: LibraryFile }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(file));
  const [base, setBase] = useState(file);
  const [error, setError] = useState<string | null>(null);
  // The file changed elsewhere (the menu, another tab): the form starts from it again.
  if (file !== base && file.updatedAt !== base.updatedAt) {
    setBase(file);
    setDraft(draftOf(file));
  }
  const pending = changesOf(file, draft);
  const dirty = typeof pending === 'string' || Object.keys(pending).length > 0;
  const leavesTask = file.taskId !== null && typeof pending !== 'string' && pending.place !== undefined;

  return (
    <Card>
      <CardHeader icon={PencilLine} title="Dosyayı düzenle" />
      <form
        className="space-y-5 border-t border-border px-5 py-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const changes = changesOf(file, draft);
          if (typeof changes === 'string') {
            setError(changes);
            return;
          }
          setError(null);
          vm.save(changes);
        }}
      >
        <TextField
          label="Ad"
          value={draft.title}
          maxLength={200}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          error={error === 'Bir ad yaz.' ? error : null}
        />
        {file.kind === 'link' ? (
          <TextField
            label="Adres"
            type="url"
            inputMode="url"
            value={draft.url}
            onChange={(event) => setDraft({ ...draft, url: event.target.value })}
            error={error && error !== 'Bir ad yaz.' ? error : null}
          />
        ) : null}

        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-[13px] font-medium text-fg">Türü</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {ATTACHMENT_CATEGORIES.map((category) => {
              const Icon = CATEGORY_ICON[category];
              const active = draft.category === category;
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDraft({ ...draft, category })}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors',
                    active ? 'border-primary bg-primary-muted' : 'border-border hover:border-border-strong hover:bg-surface-hover',
                  )}
                >
                  <Icon className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-fg-muted')} aria-hidden />
                  <span className="min-w-0">
                    <span className={cn('block text-[13px] font-medium', active ? 'text-primary' : 'text-fg')}>{CATEGORY_LABEL[category]}</span>
                    <span className="block text-xs text-fg-muted">{CATEGORY_HINT[category]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-fg">Yeri</p>
          <DestinationPicker places={vm.places} value={draft.place} onChange={(place) => setDraft({ ...draft, place })} />
          {leavesTask ? (
            <p className="text-xs text-warning">Yerini değiştirince “{file.taskTitle ?? 'görev'}” görevinden ayrılır; görev sayfasında görünmez.</p>
          ) : file.taskTitle ? (
            <p className="text-xs text-fg-muted">“{file.taskTitle}” görevine ekli.</p>
          ) : null}
        </div>

        {file.mimeType === 'application/pdf' ? (
          <div className="flex items-start gap-3 rounded-lg bg-surface-muted px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p id="no-handwriting-label" className="text-[13px] font-medium text-fg">
                El yazısı yok
              </p>
              <p className="text-xs text-fg-muted">Açıkken asistan PDF’in basılı metnini okur, taramaya para ödenmez. Hemen kaydedilir.</p>
            </div>
            <Switch checked={file.noHandwriting} onChange={(on) => vm.actions.setNoHandwriting([file], on)} labelledBy="no-handwriting-label" />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button type="button" variant="danger-soft" icon={Trash2} onClick={() => void vm.remove()}>
            Dosyayı sil
          </Button>
          <div className="ml-auto flex gap-2">
            {dirty ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDraft(draftOf(file));
                  setError(null);
                }}
              >
                Vazgeç
              </Button>
            ) : null}
            <Button type="submit" disabled={!dirty} loading={vm.saving}>
              Kaydet
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}
