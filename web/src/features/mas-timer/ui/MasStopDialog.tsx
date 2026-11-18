import { MAS_ANCHOR_MAX } from '@contracts/mas.contract';
import { useMasProjects, useUpdateMasProject, useUpdateMasTask } from '@entities/mas';
import { formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, Switch, TextArea } from '@shared/ui';
import { useId, useState } from 'react';
import { type StoppedSession, useMasTimerUi } from '../model/stop.store';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/**
 * "Nerede kaldın?" — asked once when the MAS clock stops: was the task
 * finished, and (for a project's task) one line on where the work stands and
 * one on the first fifteen minutes of the next sitting: the project's
 * Bağlam çapası. Skipping keeps the time and changes nothing else.
 */
export function MasStopDialog() {
  const stopped = useMasTimerUi((state) => state.stopped);
  const dismiss = useMasTimerUi((state) => state.dismiss);
  return (
    <Dialog open={stopped !== null} onClose={dismiss} title="Nerede kaldın?" size="sm">
      {stopped ? <StopForm key={stopped.sessionId} stopped={stopped} onClose={dismiss} /> : null}
    </Dialog>
  );
}

function StopForm({ stopped, onClose }: { stopped: StoppedSession; onClose: () => void }) {
  const projects = useMasProjects();
  const project = stopped.projectId ? (projects.data ?? []).find((one) => one.id === stopped.projectId) : undefined;
  const updateProject = useUpdateMasProject();
  const updateTask = useUpdateMasTask();
  const [done, setDone] = useState(false);
  const [last, setLast] = useState(project?.anchorLast ?? '');
  const [next, setNext] = useState(project?.anchorNext ?? '');
  const doneId = useId();

  const save = () => {
    if (done && stopped.taskId) updateTask.mutate({ id: stopped.taskId, changes: { status: 'done' } }, { onError });
    if (project && (last.trim() !== (project.anchorLast ?? '') || next.trim() !== (project.anchorNext ?? ''))) {
      updateProject.mutate({ id: project.id, changes: { anchorLast: last, anchorNext: next } }, { onError });
    }
    onClose();
  };

  const estimate = stopped.estimate;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <p className="text-sm text-fg-muted">
        <span className="font-medium text-fg">{stopped.taskTitle}</span> için <span className="font-mono text-fg tabular-nums">{formatMinutes(stopped.minutes)}</span>{' '}
        kaydedildi
        {estimate ? ` (tahmin ${formatMinutes(estimate)})` : ''}.
      </p>
      {stopped.taskId ? (
        <div className="flex items-center gap-2.5">
          <Switch checked={done} onChange={setDone} labelledBy={doneId} />
          <span id={doneId} className="text-[13px] text-fg">
            Görev bitti
          </span>
        </div>
      ) : null}
      {project ? (
        <>
          <TextArea
            label="Son bıraktığım yer"
            value={last}
            onChange={(event) => setLast(event.target.value)}
            maxLength={MAS_ANCHOR_MAX}
            rows={2}
            placeholder="ör. Token yenileme düzeldi, birim testleri eksik."
            data-autofocus
          />
          <TextArea
            label="Sıradaki ilk 15 dakika"
            value={next}
            onChange={(event) => setNext(event.target.value)}
            maxLength={MAS_ANCHOR_MAX}
            rows={2}
            placeholder="ör. session.test.ts dosyasını açıp iki senaryo yaz."
          />
          <p className="text-xs text-fg-subtle">{project.title} projesinin Bağlam çapasına yazılır; projeye döndüğünde ilk bunu görürsün.</p>
        </>
      ) : null}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onClose}>
          Atla
        </Button>
        <Button type="submit">Kaydet</Button>
      </div>
    </form>
  );
}
