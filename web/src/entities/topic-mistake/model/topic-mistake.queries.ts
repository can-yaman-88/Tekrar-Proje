import { type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { topicMistakeRepository } from '../data/topic-mistake.repository';
import { normalizeCorrection, normalizeMistake, type TopicMistake, type TopicMistakeWithContext } from '../domain/topic-mistake';

export const topicMistakeKeys = {
  all: ['topic-mistakes'] as const,
  book: (includeResolved: boolean) => ['topic-mistakes', 'book', includeResolved] as const,
  forTopic: (topicId: string) => ['topic-mistakes', 'topic', topicId] as const,
  topicHistory: (topicId: string) => ['topic-mistakes', 'topic-history', topicId] as const,
  forTopics: (topicIds: readonly string[]) => ['topic-mistakes', 'topics', [...topicIds].sort().join(',')] as const,
};

/** Every entry, for the notebook tab. */
export function useMistakeBook(includeResolved: boolean) {
  return useQuery({
    queryKey: topicMistakeKeys.book(includeResolved),
    queryFn: () => topicMistakeRepository.listAll(includeResolved),
  });
}

/** Open entries of one topic: what to read before meeting it again. */
export function useTopicMistakes(topicId: string | null) {
  return useQuery({
    queryKey: topicMistakeKeys.forTopic(topicId ?? 'none'),
    queryFn: () => topicMistakeRepository.listForTopic(topicId ?? ''),
    enabled: topicId !== null,
  });
}

/** Open and resolved entries of one topic, for the topic's own screen. */
export function useTopicMistakeHistory(topicId: string) {
  return useQuery({
    queryKey: topicMistakeKeys.topicHistory(topicId),
    queryFn: () => topicMistakeRepository.listForTopic(topicId, true),
  });
}

export function useTopicMistakesFor(topicIds: readonly string[]) {
  return useQuery({
    queryKey: topicMistakeKeys.forTopics(topicIds),
    queryFn: () => topicMistakeRepository.listForTopics(topicIds),
    enabled: topicIds.length > 0,
  });
}

export interface ResolveMistakeVariables {
  mistakeId: string;
  at: string;
}
export interface UpdateMistakeVariables {
  mistakeId: string;
  body: string;
  concept: string | null;
}
export interface CorrectionVariables {
  mistakeId: string;
  /** Empty takes the correction away. */
  text: string;
}
export interface AddMistakeVariables {
  id: string;
  topicId: string;
  body: string;
  concept: string | null;
}

export const topicMistakeMutationKeys = {
  resolve: ['topic-mistakes', 'resolve'] as const,
  reopen: ['topic-mistakes', 'reopen'] as const,
  remove: ['topic-mistakes', 'remove'] as const,
  update: ['topic-mistakes', 'update'] as const,
  add: ['topic-mistakes', 'add'] as const,
  correction: ['topic-mistakes', 'correction'] as const,
  removeMany: ['topic-mistakes', 'remove-many'] as const,
};

/** Writes to the book reach the server in the order they were made. */
export const TOPIC_MISTAKE_SCOPE = { id: 'topic-mistakes' } as const;


export const runResolveMistake = ({ mistakeId, at }: ResolveMistakeVariables) =>
  topicMistakeRepository.resolve(mistakeId, at);
export const runReopenMistake = (mistakeId: string) => topicMistakeRepository.reopen(mistakeId);
export const runDeleteMistake = (mistakeId: string) => topicMistakeRepository.remove(mistakeId);
export const runUpdateMistake = ({ mistakeId, body, concept }: UpdateMistakeVariables) =>
  topicMistakeRepository.update(mistakeId, body, concept);
export const runAddMistake = ({ id, topicId, body, concept }: AddMistakeVariables) =>
  topicMistakeRepository.add(id, topicId, body, concept);
export const runSetCorrection = ({ mistakeId, text }: CorrectionVariables) => topicMistakeRepository.setCorrection(mistakeId, text);
export const runRemoveMistakes = (mistakeIds: readonly string[]) => topicMistakeRepository.removeMany(mistakeIds);

type CachedList = TopicMistake[] | TopicMistakeWithContext[];
type Snapshot = [QueryKey, CachedList | undefined][];

function holdsOpenOnly(key: QueryKey): boolean {
  const [, kind, arg] = key;
  return kind === 'topic' || kind === 'topics' || (kind === 'book' && arg === false);
}

function covers(key: QueryKey, topicId: string): boolean {
  const [, kind, arg] = key;
  if (kind === 'book') return true;
  if (kind === 'topic' || kind === 'topic-history') return arg === topicId;
  if (kind === 'topics') return typeof arg === 'string' && arg.split(',').includes(topicId);
  return false;
}

function useOptimisticBook<TVariables>(
  mutationKey: readonly unknown[],
  mutationFn: (variables: TVariables) => Promise<void>,
  apply: (list: CachedList, key: QueryKey, variables: TVariables) => CachedList,
) {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, TVariables, { snapshot: Snapshot }>({
    mutationKey,

    scope: TOPIC_MISTAKE_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: topicMistakeKeys.all });
      const snapshot = queryClient.getQueriesData<CachedList>({ queryKey: topicMistakeKeys.all });
      for (const [key, list] of snapshot) {
        if (list) queryClient.setQueryData<CachedList>(key, apply(list, key, variables));
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      for (const [key, list] of context?.snapshot ?? []) queryClient.setQueryData(key, list);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: topicMistakeKeys.all }),
  });
}

