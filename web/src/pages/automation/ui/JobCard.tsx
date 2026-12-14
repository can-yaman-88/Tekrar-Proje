import {
  agoLabel,
  type AutomationJob,
  automationRepository,
  clockLabel,
  durationLabel,
  elapsedSince,
  JOB_STATUS_LABEL,
  JOB_STATUS_TONE,
  progressShare,
  usageLabel,
  useCancelJob,
  useLogStream,
  useRemoveJobs,
  useRetryJob,
} from '@entities/automation';
import { EFFORT_LABEL } from '@features/llm-model';
import { filePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, buttonStyles, IconButton, Menu, MenuItem, MenuSeparator, ProgressBar } from '@shared/ui';
import {
  Ban,
  CircleCheck,
  CircleX,
  Clock,
  Eye,
  FileCode2,
  FileText,
  FolderInput,
  ListTree,
  LoaderCircle,
  MoreHorizontal,
  NotebookPen,
  RotateCcw,
  ScrollText,
  Square,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useNow } from '../model/useNow';
import { LogConsole } from './LogConsole';

const STATUS_ICON = {
  queued: { Icon: Clock, className: 'bg-surface-muted text-fg-muted' },
  running: { Icon: LoaderCircle, className: 'bg-primary-muted text-primary [&>svg]:animate-spin' },
  done: { Icon: CircleCheck, className: 'bg-success-muted text-success' },
  failed: { Icon: CircleX, className: 'bg-danger-muted text-danger' },
  canceled: { Icon: Ban, className: 'bg-surface-muted text-fg-subtle' },
} as const;

