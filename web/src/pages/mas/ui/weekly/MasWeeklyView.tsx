import { describeError } from '@shared/lib/errors';
import { ErrorState } from '@shared/ui';
import { useMasWeekly } from '../../model/useMasWeekly';
import { WeekBoard } from './WeekBoard';
import { WeekMilestones } from './WeekMilestones';
import { WeekOverview } from './WeekOverview';

/** MAS · Haftalık — the week's operation: its numbers, its milestones, its board. */
export function MasWeeklyView() {
  const vm = useMasWeekly();
  if (vm.error) {
    return <ErrorState title="MAS yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  return (
    <div className="space-y-6">
      <WeekOverview vm={vm} />
      <WeekMilestones vm={vm} />
      <WeekBoard vm={vm} />
    </div>
  );
}
