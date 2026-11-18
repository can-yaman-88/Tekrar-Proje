import { isBoolean, localStore } from '@shared/lib/storage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { automationRepository, type ExamSourceInput, type NoteSourceInput, type QueuePlace } from '../data/automation.repository';
import { type AutomationJob, type AutomationLog, type AutomationSettings, isActive } from '../domain/automation';

export const automationKeys = {
  all: ['automation'] as const,
  overview: ['automation', 'overview'] as const,
  jobs: ['automation', 'jobs'] as const,
  settings: ['automation', 'settings'] as const,
};

/** Paired workers and whether they are online: asked every few seconds while the page is open. */
export function useAutomationOverview() {
  return useQuery({
    queryKey: automationKeys.overview,
    queryFn: () => automationRepository.overview(),
    refetchInterval: 5_000,
  });
}

/** Jobs, newest first; asked often while one waits or runs, rarely otherwise. */
export function useAutomationJobs() {
  return useQuery({
    queryKey: automationKeys.jobs,
    queryFn: () => automationRepository.jobs(),
    refetchInterval: (query) => ((query.state.data as AutomationJob[] | undefined)?.some(isActive) ? 1_500 : 8_000),
  });
}

const EXAM_ENABLED_KEY = 'tekrar.automation.exam-enabled';

/**
 * The exam maker's switch as this browser last saw it: what the page shows
 * until the settings arrive, so a student who turned it off does not see the
 * exam tabs flash in and out.
 */
export const rememberedExamEnabled = (): boolean => localStore.get(EXAM_ENABLED_KEY, true, isBoolean);

export function useAutomationSettings() {
  return useQuery({
    queryKey: automationKeys.settings,
    queryFn: async () => {
      const settings = await automationRepository.settings();
      localStore.set(EXAM_ENABLED_KEY, settings.examEnabled);
      return settings;
    },
    staleTime: 60_000,
  });
}

export function useSaveAutomationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...automationKeys.settings, 'save'],
    networkMode: 'always',
    mutationFn: (changes: Partial<AutomationSettings>) => automationRepository.saveSettings(changes),
    onMutate: async (changes) => {
      await queryClient.cancelQueries({ queryKey: automationKeys.settings });
      const before = queryClient.getQueryData<AutomationSettings>(automationKeys.settings);
      if (before) queryClient.setQueryData<AutomationSettings>(automationKeys.settings, { ...before, ...changes });
      if (changes.examEnabled !== undefined) localStore.set(EXAM_ENABLED_KEY, changes.examEnabled);
      return { before };
    },
    onError: (_error, _changes, context) => {
      if (context?.before) {
        queryClient.setQueryData(automationKeys.settings, context.before);
        localStore.set(EXAM_ENABLED_KEY, context.before.examEnabled);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: automationKeys.settings }),
  });
}

function useAutomationWrite<TVariables, TResult>(name: string, mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...automationKeys.all, name],
    networkMode: 'always',
    mutationFn,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: automationKeys.jobs }),
        queryClient.invalidateQueries({ queryKey: automationKeys.overview }),
      ]),
  });
}

export const useIssueWorker = () => useAutomationWrite('issue-worker', (label: string) => automationRepository.issueWorker(label));
export const useRevokeWorker = () => useAutomationWrite('revoke-worker', (id: string) => automationRepository.revokeWorker(id));
export const useCancelJob = () => useAutomationWrite('cancel', (id: string) => automationRepository.cancel(id));
export const useRetryJob = () => useAutomationWrite('retry', (id: string) => automationRepository.retry(id));
export const useRemoveJobs = () => useAutomationWrite('remove', (ids: readonly string[]) => automationRepository.remove(ids));
export const useQueuePrompt = () =>
  useAutomationWrite('queue-prompt', ({ current, request }: { current: string; request: string }) =>
    automationRepository.queuePrompt(current, request),
  );

/** One PDF to clean: a file from the computer (uploaded first) or a PDF of the library. */
export type NoteRequest = { file: File; title: string } | { attachmentId: string; title: string };

/**
 * Notes to clean, each its own job, in the order given. An upload whose job
 * could not be queued is removed again. Answers the queued job ids; the
 * first failure stops the rest and is thrown.
 */