function clickDownload(url: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

const safeName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'dosya';

export interface JobCardProps {
  job: AutomationJob;
  /** "Termodinamik › Carnot çevrimi" — where the PDF goes in the library. */
  place: string;
  /** Why a queued job waits, when no worker can take it. */
  waitReason: string | null;
  onPreview: (attachmentId: string | null) => void;
  /** A cleaned note → the exam form, with it as a source. */
  onMakeExam?: (job: AutomationJob) => void;
  /** Opens the job's lines on the Loglar tab. */
  onShowLogs: (jobId: string) => void;
}

/**
 * One job: what it is, where it stands — a live step and clock while it
 * runs, what it built and cost once done, the reason when it failed — and
 * what can be done with it. Its own log opens right under it.
 */
export function JobCard({ job, place, waitReason, onPreview, onMakeExam, onShowLogs }: JobCardProps) {
  const [logsOpen, setLogsOpen] = useState(false);
  const navigate = useNavigate();
  const running = job.status === 'running';
  const now = useNow(running);
  const cancel = useCancelJob();
  const retry = useRetryJob();
  const remove = useRemoveJobs();
  const fail = (error: unknown) => showToast(describeError(error).message, 'danger');

  const status = STATUS_ICON[job.status];
  const result = job.kind === 'prompt' ? null : job.result;
  const share = running ? progressShare(job.progress) : null;
  const elapsed = running ? elapsedSince(job.startedAt, now) : null;
  const sources = job.kind === 'exam' && job.input ? job.input.sources.map((source) => source.name.replace(/\.(pdf|tex|txt|md)$/i, '')) : [];

  const download = async (path: string | null, extension: 'tex' | 'log') => {
    if (!path) return;
    try {
      clickDownload(await automationRepository.signedUrl(path, `${safeName(job.title)}.${extension}`));
    } catch (error) {
      fail(error);
    }
  };

  const onCancel = () =>
    cancel.mutate(job.id, {
      onSuccess: (state) => showToast(state === 'running' ? 'Durması istendi: bir sonraki adımında duracak.' : 'İş iptal edildi.'),
      onError: fail,
    });
  const onRetry = () => retry.mutate(job.id, { onSuccess: () => showToast('İş yeniden sıraya alındı.'), onError: fail });
  const onRemove = async () => {
    const confirmed = await confirmAction({
      title: 'İş silinsin mi?',
      message:
        job.status === 'done' && job.outputAttachmentId
          ? 'İş, logları ve LaTeX kaynağı silinir. Dosyalar’daki PDF kalır.'
          : 'İş, logları ve yüklediğin kaynak dosyalar silinir.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (confirmed) remove.mutate([job.id], { onError: fail });
  };

  const meta = [
    job.kind !== 'prompt' ? place : null,
    job.kind === 'note' && result?.sourcePages ? `${result.sourcePages} sayfa el yazısı` : null,
    job.kind === 'exam' && sources.length > 0 ? `${sources.length} kaynak: ${sources.slice(0, 3).join(', ')}${sources.length > 3 ? '…' : ''}` : null,
    job.source === 'folder' ? 'watch_folder’dan' : null,
    job.attempts > 1 ? `${job.attempts}. deneme` : null,
  ].filter(Boolean);

  return (
    <li className="@container overflow-hidden rounded-xl border border-border bg-surface shadow-soft">
      <div className="flex flex-col gap-3 p-4 @xl:flex-row">
        <div className="flex min-w-0 flex-1 gap-3">
          <span className={cn('mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg', status.className)} aria-hidden>
            <status.Icon className="size-[18px]" />
          </span>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="min-w-0 truncate text-[15px] font-semibold text-fg" title={job.title}>
                {job.title}
              </h3>
              <Badge tone={JOB_STATUS_TONE[job.status]}>{job.cancelRequested && running ? 'Durduruluyor' : JOB_STATUS_LABEL[job.status]}</Badge>
              {job.status === 'done' && result ? (
                result.clean ? (
                  <Badge tone="success">hatasız derlendi</Badge>
                ) : (
                  <Badge tone="warning" title={result.firstErrors.join('\n')}>
                    {result.errors} LaTeX hatasıyla derlendi
                  </Badge>
                )
              ) : null}
              {job.options.validate ? <Badge>ikinci AI kontrolü</Badge> : null}
              {job.options.model ? <Badge title={job.options.model}>{job.options.model.split('/').pop()}</Badge> : null}
              {job.options.effort ? <Badge>düşünme: {EFFORT_LABEL[job.options.effort]}</Badge> : null}
            </div>
            <p className="text-xs text-fg-muted">
              {meta.join(' · ')}
              {meta.length > 0 ? ' · ' : ''}
              <time dateTime={job.createdAt} title={new Date(job.createdAt).toLocaleString('tr-TR')}>
                {agoLabel(Math.max(0, (now - Date.parse(job.createdAt)) / 1000))}
              </time>
            </p>

            {running ? (
              <div className="space-y-1.5 pt-1">
                <ProgressBar value={share ?? 0.04} label="İşin ilerlemesi" className={share === null ? 'opacity-60' : undefined} />
                <p className="flex items-center justify-between gap-3 text-[13px] text-fg-muted">
                  <span className="min-w-0 truncate">
                    {job.progress?.step && job.progress.total ? (
                      <span className="mr-1.5 font-mono text-xs text-primary">
                        {job.progress.step}/{job.progress.total}
                      </span>
                    ) : null}
                    {job.progress?.label || 'Başlıyor…'}
                  </span>
                  {elapsed !== null ? <span className="shrink-0 font-mono text-xs tabular-nums">{clockLabel(elapsed)}</span> : null}
                </p>
              </div>
            ) : null}
            {job.status === 'queued' ? (
              <p className={cn('text-[13px]', waitReason ? 'text-warning' : 'text-fg-muted')}>
                {waitReason ?? 'Sırada: çalıştırıcı birazdan alacak.'}
              </p>
            ) : null}
            {job.status === 'failed' && job.error ? <p className="text-[13px] break-words text-danger">{job.error}</p> : null}
            {job.status === 'done' && result ? (
              <p className="text-[13px] text-fg-muted">
                {[
                  result.pages ? `${result.pages} sayfa PDF` : null,
                  job.kind === 'exam' && result.structure
                    ? `${result.structure.questions} soru · ${result.structure.totalPoints} puan${
                        Object.keys(result.structure.distribution).length > 0
                          ? ` (${Object.entries(result.structure.distribution)
                              .map(([level, count]) => `${count} ${level}`)
                              .join(', ')})`
                          : ''
                      }`
                    : null,
                  durationLabel(result.elapsedMs),
                  usageLabel(result.usage),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 pl-12 @xl:items-start @xl:pl-0">
          {job.status === 'done' && job.outputAttachmentId ? (
            <Button size="sm" icon={Eye} onClick={() => onPreview(job.outputAttachmentId)}>
              Önizle
            </Button>
          ) : null}
          {job.status === 'queued' || running ? (
            <Button
              size="sm"
              variant="secondary"
              icon={running ? Square : Ban}
              onClick={onCancel}
              loading={cancel.isPending}
              disabled={job.cancelRequested}
            >
              {running ? (job.cancelRequested ? 'Durduruluyor' : 'Durdur') : 'İptal'}
            </Button>
          ) : null}
          {job.status === 'failed' || job.status === 'canceled' ? (
            <Button size="sm" variant="secondary" icon={RotateCcw} onClick={onRetry} loading={retry.isPending}>
              Tekrar dene
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-1 @xl:ml-0">
            <IconButton
              icon={ScrollText}
              label={logsOpen ? 'Logu gizle' : 'Logu göster'}
              active={logsOpen}
              size="sm"
              onClick={() => setLogsOpen((open) => !open)}
            />
            <Menu
              label="İş eylemleri"
              trigger={(props) => (
                <button type="button" {...props} aria-label="Diğer eylemler" className={cn(buttonStyles({ variant: 'ghost', size: 'sm' }), 'px-2')}>
                  <MoreHorizontal className="size-4" aria-hidden />
                </button>
              )}
            >
              {job.status === 'done' && job.outputAttachmentId ? (
                <>
                  <MenuItem icon={Eye} onSelect={() => onPreview(job.outputAttachmentId)}>
                    PDF’i önizle
                  </MenuItem>
                  <MenuItem icon={FolderInput} onSelect={() => job.outputAttachmentId && void navigate(filePath(job.outputAttachmentId))}>
                    Dosya sayfası
                  </MenuItem>
                </>
              ) : null}
              {job.kind === 'note' && job.status === 'done' && job.outputTexPath && onMakeExam ? (
                <MenuItem icon={NotebookPen} onSelect={() => onMakeExam(job)}>
                  Bu nottan sınav hazırla
                </MenuItem>
              ) : null}
              {job.outputTexPath ? (
                <MenuItem icon={FileCode2} onSelect={() => void download(job.outputTexPath, 'tex')}>
                  LaTeX kaynağını indir (.tex)
                </MenuItem>
              ) : null}
              {job.outputLogPath ? (
                <MenuItem icon={FileText} onSelect={() => void download(job.outputLogPath, 'log')}>
                  Derleme logunu indir
                </MenuItem>
              ) : null}
              <MenuItem icon={ListTree} onSelect={() => onShowLogs(job.id)}>
                Loglar sekmesinde aç
              </MenuItem>
              {!running ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={Trash2} tone="danger" onSelect={() => void onRemove()}>
                    Sil
                  </MenuItem>
                </>
              ) : null}
            </Menu>
          </div>
        </div>
      </div>

      {logsOpen ? <JobLog jobId={job.id} live={running || job.status === 'queued'} /> : null}
    </li>
  );
}

function JobLog({ jobId, live }: { jobId: string; live: boolean }) {
  const stream = useLogStream(jobId, { live, pageSize: 600 });
  return (
    <div className="border-t border-border bg-surface-muted/40 p-3">
      <LogConsole
        compact
        label="İşin logu"
        lines={stream.lines}
        loading={stream.loading}
        hasOlder={stream.hasOlder}
        loadingOlder={stream.loadingOlder}
        onLoadOlder={stream.loadOlder}
        emptyText="Bu işin henüz logu yok: çalıştırıcı alınca burada akar."
        className="h-72"
      />
    </div>
  );
}
