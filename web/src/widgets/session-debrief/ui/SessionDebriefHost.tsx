import { useDebriefQueue } from '@entities/session-coach';
import { isMixedSet, useTask } from '@entities/task';
import { ConfidenceDialog } from '@entities/topic';
import { RaceEngineerDialog, useDebriefOutboxReplay, useRecordDebrief } from '@features/session-debrief';
import { useToggleTaskStatus } from '@features/task-toggle-status';

/**
 * Yarış Mühendisi, wherever the clock was stopped — the task page, its full
 * screen, the top bar's clock. One card at a time, oldest stop first. The
 * write lives here, not in the card, so a note saved offline still reports
 * how it landed after the card is gone — and notes a closed tab left unsent
 * are sent from here when the app opens again.
 */
export function SessionDebriefHost() {
  const pending = useDebriefQueue((state) => state.pending[0] ?? null);
  const dismiss = useDebriefQueue((state) => state.dismiss);
  const record = useRecordDebrief();
  // Notes a closed tab left unsent go out now.
  useDebriefOutboxReplay(record.mutate);
  const toggleStatus = useToggleTaskStatus();
  const task = useTask(pending?.taskId ?? null).data ?? null;
  // Ticking is the student's own act; a mixed set is scored on its page instead.
  const completable = task !== null && task.id === pending?.taskId && !isMixedSet(task) && task.status !== 'completed' ? task : null;

  return (
    <>
      {pending ? (
        <RaceEngineerDialog
          key={pending.key}
          pending={pending}
          onSave={(note) => record.mutate(note)}
          onComplete={completable ? () => toggleStatus.toggle(completable) : null}
          onClose={() => dismiss(pending.key)}
        />
      ) : null}
      <ConfidenceDialog {...toggleStatus.rating} />
    </>
  );
}
