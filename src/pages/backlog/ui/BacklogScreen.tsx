import { BacklogScreenContent, useBacklogReview } from '@features/backlog';
import { Screen } from '@shared/ui';

export function BacklogScreen() {
  return (
    <Screen edges={['bottom']}>
      <BacklogScreenContent backlog={useBacklogReview()} />
    </Screen>
  );
}
