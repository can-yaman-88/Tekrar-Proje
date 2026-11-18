import { BacklogDialog, useBacklogReview } from '@features/backlog';

/** Mounted only while open, so the backlog's lists are fetched when they are wanted. */
export function BacklogPanel({
  capacityByWeekday,
  onClose,
}: {
  capacityByWeekday: Readonly<Record<number, number>>;
  onClose: () => void;
}) {
  const backlog = useBacklogReview(capacityByWeekday);
  return <BacklogDialog open onClose={onClose} backlog={backlog} />;
}
