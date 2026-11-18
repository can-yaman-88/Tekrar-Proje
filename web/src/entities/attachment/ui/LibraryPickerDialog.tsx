import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, EmptyState, Skeleton, ToggleChip } from '@shared/ui';
import { FolderOpen, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { describeFile, fileTypeOf, type LibraryFile, matchesQuery, sortFiles } from '../domain/library';
import { useFileLibrary, useFileSearch, useUpdateFiles } from '../model/attachment.queries';
import { CategoryBadge, FileGlyph, ReadingBadge } from './FileBadges';

export interface LibraryPickerDialogProps {
  open: boolean;
  onClose: () => void;
  /** Files already in the question: shown ticked. */
  pickedIds: readonly string[];
  onPick: (files: LibraryFile[]) => void;
  /** Files the assistant reads in one question; more are named only. */
  readLimit?: number;
}

const MAX_SHOWN = 80;

/**
 * "Dosyalarımdan ekle": files of the library, found by name, place or what is
 * written in them, ticked into the question. A PDF's "el yazısı yok" can be
 * set right here — it decides whether the assistant scans it.
 */
export function LibraryPickerDialog({ open, onClose, pickedIds, onPick, readLimit = 4 }: LibraryPickerDialogProps) {
  const library = useFileLibrary(open);
  const [query, setQuery] = useState('');
  const [courseId, setCourseId] = useState<string>('all');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(pickedIds));
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setPicked(new Set(pickedIds));
      setQuery('');
    }
  }
  const search = useFileSearch(open ? query : '');
  const update = useUpdateFiles({ onError: (error) => showToast(describeError(error).message, 'danger') });

  // The study assistant's picker: a MAS project's files stay on the other side of the glass wall.
  const files = useMemo(() => (library.data ?? []).filter((file) => file.projectId === null), [library.data]);
  const courses = useMemo(() => {
    const seen = new Map<string, string>();
    for (const file of files) if (file.courseId && file.courseName) seen.set(file.courseId, file.courseName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  }, [files]);

  const shown = useMemo(() => {
    const inText = new Map((query.trim().length >= 2 ? (search.data ?? []) : []).map((hit) => [hit.id, hit.snippet]));
    return sortFiles(files, 'newest')
      .filter((file) => courseId === 'all' || file.courseId === courseId)
      .filter((file) => matchesQuery(file, query) || inText.has(file.id))
      .map((file) => ({ file, snippet: inText.get(file.id) ?? null }));
  }, [courseId, files, query, search.data]);

  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const readable = [...picked].filter((id) => files.find((file) => file.id === id && file.kind === 'file')).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Dosyalarımdan ekle"
      description="Seçtiğin dosyaları asistan bu soruda okur. Ad, ders ya da içinde geçen bir sözle ara."
      size="lg"
      flush
      footer={
        <>
          <p className={cn('mr-auto text-xs', readable > readLimit ? 'text-warning' : 'text-fg-muted')}>
            {readable > readLimit
              ? `Asistan bir soruda en çok ${readLimit} dosyayı okur; fazlası yalnızca adıyla gider.`
              : 'El yazısı olanlar ilk seferde bir kez taranır, sonra kaydedilen metin kullanılır.'}
          </p>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            onClick={() => {
              onPick(files.filter((file) => picked.has(file.id)));
              onClose();
            }}
          >
            {picked.size > 0 ? `${picked.size} dosyayı ekle` : 'Ekle'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 border-b border-border px-5 py-3">
        <label className="flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-3 focus-within:border-primary">
          <Search className="size-4 text-fg-subtle" aria-hidden />
          <span className="sr-only">Ara</span>
          <input
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Örn. vize, Gauss, formül kağıdı…"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          />
        </label>
        {courses.length > 1 ? (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            <ToggleChip selected={courseId === 'all'} onClick={() => setCourseId('all')}>
              Tümü
            </ToggleChip>
            {courses.map(([id, name]) => (
              <ToggleChip key={id} selected={courseId === id} onClick={() => setCourseId(id)}>
                {name}
              </ToggleChip>
            ))}
          </div>
        ) : null}
      </div>
      <div className="max-h-[55dvh] overflow-y-auto px-3 py-2">
        {library.isPending ? (
          <div className="space-y-2 p-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title={files.length === 0 ? 'Henüz dosya yok' : 'Eşleşen dosya yok'}
            message={files.length === 0 ? 'Dosyalar sayfasından ya da bir görevin eklerinden PDF ve fotoğraf yükleyebilirsin.' : 'Başka bir sözle ara.'}
            className="py-8"
          />
        ) : (
          <ul className="space-y-0.5">
            {shown.slice(0, MAX_SHOWN).map(({ file, snippet }) => {
              const checked = picked.has(file.id);
              const isPdf = fileTypeOf(file) === 'pdf';
              return (
                <li key={file.id} className={cn('flex items-start gap-3 rounded-lg px-2 py-2', checked ? 'bg-primary-muted/50' : 'hover:bg-surface-hover')}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(file.id)}
                    aria-label={`${file.title} seç`}
                    className="mt-3 size-4 shrink-0 accent-primary"
                  />
                  <button type="button" onClick={() => toggle(file.id)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                    <FileGlyph file={file} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">{file.title}</span>
                      <span className="block truncate text-xs text-fg-muted">
                        {describeFile(file)}
                        {file.courseName ? ` · ${file.courseName}${file.topicTitle ? ` › ${file.topicTitle}` : ''}` : ' · Genel'}
                      </span>
                      {snippet ? <span className="mt-0.5 line-clamp-1 block text-xs text-fg-subtle italic">“…{snippet}…”</span> : null}
                      <span className="mt-1 flex flex-wrap gap-1">
                        <CategoryBadge category={file.category} />
                        <ReadingBadge file={file} />
                      </span>
                    </span>
                  </button>
                  {isPdf ? (
                    <label className="mt-2 flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-fg-muted" title="El yazısı yoksa asistan basılı metni okur; taramaya ödeme yapılmaz.">
                      <input
                        type="checkbox"
                        checked={file.noHandwriting}
                        onChange={(event) => update.mutate({ ids: [file.id], changes: { noHandwriting: event.target.checked } })}
                        className="size-3.5 accent-primary"
                      />
                      El yazısı yok
                    </label>
                  ) : null}
                </li>
              );
            })}
            {shown.length > MAX_SHOWN ? (
              <li className="px-2 py-2 text-xs text-fg-muted">… {shown.length - MAX_SHOWN} dosya daha; aramayı daralt.</li>
            ) : null}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