export const useQueueNotes = () =>
  useAutomationWrite('queue-notes', async ({ requests, place }: { requests: readonly NoteRequest[]; place: Omit<QueuePlace, 'title'> }) => {
    const ids: string[] = [];
    for (const request of requests) {
      let input: NoteSourceInput;
      let uploaded: string | null = null;
      if ('file' in request) {
        uploaded = await automationRepository.uploadInput(request.file);
        input = { type: 'upload', path: uploaded, name: request.file.name };
      } else {
        input = { type: 'attachment', id: request.attachmentId };
      }
      try {
        ids.push(await automationRepository.queueNote(input, { ...place, title: request.title }));
      } catch (error) {
        if (uploaded) await automationRepository.discardInputs([uploaded]).catch(() => undefined);
        throw error;
      }
    }
    return ids;
  });

/** An exam source as the form holds it: a file from the computer is uploaded when the exam is asked for. */
export type ExamSourceRequest = ExamSourceInput | { type: 'file'; file: File; pages: string };

export const useQueueExam = () =>
  useAutomationWrite('queue-exam', async ({ sources, extra, place }: { sources: readonly ExamSourceRequest[]; extra: string; place: QueuePlace }) => {
    const uploaded: string[] = [];
    try {
      const ready: ExamSourceInput[] = [];
      for (const source of sources) {
        if (source.type === 'file') {
          const path = await automationRepository.uploadInput(source.file);
          uploaded.push(path);
          ready.push({ type: 'upload', path, name: source.file.name, pages: source.pages });
        } else ready.push(source);
      }
      return await automationRepository.queueExam(ready, extra, place);
    } catch (error) {
      await automationRepository.discardInputs(uploaded).catch(() => undefined);
      throw error;
    }
  });

// ----------------------------------------------------------------------------
// The console: the latest lines, then whatever comes after them, live.
// ----------------------------------------------------------------------------

/** Lines a console keeps; older ones are let go (they stay on the server, "Daha eski" brings them back). */
const MAX_LINES = 6000;
const TAIL_MS = 1_500;

export interface LogStream {
  lines: AutomationLog[];
  loading: boolean;
  error: unknown;
  /** True while there may be older lines on the server. */
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  refresh: () => void;
}

/**
 * A job's lines (or all of them): the latest page first, then polled for new
 * ones every second and a half while `live` and the tab is in front.
 */
export function useLogStream(jobId: string | null, { live = true, pageSize = 400 }: { live?: boolean; pageSize?: number } = {}): LogStream {
  const [lines, setLines] = useState<AutomationLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [generation, setGeneration] = useState(0);
  const lastId = useRef<number | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    let alive = true;
    busy.current = true;
    lastId.current = null;
    automationRepository
      .logs({ jobId, limit: pageSize })
      .then(
        (page) => {
          if (!alive) return;
          setLines(page);
          setHasOlder(page.length >= pageSize);
          lastId.current = page.at(-1)?.id ?? 0;
          setError(null);
        },
        (cause: unknown) => alive && setError(cause),
      )
      .finally(() => {
        busy.current = false;
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [jobId, pageSize, generation]);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    const tick = () => {
      if (busy.current || lastId.current === null || document.visibilityState !== 'visible') return;
      busy.current = true;
      automationRepository
        .logs({ jobId, after: lastId.current, limit: 500 })
        .then(
          (fresh) => {
            if (!alive || fresh.length === 0) return;
            lastId.current = fresh.at(-1)?.id ?? lastId.current;
            setLines((current) => {
              const seen = new Set(current.slice(-600).map((line) => line.id));
              const next = [...current, ...fresh.filter((line) => !seen.has(line.id))];
              return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
            });
            setError(null);
          },
          (cause: unknown) => alive && setError(cause),
        )
        .finally(() => {
          busy.current = false;
        });
    };
    const timer = window.setInterval(tick, TAIL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [jobId, live]);

  const loadOlder = useCallback(() => {
    const first = lines[0]?.id;
    if (first === undefined || loadingOlder) return;
    setLoadingOlder(true);
    automationRepository
      .logs({ jobId, before: first, limit: pageSize })
      .then(
        (older) => {
          setLines((current) => [...older, ...current]);
          setHasOlder(older.length >= pageSize);
        },
        (cause: unknown) => setError(cause),
      )
      .finally(() => setLoadingOlder(false));
  }, [jobId, lines, loadingOlder, pageSize]);

  const refresh = useCallback(() => {
    setLoading(true);
    setGeneration((value) => value + 1);
  }, []);

  return { lines, loading, error, hasOlder, loadingOlder, loadOlder, refresh };
}
