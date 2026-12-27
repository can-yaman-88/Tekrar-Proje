import { formatBytes, type LibraryFile, type LibraryPlaces } from '@entities/attachment';
import {
  type AutomationJob,
  type AutomationOptions,
  DEFAULT_OPTIONS,
  type DraftSource,
  type ExamJob,
  type ExamSourceRequest,
  extensionOf,
  LARGE_PDF_PAGES,
  MAX_INPUT_BYTES,
  type NoteJob,
  pageRangeError,
  SOURCE_TYPES,
  sourceKey,
  useExamDraft,
  useQueueExam,
  useSaveAutomationSettings,
} from '@entities/automation';
import { type Destination, DestinationPicker, GENERAL } from '@features/file-library';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Card, CardHeader, Dialog, EmptyState, TextArea } from '@shared/ui';
import { FileCode2, FileText, FileUp, FolderOpen, NotebookPen, Play, Settings2, Sparkles, TriangleAlert, X } from 'lucide-react';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { JobCard } from './JobCard';
import { OptionSwitches } from './NotesTab';
import { SourcePickerDialog } from './SourcePickerDialog';

const ACCEPT = '.pdf,.tex,.txt,.md,application/pdf,text/plain,text/markdown';
const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

function kindOf(source: DraftSource): string {
  if (source.type === 'job') return 'Temiz not · LaTeX';
  const ext = source.type === 'attachment' ? 'pdf' : extensionOf(source.name);
  return ext ? SOURCE_TYPES[ext] : 'Metin';
}

/** Library PDFs as sources: a PDF the automation cleaned is read through its LaTeX source instead. */
function toDraftSources(files: readonly LibraryFile[], noteOfFile: ReadonlyMap<string, NoteJob>): DraftSource[] {
  return files.map((file) => {
    const note = noteOfFile.get(file.id);
    return note
      ? { key: sourceKey({ type: 'job', id: note.id, name: note.title }), type: 'job', id: note.id, name: note.title }
      : {
          key: sourceKey({ type: 'attachment', id: file.id, name: file.title }),
          type: 'attachment',
          id: file.id,
          name: file.title,
          pages: '',
          pageCount: file.pageCount,
          sizeBytes: file.sizeBytes,
        };
  });
}

const isPdfSource = (source: DraftSource): boolean => source.type === 'attachment' || (source.type === 'file' && extensionOf(source.name) === 'pdf');

export interface PromptState {
  custom: boolean;
  dirty: boolean;
  /** Saves the editor's prompt; false when it could not be (empty). */
  save: () => Promise<boolean>;
}

export interface ExamTabProps {
  jobs: readonly ExamJob[];
  loading: boolean;
  places: LibraryPlaces | undefined;
  libraryFiles: readonly LibraryFile[];
  fileById: ReadonlyMap<string, LibraryFile>;
  cleanNotes: readonly NoteJob[];
  savedOptions: AutomationOptions | undefined;
  /** The worker's .env exam model, for "Varsayılan". */
  defaultModel: string | null;
  waitReason: string | null;
  prompt: PromptState;
  placeOf: (job: AutomationJob) => string;
  /** A library PDF handed over from its file page, as a source. */
  handoff: string | null;
  onHandoffTaken: () => void;
  onOpenPrompt: () => void;
  onPreview: (attachmentId: string | null) => void;
  onShowLogs: (jobId: string) => void;
}

/**
 * "Sınav": examiner_5.py on the site — sources (clean notes, library PDFs
 * with page ranges, files from the computer), a message for this exam only,
 * the checks, and where the PDF goes. The exam and its answer key come back
 * as one PDF in the library.
 */
