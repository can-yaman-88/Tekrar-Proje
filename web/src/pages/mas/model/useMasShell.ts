import type { MasProject, MasTask } from '@entities/mas';
import type { MasTaskDefaults, MilestoneOption } from '@features/mas-task-form';
import { useOutletContext } from 'react-router';
import type { PlanHandles } from './mas-plan';

/** What the MAS layout gives its three views: the shared dialogs and the shared names. */
export interface MasShell {
  openTask: (task: MasTask | null, defaults?: MasTaskDefaults) => void;
  openProject: (project: MasProject | null) => void;
  /** The weeks a task can serve (W1… as the command box knows them). */
  milestoneOptions: readonly MilestoneOption[];
  /** M1… and W1… for the goals of this month and the next. */
  handles: PlanHandles;
  /** P1… */
  projectHandles: ReadonlyMap<string, string>;
}

export const useMasShell = (): MasShell => useOutletContext<MasShell>();
