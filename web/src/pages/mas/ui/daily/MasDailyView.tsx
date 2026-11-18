import { MasCommandBox } from '@features/mas-assist';
import { MasQuickAdd } from '@features/mas-task-form';
import { describeError } from '@shared/lib/errors';
import { ErrorState } from '@shared/ui';
import { useMasDaily } from '../../model/useMasDaily';
import { AcademicBridge } from './AcademicBridge';
import { DayPulse } from './DayPulse';
import { FocusStrip } from './FocusStrip';
import { TodayBoard } from './TodayBoard';

/**
 * MAS · Günlük — the tactical cockpit: today only. The Gmail radar lives on
 * the Radar page; here today's tasks sit beside the academic bridge, and the
 * card for a new task closes the page.
 */
export function MasDailyView() {
  const vm = useMasDaily();

  if (vm.error) {
    return <ErrorState title="MAS yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  return (
    <div className="space-y-6">
      <DayPulse vm={vm} />
      <FocusStrip vm={vm} />
      <div className="grid gap-4 lg:grid-cols-2">
        <AcademicBridge vm={vm} />
        <TodayBoard vm={vm} />
      </div>
      <MasCommandBox />
      <MasQuickAdd projects={vm.projects} milestones={vm.shell.milestoneOptions} />
    </div>
  );
}