const mapList = (list: CachedList, fn: (entry: TopicMistake) => TopicMistake | null): CachedList =>
  (list as TopicMistake[]).flatMap((entry) => {
    const next = fn(entry);
    return next === null ? [] : [next];
  }) as CachedList;

export const useResolveMistake = () =>
  useOptimisticBook(topicMistakeMutationKeys.resolve, runResolveMistake, (list, key, { mistakeId, at }) =>
    mapList(list, (entry) =>
      entry.id !== mistakeId ? entry : holdsOpenOnly(key) ? null : { ...entry, resolvedAt: at },
    ),
  );

export const useReopenMistake = () =>
  useOptimisticBook(topicMistakeMutationKeys.reopen, runReopenMistake, (list, _key, mistakeId) =>
    mapList(list, (entry) => (entry.id === mistakeId ? { ...entry, resolvedAt: null } : entry)),
  );

export const useDeleteMistake = () =>
  useOptimisticBook(topicMistakeMutationKeys.remove, runDeleteMistake, (list, _key, mistakeId) =>
    mapList(list, (entry) => (entry.id === mistakeId ? null : entry)),
  );

export const useUpdateMistake = () =>
  useOptimisticBook(topicMistakeMutationKeys.update, runUpdateMistake, (list, _key, { mistakeId, body, concept }) => {
    const clean = normalizeMistake(body, concept);
    if (!clean) return list;
    return mapList(list, (entry) => (entry.id === mistakeId ? { ...entry, ...clean } : entry));
  });

/** "Doğrusu" — shown at once, put back if the server refuses. Cards follow it on the server. */
export const useSetMistakeCorrection = () =>
  useOptimisticBook(topicMistakeMutationKeys.correction, runSetCorrection, (list, _key, { mistakeId, text }) =>
    mapList(list, (entry) => (entry.id === mistakeId ? { ...entry, correction: normalizeCorrection(text) } : entry)),
  );

/** Several entries gone at once: the vague ones the check-in once wrote. */
export const useRemoveMistakes = () =>
  useOptimisticBook(topicMistakeMutationKeys.removeMany, runRemoveMistakes, (list, _key, mistakeIds) => {
    const gone = new Set(mistakeIds);
    return mapList(list, (entry) => (gone.has(entry.id) ? null : entry));
  });

export const useAddMistake = () =>
  useOptimisticBook(topicMistakeMutationKeys.add, runAddMistake, (list, key, { id, topicId, body, concept }) => {
    const clean = normalizeMistake(body, concept);
    if (!clean || !covers(key, topicId)) return list;
    const nowIso = new Date().toISOString();
    const entry: TopicMistake = {
      id,
      topicId,
      body: clean.body,
      concept: clean.concept,
      correction: null,
      taskId: null,
      fromCheckin: false,
      createdAt: nowIso,
      resolvedAt: null,
      fileCount: 0,
      tags: [],
      occurrences: 1,
      reopenedCount: 0,
      lastSeenAt: nowIso,
    };
    if (key[1] !== 'book') return [entry, ...(list as TopicMistake[])];
    const sibling = (list as TopicMistakeWithContext[]).find((other) => other.topicId === topicId);
    if (!sibling) return list;
    const filed: TopicMistakeWithContext = {
      ...entry,
      topicTitle: sibling.topicTitle,
      topicWeek: sibling.topicWeek,
      topicPosition: sibling.topicPosition,
      courseLabel: sibling.courseLabel,
      taskTitle: null,
    };
    return [filed, ...(list as TopicMistakeWithContext[])];
  });

