import { courseKeys } from '@entities/course';
import { examKeys } from '@entities/exam';
import { taskKeys } from '@entities/task';
import { type NewTopic, topicKeys, topicMutationKeys, type TopicPatch, topicRepository } from '@entities/topic';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/** Adding, renaming, moving and deleting topics by hand; every one can be taken back in Geçmiş. */
export function useTopicWrites(courseId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: topicKeys.all }),
      queryClient.invalidateQueries({ queryKey: courseKeys.all }),
      queryClient.invalidateQueries({ queryKey: examKeys.all }),
      queryClient.invalidateQueries({ queryKey: taskKeys.all }),
      // Folders and "nereye" pickers list topics too.
      queryClient.invalidateQueries({ queryKey: ['attachments'] }),
    ]);
  const onError = (error: Error) => showToast(describeError(error).message, 'danger');

  const add = useMutation({
    mutationKey: topicMutationKeys.add,
    networkMode: 'always',
    mutationFn: (topics: readonly NewTopic[]) => topicRepository.addToCourse(courseId, topics),
    onSuccess: (_ids, topics) => showToast(topics.length === 1 ? 'Konu eklendi.' : `${topics.length} konu eklendi.`, 'success'),
    onError,
    onSettled: refresh,
  });
  const update = useMutation({
    mutationKey: topicMutationKeys.update,
    networkMode: 'always',
    mutationFn: ({ topicId, patch, title }: { topicId: string; patch: TopicPatch; title: string }) => topicRepository.updateByHand(topicId, patch, title),
    onSuccess: () => showToast('Konu güncellendi.', 'success'),
    onError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationKey: topicMutationKeys.remove,
    networkMode: 'always',
    mutationFn: ({ topicIds, label }: { topicIds: readonly string[]; label: string }) => topicRepository.removeMany(topicIds, label),
    onSuccess: (_result, { topicIds }) =>
      showToast(`${topicIds.length === 1 ? 'Konu silindi' : `${topicIds.length} konu silindi`}; Geçmiş'ten geri alabilirsin.`, 'success'),
    onError,
    onSettled: refresh,
  });
  return { add, update, remove };
}
