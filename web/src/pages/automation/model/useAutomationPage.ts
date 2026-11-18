import { attachmentKeys, useFileLibrary, useLibraryPlaces, type LibraryFile } from '@entities/attachment';
import {
  automationKeys,
  type AutomationJob,
  type AutomationJobKind,
  type AutomationWorker,
  type ExamJob,
  isOnline,
  JOB_KIND_LABEL,
  type NoteJob,
  type PromptJob,
  runnableKinds,
  useAutomationJobs,
  useAutomationOverview,
  useAutomationSettings,
} from '@entities/automation';
import { useLibraryActions } from '@features/file-library';
import { type AutomationTab, filePath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

const TABS: readonly AutomationTab[] = ['notes', 'exam', 'prompt', 'logs'];
const isTab = (value: string | null): value is AutomationTab => value !== null && (TABS as readonly string[]).includes(value);

/**
 * Tells the student when a job ends while the page is open — and refreshes
 * the library, where the PDF just landed.
 */
function useJobEndings(jobs: readonly AutomationJob[] | undefined, onPromptDone: (job: PromptJob) => void) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const seen = useRef<Map<string, AutomationJob['status']> | null>(null);
  const promptDone = useRef(onPromptDone);
  useEffect(() => {
    promptDone.current = onPromptDone;
  }, [onPromptDone]);

  useEffect(() => {
    if (!jobs) return;
    const before = seen.current;
    seen.current = new Map(jobs.map((job) => [job.id, job.status]));
    if (!before) return;
    let filed = false;
    let moved = false;
    for (const job of jobs) {
      const was = before.get(job.id);
      if (was !== undefined && was !== job.status) moved = true;
      if (was === undefined || was === job.status || (was !== 'running' && was !== 'queued')) continue;
      if (job.status === 'done') {
        if (job.kind === 'prompt') {
          promptDone.current(job);
          continue;
        }
        filed = true;
        const attachmentId = job.outputAttachmentId;
        showToast(
          job.kind === 'note' ? `Not temize çekildi: ${job.title}` : `Sınav hazır: ${job.title}`,
          'success',
          attachmentId ? { label: 'Aç', onClick: () => void navigate(filePath(attachmentId)) } : undefined,
        );
      } else if (job.status === 'failed') {
        showToast(`${JOB_KIND_LABEL[job.kind]} başarısız: ${job.title}`, 'danger');
      }
    }
    if (filed) void queryClient.invalidateQueries({ queryKey: attachmentKeys.all });
    if (moved) void queryClient.invalidateQueries({ queryKey: automationKeys.overview });
  }, [jobs, navigate, queryClient]);
}

/** The page's data and the state its tabs share. */
export function useAutomationPage(options: { onPromptDone: (job: PromptJob) => void }) {
  const [params, setParams] = useSearchParams();
  const tab: AutomationTab = isTab(params.get('tab')) ? (params.get('tab') as AutomationTab) : 'notes';
  const setTab = useCallback(
    (next: AutomationTab, extra: Record<string, string> = {}) =>
      setParams(
        () => {
          const query = new URLSearchParams(extra);
          if (next !== 'notes') query.set('tab', next);
          return query;
        },
        { replace: false },
      ),
    [setParams],
  );
  /** A library PDF handed over from its file page ("Temize çek" / "Sınav hazırla"), once. */
  const handoff = useMemo(() => ({ clean: params.get('clean'), source: params.get('source'), job: params.get('job') }), [params]);
  const clearHandoff = useCallback(
    (key: 'clean' | 'source') =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(key);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const overview = useAutomationOverview();
  const jobsQuery = useAutomationJobs();
  const settings = useAutomationSettings();
  const today = useToday();
  const places = useLibraryPlaces(today);
  const library = useFileLibrary();
  const actions = useLibraryActions({ folder: { kind: 'root' }, places: places.data });

  useJobEndings(jobsQuery.data, options.onPromptDone);

  const jobs = useMemo(() => jobsQuery.data ?? [], [jobsQuery.data]);
  const noteJobs = useMemo(() => jobs.filter((job): job is NoteJob => job.kind === 'note'), [jobs]);
  const examJobs = useMemo(() => jobs.filter((job): job is ExamJob => job.kind === 'exam'), [jobs]);
  const promptJobs = useMemo(() => jobs.filter((job): job is PromptJob => job.kind === 'prompt'), [jobs]);
  const jobTitles = useMemo(() => new Map(jobs.map((job) => [job.id, job.title])), [jobs]);

  const workers: AutomationWorker[] = useMemo(() => overview.data?.workers ?? [], [overview.data]);
  const runnable = useMemo(() => runnableKinds(workers), [workers]);
  const online = workers.some(isOnline);
  /** Why a job of this kind would wait: no worker on, or none that can run it. */
  const waitReason = useCallback(
    (kind: AutomationJobKind): string | null => {
      if (overview.isPending) return null;
      if (workers.length === 0) return 'Henüz bağlı bir çalıştırıcı yok: iş sırada bekler. Üstten “Çalıştırıcı bağla”ya bas.';
      if (!online) return 'Çalıştırıcı şu an kapalı: iş sırada bekler, sync.py açılınca yapılır.';
      if (!runnable.has(kind)) return 'Açık çalıştırıcı bu işi yapamıyor (eksikleri çalıştırıcı kartında). İş sırada bekler.';
      return null;
    },
    [online, overview.isPending, runnable, workers.length],
  );

  const libraryFiles = useMemo(() => library.data ?? [], [library.data]);
  const fileById = useMemo(() => new Map(libraryFiles.map((file) => [file.id, file])), [libraryFiles]);
  const openFile = useCallback(
    (attachmentId: string | null) => {
      const file = attachmentId ? fileById.get(attachmentId) : undefined;
      if (file) actions.open(file);
      else showToast('PDF kütüphanede bulunamadı (silinmiş olabilir).', 'danger');
    },
    [actions, fileById],
  );

  const error = jobsQuery.error ?? overview.error;
  return {
    tab,
    setTab,
    handoff,
    clearHandoff,
    overview,
    workers,
    online,
    runnable,
    waitReason,
    jobs,
    jobsLoading: jobsQuery.isPending,
    noteJobs,
    examJobs,
    promptJobs,
    jobTitles,
    settings,
    places: places.data,
    libraryFiles,
    fileById,
    openFile,
    libraryActions: actions,
    error: error ? describeError(error) : null,
    retry: () => {
      void jobsQuery.refetch();
      void overview.refetch();
    },
  };
}

export type AutomationPageModel = ReturnType<typeof useAutomationPage>;
export type { LibraryFile };
