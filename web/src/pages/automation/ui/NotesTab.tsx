import { formatBytes, type LibraryFile, type LibraryPlaces } from '@entities/attachment';
import {
  type AutomationJob,
  type AutomationOptions,
  DEFAULT_OPTIONS,
  isActive,
  MAX_INPUT_BYTES,
  type NoteJob,
  stripExtension,
  useQueueNotes,
  useSaveAutomationSettings,
} from '@entities/automation';
import { type Destination, DestinationPicker, GENERAL } from '@features/file-library';
import { EffortPicker, ModelPicker } from '@features/llm-model';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, Card, EmptyState, Switch, ToggleChip } from '@shared/ui';
import { FileText, FileUp, FolderOpen, Sparkles, Upload, WandSparkles, X } from 'lucide-react';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { JobCard } from './JobCard';
import { SourcePickerDialog } from './SourcePickerDialog';

/** A PDF picked to clean, before it goes. */
type Staged = { key: string; kind: 'file'; file: File; title: string } | { key: string; kind: 'attachment'; file: LibraryFile; title: string };

type Filter = 'all' | 'active' | 'done' | 'failed';

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

export function OptionSwitches({
  options,
  onChange,
  hint,
  defaultModel,
  writes,
}: {
  options: AutomationOptions;
  onChange: (options: AutomationOptions) => void;
  hint: string;
  /** The worker's .env model, used when none is chosen. */
  defaultModel: string | null;
  /** What the model writes: "notu", "sınavı". */
  writes: string;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">Model ve düşünme seviyesi</p>
          <p className="text-xs text-fg-muted">
            {`Bu seçim ${writes} yazan modeli belirler; ikinci kontrol ve onarım çalıştırıcının kendi modeliyle yapılır. Varsayılan, çalıştırıcının .env dosyasındaki modeldir.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ModelPicker
            value={options.model}
            onChange={(model) => onChange({ ...options, model })}
            fallback={defaultModel}
            fallbackLabel="çalıştırıcının"
            title={`${writes.charAt(0).toLocaleUpperCase('tr')}${writes.slice(1)} yazan model`}
          />
          <EffortPicker
            model={options.model ?? defaultModel}
            value={options.effort}
            onChange={(effort) => onChange({ ...options, effort })}
            inherited={null}
            resetLabel="Modelin varsayılanına dön"
            note="Yalnızca not otomasyonu için; Asistan’ın seviyesini değiştirmez."
            title="Modelin ne kadar düşüneceği"
          />
        </div>
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">İkinci AI kontrolü</p>
          <p className="text-xs text-fg-muted">Derlemeden önce LaTeX’i ikinci bir modelle ayrıca doğrula. {hint}</p>
        </div>
        <Switch checked={options.validate} onChange={(validate) => onChange({ ...options, validate })} label="İkinci AI kontrolü" />
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">Derleme hata verirse AI ile onar</p>
          <p className="text-xs text-fg-muted">
            Derleyicinin hataları ikinci modele gönderilip belge onarılır; yine olmazsa hatalarla da olsa en iyi PDF tutulur.
          </p>
        </div>
        <Switch checked={options.repair} onChange={(repair) => onChange({ ...options, repair })} label="AI onarımı" />
      </div>
    </div>
  );
}

export interface NotesTabProps {
  jobs: readonly NoteJob[];
  loading: boolean;
  places: LibraryPlaces | undefined;
  libraryFiles: readonly LibraryFile[];
  savedOptions: AutomationOptions | undefined;
  /** The worker's .env note model, for "Varsayılan". */
  defaultModel: string | null;
  waitReason: string | null;
  placeOf: (job: AutomationJob) => string;
  /** A library PDF handed over from its file page, to clean. */
  handoff: string | null;
  onHandoffTaken: () => void;
  onPreview: (attachmentId: string | null) => void;
  /** Left out while the exam maker is switched off. */
  onMakeExam?: (job: AutomationJob) => void;
  onShowLogs: (jobId: string) => void;
}

/**
 * "Temize çek": handwritten PDFs in, clean LaTeX notes out — main.py's
 * watch_folder, on the site. Each PDF becomes its own job; the PDF it makes
 * lands in the library where the student said.
 */
export function NotesTab({
  jobs,
  loading,
  places,
  libraryFiles,
  savedOptions,
  defaultModel,
  waitReason,
  placeOf,
  handoff,
  onHandoffTaken,
  onPreview,
  onMakeExam,
  onShowLogs,
}: NotesTabProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [destination, setDestination] = useState<Destination>(GENERAL);
  const [localOptions, setLocalOptions] = useState<AutomationOptions | null>(null);
  const [picker, setPicker] = useState(false);
  const [dragDepth, setDragDepth] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const queue = useQueueNotes();
  const saveSettings = useSaveAutomationSettings();
  const options = localOptions ?? savedOptions ?? DEFAULT_OPTIONS;

  const setOptions = (next: AutomationOptions) => {
    setLocalOptions(next);
    saveSettings.mutate({ noteOptions: next });
  };

  const stageFiles = (files: readonly File[]) => {
    const rejected: string[] = [];
    const fresh: Staged[] = [];
    for (const file of files) {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') rejected.push(`${file.name}: yalnızca PDF`);
      else if (file.size > MAX_INPUT_BYTES) rejected.push(`${file.name}: 50 MB’tan büyük`);
      else fresh.push({ key: `file:${file.name}:${file.size}:${file.lastModified}`, kind: 'file', file, title: stripExtension(file.name) });
    }
    setStaged((current) => [...current, ...fresh.filter((item) => !current.some((other) => other.key === item.key))]);
    if (rejected.length > 0) showToast(rejected.join(' · '), 'danger');
  };

  const stageLibrary = (files: readonly LibraryFile[]) => {
    setStaged((current) => [
      ...current,
      ...files
        .map((file): Staged => ({ key: `attachment:${file.id}`, kind: 'attachment', file, title: file.title }))
        .filter((item) => !current.some((other) => other.key === item.key)),
    ]);
    const first = files[0];
    if (first && staged.length === 0) setDestination({ courseId: first.courseId, topicId: first.topicId });
  };

  // "Temize çek" on a file's page: that PDF, put where it already sits.
  const library = useMemo(() => new Map(libraryFiles.map((file) => [file.id, file])), [libraryFiles]);
  const [takenHandoff, setTakenHandoff] = useState<string | null>(null);
  const handed = handoff ? library.get(handoff) : undefined;
  if (handed && handoff !== takenHandoff) {
    setTakenHandoff(handoff);
    setStaged((current) =>
      current.some((item) => item.key === `attachment:${handed.id}`)
        ? current
        : [...current, { key: `attachment:${handed.id}`, kind: 'attachment', file: handed, title: handed.title }],
    );
    setDestination({ courseId: handed.courseId, topicId: handed.topicId });
  } else if (!handoff && takenHandoff) {
    setTakenHandoff(null);
  }
  useEffect(() => {
    if (takenHandoff) onHandoffTaken();
  }, [takenHandoff, onHandoffTaken]);

  const submit = () => {
    if (staged.length === 0) return;
    queue.mutate(
      {
        requests: staged.map((item) =>
          item.kind === 'file' ? { file: item.file, title: item.title.trim() } : { attachmentId: item.file.id, title: item.title.trim() },
        ),
        place: { courseId: destination.courseId, topicId: destination.topicId, options },
      },
      {
        onSuccess: (ids) => {
          setStaged([]);
          showToast(ids.length === 1 ? 'Not sıraya alındı.' : `${ids.length} not sıraya alındı.`, 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  const counts = {
    all: jobs.length,
    active: jobs.filter(isActive).length,
    done: jobs.filter((job) => job.status === 'done').length,
    failed: jobs.filter((job) => job.status === 'failed').length,
  };
  const shown = jobs.filter((job) =>
    filter === 'all' ? true : filter === 'active' ? isActive(job) : filter === 'done' ? job.status === 'done' : job.status === 'failed',
  );

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card
          className={cn('relative overflow-hidden transition-colors', dragDepth > 0 && 'border-primary ring-3 ring-primary-muted')}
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
            stageFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              stageFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="group flex w-full flex-col items-center gap-3 border-b border-dashed border-border-strong bg-gradient-to-b from-primary-muted/50 to-transparent px-6 py-8 text-center hover:from-primary-muted"
          >
            <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-surface text-primary shadow-raised transition-transform group-hover:-translate-y-0.5">
              <Upload className="size-6" aria-hidden />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-fg">El yazısı notlarını bırak ya da seç</span>
              <span className="mt-1 block text-[13px] text-fg-muted">PDF · birden fazla olabilir · her biri en fazla 50 MB</span>
            </span>
          </button>
          <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3">
            <Button size="sm" variant="secondary" icon={FileUp} onClick={() => inputRef.current?.click()}>
              Bilgisayardan / telefondan
            </Button>
            <Button size="sm" variant="secondary" icon={FolderOpen} onClick={() => setPicker(true)}>
              Dosyalarımdan
            </Button>
          </div>
        </Card>

        {staged.length > 0 ? (
          <Card>
            <div className="flex items-center justify-between px-4 pt-4">
              <h2 className="text-[13px] font-semibold tracking-wide text-fg-muted uppercase">Temize çekilecek · {staged.length}</h2>
              <button type="button" onClick={() => setStaged([])} className="text-xs text-fg-muted hover:text-fg">
                Hepsini çıkar
              </button>
            </div>
            <ul className="space-y-2 p-4">
              {staged.map((item) => (
                <li key={item.key} className="flex items-center gap-2 rounded-lg border border-border bg-surface-muted/40 px-2.5 py-2">
                  <FileText className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <input
                      value={item.title}
                      onChange={(event) =>
                        setStaged((current) => current.map((other) => (other.key === item.key ? { ...other, title: event.target.value } : other)))
                      }
                      aria-label="Temiz notun adı"
                      maxLength={200}
                      className="w-full rounded bg-transparent text-sm font-medium text-fg outline-none focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-primary-muted"
                    />
                    <p className="truncate text-[11px] text-fg-muted">
                      {item.kind === 'file'
                        ? `${item.file.name} · ${formatBytes(item.file.size)}`
                        : `Kütüphaneden · ${[item.file.courseName, item.file.topicTitle].filter(Boolean).join(' › ') || 'Genel'}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStaged((current) => current.filter((other) => other.key !== item.key))}
                    aria-label={`${item.title} listeden çıkar`}
                    className="rounded p-1 text-fg-subtle hover:bg-surface-hover hover:text-fg"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card>
          <div className="space-y-4 p-4">
            <div>
              <h2 className="mb-2 text-[13px] font-semibold tracking-wide text-fg-muted uppercase">Temiz not nereye gitsin?</h2>
              <DestinationPicker places={places} value={destination} onChange={setDestination} />
            </div>
            <OptionSwitches options={options} onChange={setOptions} hint="Her not için bir model çağrısı daha." defaultModel={defaultModel} writes="notu" />
          </div>
        </Card>

        {waitReason ? (
          <Callout tone="warning" role="status">
            {waitReason}
          </Callout>
        ) : null}

        <Button size="lg" fullWidth icon={WandSparkles} disabled={staged.length === 0} loading={queue.isPending} onClick={submit}>
          {staged.length > 1 ? `${staged.length} notu temize çek` : 'Temize çek'}
        </Button>
        <p className="text-center text-xs text-fg-muted">
          PDF sayfa sayfa görüntüye çevrilir, model LaTeX not yazar, LaTeX derlenir (gerekirse AI onarır). Bitince el yazısı yükleme silinir, temiz
          PDF Dosyalar’a gelir.
        </p>
      </div>

      <section className="min-w-0 space-y-3" aria-label="Notların">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold tracking-wide text-fg-muted uppercase">Notların</h2>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Duruma göre">
            {(
              [
                ['all', 'Tümü'],
                ['active', 'Sürenler'],
                ['done', 'Hazır'],
                ['failed', 'Başarısız'],
              ] as const
            ).map(([value, label]) =>
              value === 'all' || counts[value] > 0 || filter === value ? (
                <ToggleChip key={value} selected={filter === value} count={counts[value]} onClick={() => setFilter(value)}>
                  {label}
                </ToggleChip>
              ) : null,
            )}
          </div>
        </div>
        {loading ? (
          <div className="space-y-3" aria-busy>
            {[0, 1, 2].map((index) => (
              <div key={index} className="h-24 animate-pulse rounded-xl bg-skeleton" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title={jobs.length === 0 ? 'Henüz temize çekilmiş not yok' : 'Bu filtrede not yok'}
            message={
              jobs.length === 0
                ? 'Soldan bir el yazısı PDF bırak. Çalıştırıcı onu alır, birkaç dakikada temiz LaTeX notu olarak Dosyalar’a koyar; ilerlemesini burada canlı izlersin.'
                : 'Başka bir filtre seç.'
            }
            className="rounded-xl border border-dashed border-border-strong py-12"
          />
        ) : (
          <ul className="space-y-3">
            {shown.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                place={placeOf(job)}
                waitReason={job.status === 'queued' ? waitReason : null}
                onPreview={onPreview}
                onMakeExam={onMakeExam}
                onShowLogs={onShowLogs}
              />
            ))}
          </ul>
        )}
      </section>

      <SourcePickerDialog
        open={picker}
        onClose={() => setPicker(false)}
        mode="note"
        files={libraryFiles}
        pickedKeys={new Set(staged.map((item) => item.key))}
        onPick={({ files }) => stageLibrary(files)}
      />
    </div>
  );
}
