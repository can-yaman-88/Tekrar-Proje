import {
  ATTACHMENT_CATEGORIES,
  type AttachmentCategory,
  CATEGORY_HINT,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  FileGlyph,
  formatBytes,
  type LibraryFile,
  type LibraryPlaces,
} from '@entities/attachment';
import { cn } from '@shared/lib/cn';
import { Button, Callout, Dialog, TextField } from '@shared/ui';
import { Upload } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { type Destination, destinationLabel, type UploadDraft } from '../model/drafts';
import { filesLabel } from '../model/useLibraryActions';

const SELECT =
  'h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none disabled:opacity-60';

/**
 * Course, then topic — or project, then page: where files and notes go.
 * "Genel" is no course; "Dersin geneli" a course without a topic; "Projenin
 * geneli" a project without a page.
 */
export function DestinationPicker({
  places,
  value,
  onChange,
  withProjects = false,
}: {
  places: LibraryPlaces | undefined;
  value: Destination;
  onChange: (next: Destination) => void;
  /** Files and notes may go to a MAS project (or one of its pages); off where only the study side makes sense. */
  withProjects?: boolean;
}) {
  const id = useId();
  const projects = withProjects ? (places?.projects ?? []).filter((project) => project.status !== 'completed' || project.id === value.projectId) : [];
  const inProject = Boolean(value.projectId);
  const topics = useMemo(
    () =>
      (places?.topics ?? [])
        .filter((topic) => topic.courseId === value.courseId)
        .sort((a, b) => (a.week ?? 99) - (b.week ?? 99) || a.position - b.position),
    [places, value.courseId],
  );
  const pages = useMemo(
    () => (places?.projectPages ?? []).filter((page) => page.projectId === value.projectId).sort((a, b) => a.position - b.position),
    [places, value.projectId],
  );
  const where = inProject ? `project:${value.projectId}` : value.courseId ? `course:${value.courseId}` : '';
  const choose = (next: string) => {
    const [kind, key = ''] = next.split(':');
    if (kind === 'project') onChange({ courseId: null, topicId: null, projectId: key, projectPageId: null });
    else if (kind === 'course') onChange({ courseId: key, topicId: null });
    else onChange({ courseId: null, topicId: null });
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-course`} className="text-[13px] font-medium text-fg">
          {projects.length > 0 ? 'Ders ya da proje' : 'Ders'}
        </label>
        <select id={`${id}-course`} value={where} onChange={(event) => choose(event.target.value)} className={SELECT}>
          <option value="">Genel (bir derse bağlı değil)</option>
          {projects.length > 0 ? (
            <optgroup label="Dersler">
              {(places?.courses ?? []).map((course) => (
                <option key={course.id} value={`course:${course.id}`}>
                  {course.name}
                  {course.code ? ` · ${course.code}` : ''}
                </option>
              ))}
            </optgroup>
          ) : (
            (places?.courses ?? []).map((course) => (
              <option key={course.id} value={`course:${course.id}`}>
                {course.name}
                {course.code ? ` · ${course.code}` : ''}
              </option>
            ))
          )}
          {projects.length > 0 ? (
            <optgroup label="Projeler (MAS)">
              {projects.map((project) => (
                <option key={project.id} value={`project:${project.id}`}>
                  {project.title}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-topic`} className="text-[13px] font-medium text-fg">
          {inProject ? 'Sayfa' : 'Konu'}
        </label>
        {inProject ? (
          <select
            id={`${id}-topic`}
            value={value.projectPageId ?? ''}
            onChange={(event) => onChange({ courseId: null, topicId: null, projectId: value.projectId ?? null, projectPageId: event.target.value || null })}
            className={SELECT}
          >
            <option value="">Projenin geneli (bir sayfaya ait değil)</option>
            {pages.map((page) => (
              <option key={page.id} value={page.id}>
                {page.title}
              </option>
            ))}
          </select>
        ) : (
          <select
            id={`${id}-topic`}
            value={value.topicId ?? ''}
            disabled={value.courseId === null}
            onChange={(event) => onChange({ courseId: value.courseId, topicId: event.target.value || null })}
            className={SELECT}
          >
            <option value="">{value.courseId === null ? '—' : 'Dersin geneli (bir konuya ait değil)'}</option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.week === null ? '' : `${topic.week}. hafta · `}
                {topic.title}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function CategorySelect({ value, onChange, label }: { value: AttachmentCategory; onChange: (next: AttachmentCategory) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value as AttachmentCategory)} className={cn(SELECT, 'h-9 w-auto text-[13px]')}>
      {ATTACHMENT_CATEGORIES.map((category) => (
        <option key={category} value={category}>
          {CATEGORY_LABEL[category]}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export interface UploadDialogProps {
  drafts: UploadDraft[] | null;
  places: LibraryPlaces | undefined;
  initialDestination: Destination;
  onCancel: () => void;
  onUpload: (drafts: UploadDraft[], destination: Destination) => void;
}

/**
 * The files just picked, before they go: where (the folder on screen by
 * default), what each is (guessed from its name) and, for a PDF, whether it
 * has handwriting — which decides whether the assistant pays to scan it.
 */
export function UploadDialog({ drafts, places, initialDestination, onCancel, onUpload }: UploadDialogProps) {
  const [rows, setRows] = useState<UploadDraft[]>(drafts ?? []);
  const [destination, setDestination] = useState<Destination>(initialDestination);
  const [shown, setShown] = useState(drafts);
  if (drafts !== shown) {
    setShown(drafts);
    setRows(drafts ?? []);
    setDestination(initialDestination);
  }
  const pdfs = rows.filter((row) => row.mime === 'application/pdf');
  const allTyped = pdfs.length > 0 && pdfs.every((row) => row.noHandwriting);
  const patch = (key: string, changes: Partial<UploadDraft>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...changes } : row)));

  return (
    <Dialog
      open={drafts !== null}
      onClose={onCancel}
      title={rows.length === 1 ? 'Dosya yükle' : `${rows.length} dosya yükle`}
      description={`Hedef: ${destinationLabel(destination, places)}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Vazgeç
          </Button>
          <Button icon={Upload} disabled={rows.length === 0} onClick={() => onUpload(rows, destination)} data-autofocus>
            {rows.length === 1 ? 'Yükle' : `${rows.length} dosyayı yükle`}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <DestinationPicker places={places} value={destination} onChange={setDestination} withProjects />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-medium text-fg">Dosyalar</h3>
            {pdfs.length > 1 ? (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
                <input
                  type="checkbox"
                  checked={allTyped}
                  onChange={(event) => setRows((current) => current.map((row) => (row.mime === 'application/pdf' ? { ...row, noHandwriting: event.target.checked } : row)))}
                  className="size-4 accent-primary"
                />
                Hiçbir PDF’te el yazısı yok
              </label>
            ) : null}
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {rows.map((row) => (
              <li key={row.key} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <FileGlyph file={{ kind: 'file', mimeType: row.mime, url: null }} size="sm" />
                <div className="min-w-40 flex-1">
                  <input
                    aria-label="Dosyanın adı"
                    value={row.title}
                    maxLength={200}
                    onChange={(event) => patch(row.key, { title: event.target.value })}
                    className="w-full rounded-md bg-transparent px-1 py-0.5 text-sm font-medium text-fg outline-none hover:bg-surface-hover focus:bg-surface-hover"
                  />
                  <p className="px-1 text-xs text-fg-subtle">{formatBytes(row.file.size)}</p>
                </div>
                <CategorySelect label={`${row.title} türü`} value={row.category} onChange={(category) => patch(row.key, { category })} />
                {row.mime === 'application/pdf' ? (
                  <label
                    className={cn(
                      'flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-xs font-medium',
                      row.noHandwriting ? 'border-primary/40 bg-primary-muted text-primary' : 'border-border text-fg-muted',
                    )}
                    title="İşaretlersen asistan bu PDF’i basılı metniyle okur; taramaya ödeme yapılmaz."
                  >
                    <input
                      type="checkbox"
                      checked={row.noHandwriting}
                      onChange={(event) => patch(row.key, { noHandwriting: event.target.checked })}
                      className="size-4 accent-primary"
                    />
                    El yazısı yok
                  </label>
                ) : null}
              </li>
            ))}
          </ul>
        </div>

        {pdfs.length > 0 ? (
          <Callout tone="info">
            <p>
            <strong>El yazısı yok</strong> işaretli PDF’ler asistana yalnızca basılı metinleriyle gider — ek maliyet yok. İşaretsiz
            olanlar asistana ilk verildiğinde el yazısı, formül ve şekiller için <strong>bir kez</strong> taranır; sonraki her
            kullanımda kaydedilen metin okunur.
            </p>
          </Callout>
        ) : null}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Link
// ---------------------------------------------------------------------------

export function LinkDialog({
  open,
  places,
  initialDestination,
  onCancel,
  onSave,
}: {
  open: boolean;
  places: LibraryPlaces | undefined;
  initialDestination: Destination;
  onCancel: () => void;
  onSave: (input: { url: string; title: string; suggested: string | null; destination: Destination; category: AttachmentCategory | null }) => string | null;
}) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<AttachmentCategory | 'auto'>('auto');
  const [destination, setDestination] = useState<Destination>(initialDestination);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setUrl('');
      setTitle('');
      setCategory('auto');
      setDestination(initialDestination);
      setError(null);
    }
  }
  const submit = () => setError(onSave({ url, title, suggested: null, destination, category: category === 'auto' ? null : category }));

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Link ekle"
      description="Konu anlatım videosu, bir makale, Drive’daki çözümler…"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Vazgeç
          </Button>
          <Button type="submit" form="library-link-form" disabled={url.trim().length === 0}>
            Ekle
          </Button>
        </>
      }
    >
      <form
        id="library-link-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label="Adres"
          data-autofocus
          inputMode="url"
          placeholder="https://www.youtube.com/watch?v=…"
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            setError(null);
          }}
          error={error}
        />
        <TextField label="Ad (isteğe bağlı)" placeholder="Boş bırakırsan sitenin ve sayfanın adı kullanılır" value={title} onChange={(event) => setTitle(event.target.value)} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-fg">Türü</span>
          <select value={category} onChange={(event) => setCategory(event.target.value as AttachmentCategory | 'auto')} className={SELECT} aria-label="Türü">
            <option value="auto">Otomatik (adından tahmin edilir)</option>
            {ATTACHMENT_CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {CATEGORY_LABEL[item]}
              </option>
            ))}
          </select>
        </div>
        <DestinationPicker places={places} value={destination} onChange={setDestination} withProjects />
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Move, kind, name
// ---------------------------------------------------------------------------

const titleOf = (files: readonly LibraryFile[]) => filesLabel(files);

export function MoveDialog({
  files,
  places,
  onCancel,
  onMove,
}: {
  files: LibraryFile[] | null;
  places: LibraryPlaces | undefined;
  onCancel: () => void;
  onMove: (files: LibraryFile[], destination: Destination) => void;
}) {
  const first = files?.[0];
  const [destination, setDestination] = useState<Destination>({ courseId: first?.courseId ?? null, topicId: first?.topicId ?? null });
  const [shown, setShown] = useState(files);
  if (files !== shown) {
    setShown(files);
    setDestination({ courseId: first?.courseId ?? null, topicId: first?.topicId ?? null });
  }
  const fromTask = (files ?? []).some((file) => file.taskId !== null);
  return (
    <Dialog
      open={files !== null}
      onClose={onCancel}
      title={`${files ? titleOf(files) : ''} taşınsın`}
      description="Bir konuya, dersin geneline, bir projeye (ya da sayfasına) ya da Genel klasörüne."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Vazgeç
          </Button>
          <Button onClick={() => files && onMove(files, destination)} data-autofocus>
            Taşı
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <DestinationPicker places={places} value={destination} onChange={setDestination} withProjects />
        {fromTask ? (
          <p className="text-xs text-fg-muted">
            Bir göreve eklenmiş dosya başka bir yere taşınınca o görevin eklerinde görünmez; yeni konusunun ve dersinin
            dosyalarında görünür.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

export function CategoryDialog({
  files,
  onCancel,
  onPick,
}: {
  files: LibraryFile[] | null;
  onCancel: () => void;
  onPick: (files: LibraryFile[], category: AttachmentCategory) => void;
}) {
  const current = files && files.every((file) => file.category === files[0]?.category) ? files[0]?.category : null;
  return (
    <Dialog open={files !== null} onClose={onCancel} title={`${files ? titleOf(files) : ''} — türü`} description="Klasörlerde ve filtrelerde böyle görünür." size="sm">
      <ul className="space-y-1">
        {ATTACHMENT_CATEGORIES.map((category) => {
          const Icon = CATEGORY_ICON[category];
          return (
            <li key={category}>
              <button
                type="button"
                onClick={() => files && onPick(files, category)}
                data-autofocus={category === current ? true : undefined}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-surface-hover',
                  category === current && 'bg-primary-muted/60',
                )}
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
                <span>
                  <span className="block text-sm font-medium text-fg">{CATEGORY_LABEL[category]}</span>
                  <span className="block text-xs text-fg-muted">{CATEGORY_HINT[category]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

export function RenameFileDialog({
  file,
  onCancel,
  onSave,
}: {
  file: LibraryFile | null;
  onCancel: () => void;
  onSave: (file: LibraryFile, title: string) => string | null;
}) {
  const [title, setTitle] = useState(file?.title ?? '');
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(file);
  if (file !== shown) {
    setShown(file);
    setTitle(file?.title ?? '');
    setError(null);
  }
  return (
    <Dialog
      open={file !== null}
      onClose={onCancel}
      title="Yeniden adlandır"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Vazgeç
          </Button>
          <Button type="submit" form="library-rename-form">
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id="library-rename-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (file) setError(onSave(file, title));
        }}
      >
        <TextField label="Ad" data-autofocus maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} error={error} />
      </form>
    </Dialog>
  );
}
