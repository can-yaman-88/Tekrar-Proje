import type { IsoDate } from '@contracts/enums.contract';
import { MAS_GOAL_DESCRIPTION_MAX, MAS_GOAL_TITLE_MAX } from '@contracts/mas.contract';
import { monthLabel } from '@domain/mas-goals';
import type { MasProject } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui';
import { Sparkles, Target } from 'lucide-react';
import { useId, useState } from 'react';
import { emptyGoalForm, type GoalForm } from '../domain/goal-plan';
import type { GoalPlannerController } from '../model/useGoalPlanner';

const inputClass =
  'h-10 w-full rounded-lg border border-border bg-background/70 px-3 text-sm text-fg transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none';

/**
 * "+ Yeni aylık hedef": a title, the project it serves (P…), the month's hours
 * and "✨ 4 haftaya otomatik böl" — the month is cut around the exams at once.
 */
export function NewGoalForm({
  planner,
  projects,
  monthDate,
  projectHandles,
  projectId = null,
  initial = null,
  onDone,
}: {
  planner: GoalPlannerController;
  projects: readonly MasProject[];
  monthDate: IsoDate;
  /** P1… as the command box knows the projects. */
  projectHandles: ReadonlyMap<string, string>;
  /** In a project's own room: the goal is that project's, and no project is asked for. */
  projectId?: string | null;
  /** A form to start from ("Düzenleyerek planla" after last month's goal). */
  initial?: GoalForm | null;
  onDone?: () => void;
}) {
  const choices = projects.filter((project) => project.status !== 'completed');
  const [form, setForm] = useState<GoalForm>(() => initial ?? emptyGoalForm(projectId ?? choices[0]?.id ?? null));
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const patch = (changes: Partial<GoalForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...changes }));
  };

  return (
    <form
      className="neon-panel space-y-3 p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const problem = planner.createGoal(projectId ? { ...form, projectId } : form, monthDate);
        if (problem) setError(problem);
        else {
          setForm((current) => ({ ...emptyGoalForm(current.projectId), hours: current.hours }));
          onDone?.();
        }
      }}
    >
      <div className="flex items-center gap-2">
        <Target className="size-4 text-primary" aria-hidden />
        <h3 className="font-mono text-xs font-semibold tracking-wider text-fg uppercase">
          {projectId ? 'Ayın hedefi' : 'Yeni aylık hedef'} · {monthLabel(monthDate)}
        </h3>
      </div>
      <div className={cn('grid gap-3', projectId ? 'md:grid-cols-[minmax(0,1fr)_8rem]' : 'md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_8rem]')}>
        <label className="space-y-1">
          <span className="text-xs text-fg-muted">Hedef</span>
          <input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            maxLength={MAS_GOAL_TITLE_MAX}
            placeholder="ör. Portfolyo sitesini yayına al"
            className={cn(inputClass, 'font-mono')}
          />
        </label>
        {projectId ? null : (
          <label className="space-y-1">
            <span className="text-xs text-fg-muted">Proje</span>
            <select value={form.projectId ?? ''} onChange={(event) => patch({ projectId: event.target.value || null })} className={inputClass}>
              {form.projectId === null ? <option value="">Proje seç…</option> : null}
              {choices.map((project) => (
                <option key={project.id} value={project.id}>
                  {projectHandles.get(project.id) ? `${projectHandles.get(project.id)} · ` : ''}
                  {project.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="space-y-1">
          <span className="text-xs text-fg-muted">Aylık saat</span>
          <input
            inputMode="decimal"
            value={form.hours}
            onChange={(event) => patch({ hours: event.target.value })}
            aria-describedby={`${id}-hours`}
            className={cn(inputClass, 'font-mono tabular-nums')}
          />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-xs text-fg-muted">Kısa açıklama (isteğe bağlı)</span>
        <textarea
          value={form.description}
          onChange={(event) => patch({ description: event.target.value })}
          maxLength={MAS_GOAL_DESCRIPTION_MAX}
          rows={2}
          placeholder="Ne bitmiş olursa bu hedef tamamdır?"
          className={cn(inputClass, 'h-auto min-h-16 resize-y py-2')}
        />
      </label>
      <p id={`${id}-hours`} className="text-xs text-fg-subtle">
        Süre derin çalışma olarak dört haftaya paylaştırılır; sınav olan haftalar daha az pay alır.
      </p>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      <Button type="submit" icon={Sparkles} loading={planner.planning !== null}>
        4 haftaya otomatik böl (sınav farkındalıklı)
      </Button>
    </form>
  );
}
