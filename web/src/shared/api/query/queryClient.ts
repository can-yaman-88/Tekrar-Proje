import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isDevBuild } from '../../config/app';
import { askForAiKey } from '../../lib/ai-key';
import { toAppError } from '../../lib/errors';
import { reportError } from '../telemetry';

const MAX_RETRIES = 3;

/**
 * One client for the whole app. Nothing is persisted to the browser: the
 * student's data stays on the server and in memory, so a shared or public
 * computer keeps none of it after the tab closes.
 */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      const appError = toAppError(error);
      if (isDevBuild() && appError.kind !== 'network') {
        console.warn(`[query] ${JSON.stringify(query.queryKey)} failed: ${appError.kind} — ${appError.message}`);
      }
      // Only the last failure is worth a report; retries come before it.
      reportError(error, { source: 'query', where: JSON.stringify(query.queryKey.slice(0, 2)) });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      const appError = toAppError(error);
      // Pressed on an account without a key: asked for here and now. Work nobody pressed stays quiet.
      if (appError.reason === 'missing_key') {
        if (mutation.meta?.background !== true) askForAiKey(appError.message);
        return;
      }
      reportError(error, { source: 'mutation', where: JSON.stringify(mutation.options.mutationKey ?? null) });
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: (failureCount, error) => toAppError(error).retryable && failureCount < MAX_RETRIES,
      retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 15_000),
    },
    mutations: {
      // Only transient server hiccups are worth a second try; a refused write is refused.
      retry: (failureCount, error) => toAppError(error).kind === 'server' && failureCount < 2,
      retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 10_000),
    },
  },
});
