import { describeFile, type LibraryFile, matchesQuery, sortFiles } from '@entities/attachment';
import { agoLabel, type NoteJob } from '@entities/automation';
import { cn } from '@shared/lib/cn';
import { Button, Dialog, EmptyState, SegmentedControl } from '@shared/ui';
import { FileCode2, FileText, FolderOpen, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNow } from '../model/useNow';

const MAX_SHOWN = 120;

export interface PickedSources {
  files: LibraryFile[];
  notes: NoteJob[];
}

export interface SourcePickerDialogProps {
  open: boolean;
  onClose: () => void;
  /** 'note': handwritten PDFs to clean; 'exam': clean notes and any PDF of the library. */
  mode: 'note' | 'exam';
  /** Which list it opens on (exam). */
  initialTab?: 'notes' | 'library';
  files: readonly LibraryFile[];
  /** Cleaned notes with a LaTeX source (exam). */
  notes?: readonly NoteJob[];
  /** Keys already picked ("attachment:<id>", "job:<id>"): shown ticked, not added twice. */
  pickedKeys: ReadonlySet<string>;
  onPick: (picked: PickedSources) => void;
  /** Library file id → the cleaned note it came from. */
  noteOfFile?: ReadonlyMap<string, NoteJob>;
}

/**
 * "Dosyalarımdan seç" for the automation: PDFs of the library, found by
 * name, course or topic — and, for an exam, the notes it already cleaned,
 * whose LaTeX source makes the best material.
 */
export function SourcePickerDialog({
  open,
  onClose,
  mode,
  initialTab = 'notes',
  files,
  notes = [],
  pickedKeys,
  onPick,
  noteOfFile,
}: SourcePickerDialogProps) {
  const [tab, setTab] = useState<'notes' | 'library'>(mode === 'note' ? 'library' : initialTab);
  const [query, setQuery] = useState('');
  const [courseId, setCourseId] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const now = useNow(open, 60_000);
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setPicked(new Set());
      setQuery('');
      setTab(mode === 'note' ? 'library' : initialTab);
    }
  }

  const pdfs = useMemo(
    () =>
      sortFiles(
        files.filter(
          (file) =>
            file.kind === 'file' &&
            file.mimeType === 'application/pdf' &&
            // A note the automation already cleaned is not handwriting to clean again.
            (mode === 'exam' || file.origin !== 'automation'),
        ),
        'newest',
      ),
    [files, mode],
  );
  const courses = useMemo(() => {
    const seen = new Map<string, string>();
    for (const file of pdfs) if (file.courseId && file.courseName) seen.set(file.courseId, file.courseName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  }, [pdfs]);
  const needle = query.trim().toLocaleLowerCase('tr');
  const shownFiles = pdfs
    .filter((file) => courseId === 'all' || file.courseId === courseId)
    .filter((file) => matchesQuery(file, query))
    .slice(0, MAX_SHOWN);
  const shownNotes = notes.filter((job) => !needle || job.title.toLocaleLowerCase('tr').includes(needle)).slice(0, MAX_SHOWN);

  const toggle = (key: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const confirm = () => {
    onPick({
      files: pdfs.filter((file) => picked.has(`attachment:${file.id}`)),
      notes: notes.filter((job) => picked.has(`job:${job.id}`)),
    });
    onClose();
  };

  const row = (key: string, title: string, meta: string, icon: typeof FileText, badge?: string) => {
    const already = pickedKeys.has(key);
    const checked = already || picked.has(key);
    const Icon = icon;
    return (
      <li key={key}>
        <label
          className={cn(
            'flex cursor-pointer items-center gap-3 px-5 py-2.5 hover:bg-surface-hover',
            already && 'cursor-default opacity-60',
            checked && !already && 'bg-primary-muted/40',
          )}
        >
          <input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={already} onChange={() => toggle(key)} />
          <Icon className="size-4 shrink-0 text-fg-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-fg">{title}</span>
            <span className="block truncate text-xs text-fg-muted">{meta}</span>
          </span>
          {badge ? <span className="shrink-0 rounded bg-primary-muted px-1.5 py-0.5 text-[11px] font-medium text-primary">{badge}</span> : null}
          {already ? <span className="shrink-0 text-xs text-fg-subtle">eklendi</span> : null}
        </label>
      </li>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === 'note' ? 'Dosyalarımdan temize çek' : 'Sınav kaynağı ekle'}
      description={
        mode === 'note'
          ? 'Kütüphanendeki el yazısı PDF’ler. Seçtiklerin ayrı ayrı temize çekilir; orijinaller yerinde kalır.'
          : 'Temize çektiğin notların LaTeX kaynağıyla okunur (en iyisi bu); diğer PDF’lerin metni çıkarılır.'
      }
      size="lg"
      flush
      footer={
        <>
          <p className="mr-auto text-xs text-fg-muted">{picked.size > 0 ? `${picked.size} seçili` : 'Birden fazla seçebilirsin.'}</p>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button onClick={confirm} disabled={picked.size === 0}>
            {picked.size > 0 ? `${picked.size} kaynağı ekle` : 'Ekle'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 border-b border-border px-5 py-3">
        {mode === 'exam' ? (
          <SegmentedControl<'notes' | 'library'>
            label="Liste"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'notes', label: `Temiz notlarım (${notes.length})`, icon: Sparkles },
              { value: 'library', label: `Dosyalarım (${pdfs.length})`, icon: FolderOpen },
            ]}
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <label className="flex h-9 min-w-48 flex-1 items-center gap-2 rounded-lg border border-border bg-surface px-3 shadow-soft focus-within:border-primary">
            <Search className="size-4 text-fg-subtle" aria-hidden />
            <span className="sr-only">Ara</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ad, ders ya da konu…"
              className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
              data-autofocus
            />
          </label>
          {tab === 'library' && courses.length > 0 ? (
            <select
              aria-label="Ders"
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
              className="h-9 rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg shadow-soft"
            >
              <option value="all">Tüm dersler</option>
              {courses.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      <div className="max-h-[55vh] overflow-y-auto">
        {tab === 'notes' && mode === 'exam' ? (
          shownNotes.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title={notes.length === 0 ? 'Henüz temize çekilmiş not yok' : 'Eşleşen not yok'}
              message={notes.length === 0 ? 'Temize çek sekmesinden bir el yazısı PDF yükle; bittiğinde burada görünür.' : 'Başka bir söz dene.'}
              className="py-10"
            />
          ) : (
            <ul className="divide-y divide-border">
              {shownNotes.map((job) =>
                row(
                  `job:${job.id}`,
                  job.title,
                  [
                    job.result?.pages ? `${job.result.pages} sayfa` : null,
                    `temize çekildi ${agoLabel(Math.max(0, (now - Date.parse(job.finishedAt ?? job.createdAt)) / 1000))}`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  FileCode2,
                  'LaTeX',
                ),
              )}
            </ul>
          )
        ) : shownFiles.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title={pdfs.length === 0 ? 'Kütüphanende PDF yok' : 'Eşleşen PDF yok'}
            message={pdfs.length === 0 ? 'Dosyalar sayfasından ya da buradan bilgisayarından yükleyebilirsin.' : 'Başka bir söz ya da ders dene.'}
            className="py-10"
          />
        ) : (
          <ul className="divide-y divide-border">
            {shownFiles.map((file) => {
              const note = noteOfFile?.get(file.id);
              return row(
                note ? `job:${note.id}` : `attachment:${file.id}`,
                file.title,
                [file.courseName, file.topicTitle, describeFile(file)].filter(Boolean).join(' · '),
                FileText,
                note ? 'LaTeX' : undefined,
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
