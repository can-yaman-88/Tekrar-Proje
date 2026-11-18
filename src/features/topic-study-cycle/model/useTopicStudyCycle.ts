import { courseKeys } from '@entities/course';
import { examKeys } from '@entities/exam';
import { taskKeys } from '@entities/task';
import { type StudyCycleChange, topicKeys, topicMutationKeys, topicRepository } from '@entities/topic';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { describeStudyCycleChange } from './describe';

export interface SetStudyCycleVariables {
  topicIds: readonly string[];
  inStudyCycle: boolean;
}

/**
 * Puts topics in or out of the study loop — one from its own screen, several
 * from the course page. Online only, like the "Zor soru" switch: taking a
 * topic out deletes plan work on the server, and the answer says how much.
 */
export function useTopicStudyCycle() {
  const queryClient = useQueryClient();
  const mutation = useMutation<StudyCycleChange, Error, SetStudyCycleVariables>({
    mutationKey: topicMutationKeys.setInStudyCycle,
    mutationFn: ({ topicIds, inStudyCycle }) => topicRepository.setInStudyCycle(topicIds, inStudyCycle),
    onSuccess: (change, { inStudyCycle }) => showToast(describeStudyCycleChange(change, inStudyCycle), 'success'),
    onError: (error) => showToast(describeError(error).message, 'danger'),
    // Topic lists, progress, the board (tasks may be gone), course counts and exam sprints all read the flag.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: topicKeys.all }),
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: courseKeys.all }),
        queryClient.invalidateQueries({ queryKey: examKeys.all }),
      ]),
  });

  return {
    set: (variables: SetStudyCycleVariables, options?: { onSuccess?: () => void }) =>
      mutation.mutate(variables, { onSuccess: () => options?.onSuccess?.() }),
    isSaving: mutation.isPending,
  };
}

export type TopicStudyCycleController = ReturnType<typeof useTopicStudyCycle>;