export function ExamTab({
  jobs,
  loading,
  places,
  libraryFiles,
  fileById,
  cleanNotes,
  savedOptions,
  defaultModel,
  waitReason,
  prompt,
  placeOf,
  handoff,
  onHandoffTaken,
  onOpenPrompt,
  onPreview,
  onShowLogs,
}: ExamTabProps) {
  const draft = useExamDraft();
  const inputRef = useRef<HTMLInputElement>(null);
  const [picker, setPicker] = useState<'notes' | 'library' | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [localOptions, setLocalOptions] = useState<AutomationOptions | null>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
  const queue = useQueueExam();
  const saveSettings = useSaveAutomationSettings();
  const options = localOptions ?? savedOptions ?? DEFAULT_OPTIONS;

  const noteOfFile = useMemo(
    () => new Map(cleanNotes.flatMap((job) => (job.outputAttachmentId ? [[job.outputAttachmentId, job] as const] : []))),
    [cleanNotes],
  );
  const noteById = useMemo(() => new Map(cleanNotes.map((job) => [job.id, job])), [cleanNotes]);

  // Where the exam goes, until the student picks: the place of its first source.
  const firstPlace = ((): Destination => {
    for (const source of draft.sources) {
      if (source.type === 'attachment') {
        const file = fileById.get(source.id);
        if (file) return { courseId: file.courseId, topicId: file.topicId };
      }
      if (source.type === 'job') {
        const note = noteById.get(source.id);
        if (note) return { courseId: note.courseId, topicId: note.topicId };
      }
    }
    return GENERAL;
  })();
  const place = destination ?? firstPlace;

  // "Sınav hazırla" on a file's page: that PDF (or the clean note it is) among the sources.
  useEffect(() => {
    const file = handoff ? fileById.get(handoff) : undefined;
    if (!file) return;
    useExamDraft.getState().add(toDraftSources([file], noteOfFile));
    onHandoffTaken();
  }, [handoff, fileById, noteOfFile, onHandoffTaken]);

  const addFiles = (files: readonly File[]) => {
    const rejected: string[] = [];
    const fresh: DraftSource[] = [];
    for (const file of files) {
      if (!extensionOf(file.name)) rejected.push(`${file.name}: desteklenmeyen tür (PDF, .tex, .txt, .md)`);
      else if (file.size > MAX_INPUT_BYTES) rejected.push(`${file.name}: 50 MB’tan büyük`);
      else fresh.push({ key: sourceKey({ type: 'file', name: file.name, file }), type: 'file', file, name: file.name, pages: '' });
    }
    draft.add(fresh);
    if (rejected.length > 0) showToast(rejected.join(' · '), 'danger');
  };

  const pageErrors = new Map(
    draft.sources.flatMap((source) => {
      if (source.type === 'job' || !isPdfSource(source)) return [];
      const error = pageRangeError(source.pages);
      return error ? [[source.key, error] as const] : [];
    }),
  );

  const queueExam = () => {
    const sources: ExamSourceRequest[] = draft.sources.map((source) =>
      source.type === 'job'
        ? { type: 'job', id: source.id }
        : source.type === 'attachment'
          ? { type: 'attachment', id: source.id, pages: source.pages.trim() }
          : { type: 'file', file: source.file, pages: isPdfSource(source) ? source.pages.trim() : '' },
    );
    queue.mutate(
      { sources, extra: draft.extra, place: { courseId: place.courseId, topicId: place.topicId, options } },
      {
        onSuccess: () => showToast('Sınav sıraya alındı: ilerlemesini sağda izleyebilirsin.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  const submit = () => {
    if (draft.sources.length === 0) {
      showToast('Önce en az bir kaynak ekle.', 'danger');
      return;
    }
    const firstError = [...pageErrors.values()][0];
    if (firstError) {
      showToast(firstError, 'danger');
      return;
    }
    // Like the desktop app: a prompt edited but not saved is asked about first.
    if (prompt.dirty) {
      setUnsaved(true);
      return;
    }
    queueExam();
  };

  const setOptions = (next: AutomationOptions) => {
    setLocalOptions(next);
    saveSettings.mutate({ examOptions: next });
  };

  const pickedKeys = new Set(draft.sources.map((source) => source.key));

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="min-w-0 space-y-4">
        <Card
          className={cn('transition-colors', dragDepth > 0 && 'border-primary ring-3 ring-primary-muted')}
          onDragEnter={(event) => {
            if (!hasFiles(event)) return;
            event.preventDefault();
            setDragDepth((depth) => depth + 1);
          }}
          onDragOver={(event) => {
            if (!hasFiles(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(event) => hasFiles(event) && setDragDepth((depth) => Math.max(0, depth - 1))}
          onDrop={(event) => {
            if (!hasFiles(event)) return;
            event.preventDefault();
            setDragDepth(0);
            addFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <CardHeader
            icon={FileText}
            title="Kaynak dosyalar"
            description="Temiz notların, kütüphanedeki PDF’ler, bilgisayarındaki .pdf/.tex/.txt/.md — sürükle-bırak da olur."
            actions={
              draft.sources.length > 0 ? (
                <button type="button" onClick={() => draft.clear()} className="text-xs text-fg-muted hover:text-fg">
                  Temizle
                </button>
              ) : null
            }
          />
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
          {draft.sources.length === 0 ? (
            <div className="mx-4 mb-4 rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-fg-muted">
              Henüz kaynak yok. Aşağıdan ekle; sınav bu kaynaklardan yazılır.
            </div>
          ) : (
            <div className="mx-4 mb-4 overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-muted/60 text-xs tracking-wide text-fg-muted uppercase">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Dosya</th>
                    <th className="px-3 py-2 font-semibold">Tür</th>
                    <th className="hidden px-3 py-2 font-semibold sm:table-cell">Boyut</th>
                    <th className="px-3 py-2 font-semibold" title="Yalnızca PDF: örn. 51-80, 95 — boşsa tüm sayfalar">
                      Sayfa aralığı
                    </th>
                    <th className="w-10 px-2 py-2">
                      <span className="sr-only">Kaldır</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {draft.sources.map((source) => {
                    const error = pageErrors.get(source.key);
                    const pageCount = source.type === 'attachment' ? source.pageCount : null;
                    const large =
                      pageCount !== null && pageCount > LARGE_PDF_PAGES && source.type !== 'job' && !('pages' in source && source.pages.trim());
                    const note = source.type === 'job' ? noteById.get(source.id) : undefined;
                    const size =
                      source.type === 'file'
                        ? formatBytes(source.file.size)
                        : source.type === 'attachment'
                          ? [pageCount ? `${pageCount} sayfa` : null, source.sizeBytes ? formatBytes(source.sizeBytes) : null]
                              .filter(Boolean)
                              .join(' · ')
                          : note?.result?.pages
                            ? `${note.result.pages} sayfa`
                            : '—';
                    return (
                      <tr key={source.key} className="align-top">
                        <td className="max-w-[16rem] px-3 py-3">
                          <span className="flex items-center gap-2">
                            {source.type === 'job' ? (
                              <FileCode2 className="size-4 shrink-0 text-fg-muted" aria-hidden />
                            ) : (
                              <FileText className="size-4 shrink-0 text-fg-muted" aria-hidden />
                            )}
                            <span className="truncate font-medium text-fg" title={source.name}>
                              {source.name}
                            </span>
                          </span>
                          {source.type === 'job' && !note ? <span className="mt-0.5 block text-xs text-warning">Bu not artık yok</span> : null}
                          {source.type === 'file' ? (
                            <span className="mt-0.5 block text-xs text-fg-muted">bilgisayardan · bu ziyaret için</span>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <Badge tone={source.type === 'job' ? 'primary' : 'neutral'}>{kindOf(source)}</Badge>
                        </td>
                        <td className="hidden px-3 py-3 whitespace-nowrap text-fg-muted sm:table-cell">{size}</td>
                        <td className="px-3 py-2">
                          {isPdfSource(source) && source.type !== 'job' ? (
                            <>
                              <input
                                value={source.pages}
                                onChange={(event) => draft.setPages(source.key, event.target.value)}
                                placeholder="tümü"
                                aria-label={`${source.name}: sayfa aralığı`}
                                aria-invalid={error ? true : undefined}
                                className={cn(
                                  'h-8 w-28 rounded-md border bg-surface px-2 font-mono text-xs text-fg shadow-soft outline-none placeholder:font-sans placeholder:text-fg-muted focus-visible:border-primary',
                                  error ? 'border-danger' : 'border-border',
                                )}
                              />
                              {error ? <span className="mt-1 block max-w-[12rem] text-xs text-danger">{error}</span> : null}
                              {large ? (
                                <span className="mt-1 flex max-w-[14rem] items-start gap-1 text-xs text-warning">
                                  <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                                  {pageCount} sayfa: ilgili bölümün sayfalarını yaz (gönderilen metin 80.000 karakterle sınırlı).
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <span className="text-fg-muted">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <button
                            type="button"
                            onClick={() => draft.remove(source.key)}
                            aria-label={`${source.name} kaynağını kaldır`}
                            className="rounded p-1 text-fg-muted hover:bg-surface-hover hover:text-fg"
                          >
                            <X className="size-4" aria-hidden />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-2 px-4 pb-4">
            <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => setPicker('notes')}>
              Temiz notlarımdan
            </Button>
            <Button size="sm" variant="secondary" icon={FolderOpen} onClick={() => setPicker('library')}>
              Dosyalarımdan
            </Button>
            <Button size="sm" variant="secondary" icon={FileUp} onClick={() => inputRef.current?.click()}>
              Bilgisayardan
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader
            icon={NotebookPen}
            title="Bu isteğe özel mesaj"
            description="İsteğe bağlı. Yalnızca bu sınav için; sistem promptuyla çelişirse bu mesaj öncelikli olur (LaTeX derleme güvenliği kuralları hariç)."
          />
          <div className="px-4 pb-4">
            <TextArea
              label="Ek talimat"
              hideLabel
              rows={4}
              maxLength={4000}
              value={draft.extra}
              onChange={(event) => draft.setExtra(event.target.value)}
              placeholder="Örn: Sadece sınır işi ve politropik süreçlerden sor. 5. soru piston–silindir düzeneği üzerine olsun. Sayısal verileri SI biriminde ver."
            />
          </div>
        </Card>

        <Card>
          <CardHeader icon={Settings2} title="Çıktı ve seçenekler" />
          <div className="space-y-4 px-4 pb-4">
            <div>
              <p className="mb-2 text-xs font-medium text-fg">Sınav PDF’i Dosyalar’da nereye gitsin?</p>
              <DestinationPicker places={places} value={place} onChange={setDestination} />
            </div>
            <OptionSwitches options={options} onChange={setOptions} hint="Sınav başına bir model çağrısı daha." defaultModel={defaultModel} writes="sınavı" />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-muted/60 px-3 py-3 text-xs">
              <span className="text-fg-muted">
                Sınavlarda kullanılan: <strong className="font-semibold text-fg">{prompt.custom ? 'özel prompt' : 'varsayılan prompt'}</strong>
                {prompt.dirty ? <span className="ml-2 font-semibold text-warning">· kaydedilmemiş değişiklik var</span> : null}
              </span>
              <button type="button" onClick={onOpenPrompt} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                Sistem promptu
              </button>
            </div>
          </div>
        </Card>

        {waitReason ? (
          <Callout tone="warning" role="status">
            {waitReason}
          </Callout>
        ) : null}

        <Button size="lg" fullWidth icon={Play} loading={queue.isPending} disabled={draft.sources.length === 0} onClick={submit}>
          Sınav oluştur
        </Button>
      </div>

      <section className="min-w-0 space-y-3" aria-label="Sınavların">
        <h2 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Sınavların</h2>
        {loading ? (
          <div className="space-y-3" aria-busy>
            {[0, 1].map((index) => (
              <div key={index} className="h-24 animate-pulse rounded-xl bg-skeleton" />
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <EmptyState
            icon={NotebookPen}
            title="Henüz sınav yok"
            message="Kaynakları seçip “Sınav oluştur”a bas: sorular, puanlar ve cevap anahtarı tek PDF olarak Dosyalar’a gelir."
            className="rounded-xl border border-dashed border-border-strong py-12"
          />
        ) : (
          <ul className="space-y-3">
            {jobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                place={placeOf(job)}
                waitReason={job.status === 'queued' ? waitReason : null}
                onPreview={onPreview}
                onShowLogs={onShowLogs}
              />
            ))}
          </ul>
        )}
      </section>

      <SourcePickerDialog
        open={picker !== null}
        onClose={() => setPicker(null)}
        mode="exam"
        initialTab={picker ?? 'notes'}
        files={libraryFiles}
        notes={cleanNotes}
        noteOfFile={noteOfFile}
        pickedKeys={pickedKeys}
        onPick={({ files, notes }) => {
          const added = draft.add([
            ...notes.map((job): DraftSource => ({
              key: sourceKey({ type: 'job', id: job.id, name: job.title }),
              type: 'job',
              id: job.id,
              name: job.title,
            })),
            ...toDraftSources(files, noteOfFile),
          ]);
          if (added === 0) showToast('Seçtiklerin zaten listede.');
        }}
      />

      <Dialog
        open={unsaved}
        onClose={() => setUnsaved(false)}
        title="Kaydedilmemiş prompt"
        description="Sistem promptunda kaydedilmemiş değişiklikler var. Sınav hangi promptla yazılsın?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setUnsaved(false)}>
              İptal
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setUnsaved(false);
                queueExam();
              }}
            >
              Kayıtlı promptla devam et
            </Button>
            <Button
              data-autofocus
              onClick={() => {
                void prompt.save().then((saved) => {
                  setUnsaved(false);
                  if (saved) queueExam();
                });
              }}
            >
              Kaydet ve devam et
            </Button>
          </>
        }
      >
        <p className="text-sm text-fg-muted">“Kaydet ve devam et” promptu kaydeder; sonraki sınavlarda da o kullanılır.</p>
      </Dialog>
    </div>
  );
}
