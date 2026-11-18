import type { IsoDate } from '@contracts/enums.contract';
import { useCapacityBudget } from '@features/capacity';
import { useWeekShape, WeekShapeDialog } from '@features/week-shape';

/** Mounted only while open: the tidier reads the week and the budgets when it is asked to. */
export function WeekShapePanel({ weekStart, onClose }: { weekStart: IsoDate; onClose: () => void }) {
  const { minutesByWeekday } = useCapacityBudget();
  const shape = useWeekShape(weekStart, minutesByWeekday);
  return <WeekShapeDialog open onClose={onClose} shape={shape} />;
}
