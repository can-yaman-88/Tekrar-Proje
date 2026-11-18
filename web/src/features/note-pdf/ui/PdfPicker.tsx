import { type LibraryFile, useFileLibrary } from '@entities/attachment';
import { Dialog, TextField } from '@shared/ui';
import { FileText } from 'lucide-react';
import { useMemo, useState } from 'react';

/** "PDF'i yanında aç": a library PDF picked by its name — the note's topic's (or page's) first, then its course's (or project's). */
export function PdfPicker({
  topicId,
  courseId,
  projectId = null,
  projectPageId = null,
  onPick,
  onClose,
}: {
  topicId: string | null;
  courseId: string | null;
  projectId?: string | null;
  projectPageId?: string | null;
  onPick: (file: LibraryFile) => void;
  onClose: () => void;
}) {
  const library = useFileLibrary();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
    const pdfs = (library.data ?? []).filter((file) => file.kind === 'file' && file.mimeType === 'application/pdf' && file.storagePath);
    const score = (file: LibraryFile) =>
      (topicId && file.topicId === topicId) || (projectPageId && file.projectPageId === projectPageId)
        ? 0
        : (courseId && file.courseId === courseId) || (projectId && file.projectId === projectId)
          ? 1
          : 2;
    return pdfs
      .filter((file) =>
        words.every((word) => `${file.title} ${file.topicTitle ?? ''} ${file.courseName ?? ''} ${file.projectTitle ?? ''} ${file.projectPageTitle ?? ''}`.toLocaleLowerCase('tr').includes(word)),
      )
      .sort((a, b) => score(a) - score(b) || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 30);
  }, [courseId, library.data, projectId, projectPageId, query, topicId]);
  return (
    <Dialog open onClose={onClose} title="PDF'i yanında aç" description="Dosyalar'daki bir PDF solda, not sağda: seçtiğin metin sayfa numarasıyla nota alıntılanır.">
      <div className="space-y-2">
        <TextField label="PDF ara" hideLabel value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Dosyanın adı, konusu…" data-autofocus />
        <ul className="max-h-80 overflow-y-auto">
          {shown.map((file) => (
            <li key={file.id}>
              <button type="button" onClick={() => onPick(file)} className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-surface-hover">
                <FileText className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-fg">{file.title}</span>
                  <span className="block truncate text-xs text-fg-muted">{file.courseName ? `${file.courseName}${file.topicTitle ? ` › ${file.topicTitle}` : ''}` : 'Genel'}</span>
                </span>
              </button>
            </li>
          ))}
          {library.isPending ? <li className="px-2.5 py-4 text-sm text-fg-muted">Yükleniyor…</li> : shown.length === 0 ? <li className="px-2.5 py-4 text-sm text-fg-muted">PDF bulunamadı.</li> : null}
        </ul>
      </div>
    </Dialog>
  );
}
