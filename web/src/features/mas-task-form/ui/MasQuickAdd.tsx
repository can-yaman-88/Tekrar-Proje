import type { MasProject } from '@entities/mas';
import { Button } from '@shared/ui';
import { Plus, Terminal } from 'lucide-react';
import type { MasTaskDefaults, MilestoneOption } from '../domain/mas-task-form';
import { useMasTaskForm } from '../model/useMasTaskForm';
import { CapacitySwitch, DayChoices, MilestoneSelect, MinuteChoices, ProjectSelect } from './MasTaskFields';

/**
 * The fast way in: a title, Enter, done. Project, weekly milestone, day,
 * minutes and the capacity switch sit under it and keep their values for the
 * next task.
 */
export function MasQuickAdd({
  projects,
  projectId = null,
  milestones = [],
  defaults,
}: {
  projects: readonly MasProject[];
  projectId?: string | null;
  /** The weeks a task can serve (W1… where the command box knows them). */
  milestones?: readonly MilestoneOption[];
  defaults?: MasTaskDefaults;
}) {
  const controller = useMasTaskForm({ projectId, ...(defaults ? { defaults } : {}) });
  const { form, error, patch, setProject, setMilestone, submit } = controller;

  return (
    <form
      className="neon-panel space-y-3 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
    >
      <div className="flex items-center gap-2">
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border-strong bg-background/70 px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/35">
          <Terminal className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="sr-only">Yeni MAS görevi</span>
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder="Yeni görev… (ör. Portfolyo: iletişim formu)"
            maxLength={200}
            className="h-full min-w-0 flex-1 bg-transparent font-mono text-[15px] text-fg placeholder:text-fg-subtle focus:outline-none"
          />
        </label>
        <Button type="submit" icon={Plus} size="lg">
          Ekle
        </Button>
      </div>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <ProjectSelect projects={projects} value={form.projectId} onChange={setProject} className="h-8" />
        <MilestoneSelect milestones={milestones} value={form.milestoneId} onChange={setMilestone} className="h-8 max-w-full" />
        <DayChoices controller={controller} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <MinuteChoices controller={controller} />
        <CapacitySwitch controller={controller} compact />
      </div>
    </form>
  );
}
