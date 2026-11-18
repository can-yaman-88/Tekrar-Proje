import type { IsoDate } from '@contracts/enums.contract';
import type { MasBreakdownResponse, MasGoalStatus, MasMilestoneStatus } from '@contracts/mas.contract';
import { type GoalExam, monthEndOf, monthStartOf } from '@domain/mas-goals';
import { examRepository } from '@entities/exam';
import {
  useDeleteMasGoal,
  useMasBreakdown,
  useSaveGoalPlan,
  useUpdateMasGoal,
  useUpdateMasMilestone,
  type MasGoal,
  type MasMilestone,
} from '@entities/mas';
import { confirmAction } from '@shared/lib/confirm';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';
import { carriedForm, type GoalForm, hoursToMinutes, localBreakdown, reweighedWeeks, validateGoalForm, weeksWithMinutes } from '../domain/goal-plan';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

interface PlanInput {
  id: string;
  monthDate: IsoDate;
  title: string;
  description: string | null;
  projectId: string | null;
  targetMinutes: number;
}

const DONE_MESSAGE: Record<MasBreakdownResponse['source'] | 'local', string> = {
  model: 'Hedef 4 haftaya bölündü; sınav haftaları hafifletildi.',
  deterministic: 'Hedef takvime ve sınavlara göre 4 haftaya bölündü (model yanıt vermedi, hafta adları takvimden).',
  local: 'Sunucuya ulaşılamadı: hedef takvime ve sınavlarına göre burada 4 haftaya bölündü.',
};

/**
 * Monthly goals: made, cut into four weeks around the exams, planned again,
 * a week renamed or given other minutes. The cut is mas-manage's (the model
 * names the weeks); when it cannot be reached the same calendar rule runs
 * here, so the student always gets a plan.
 */
export function useGoalPlanner() {
  const today = useToday();
  const save = useSaveGoalPlan();
  const update = useUpdateMasGoal();
  const remove = useDeleteMasGoal();
  const updateWeek = useUpdateMasMilestone();
  const ask = useMasBreakdown();
  /** The goal whose weeks are being cut right now. */
  const [planning, setPlanning] = useState<string | null>(null);

  const weeksFor = useCallback(
    async (input: PlanInput): Promise<MasBreakdownResponse & { local: boolean }> => {
      try {
        return { ...(await ask.mutateAsync({ ...input, today })), local: false };
      } catch {
        let exams: GoalExam[] = [];
        try {
          exams = (await examRepository.listBetween(monthStartOf(input.monthDate), monthEndOf(input.monthDate))).map((exam) => ({
            date: exam.examDate,
            label: `${exam.course.code ?? exam.course.name} — ${exam.title}`,
          }));
        } catch {
          // No exams either: the month is cut by the calendar alone.
        }
        return { ...localBreakdown({ ...input, today, exams }), local: true };
      }
    },
    [ask, today],
  );

  const plan = useCallback(
    async (input: PlanInput): Promise<boolean> => {
      setPlanning(input.id);
      try {
        const result = await weeksFor(input);
        await save.mutateAsync({ ...input, strategyNote: result.strategyNote, weeks: result.weeks });
        showToast(DONE_MESSAGE[result.local ? 'local' : result.source], 'success');
        return true;
      } catch (error) {
        showToast(describeError(error).message, 'danger');
        return false;
      } finally {
        setPlanning(null);
      }
    },
    [save, weeksFor],
  );

  /** A new goal: shown at once, then cut into its four weeks. Null when the form is not right. */
  const createGoal = useCallback(
    (form: GoalForm, monthDate: IsoDate): string | null => {
      const problem = validateGoalForm(form);
      if (problem) return problem;
      const input: PlanInput = {
        id: crypto.randomUUID(),
        monthDate: monthStartOf(monthDate),
        title: form.title.trim(),
        description: form.description.trim() || null,
        projectId: form.projectId,
        targetMinutes: hoursToMinutes(form.hours) ?? 0,
      };
      setPlanning(input.id);
      save.mutate(
        { ...input, strategyNote: null, weeks: null },
        {
          onError: (error) => {
            setPlanning(null);
            onError(error);
          },
          onSuccess: () => void plan(input),
        },
      );
      return null;
    },
    [plan, save],
  );

  const replan = useCallback(
    async (goal: MasGoal) => {
      if (goal.milestones.length > 0) {
        const ok = await confirmAction({
          title: 'Ay yeniden planlansın mı?',
          message: 'Dört haftanın adları, payları ve dakikaları yeniden yazılır. Haftalara bağlı görevler bağlı kalır.',
          confirmLabel: 'Yeniden planla',
        });
        if (!ok) return;
      }
      await plan({
        id: goal.id,
        monthDate: goal.monthDate,
        title: goal.title,
        description: goal.description,
        projectId: goal.projectId,
        targetMinutes: goal.targetTotalMinutes,
      });
    },
    [plan],
  );

  const setWeekMinutes = useCallback(
    (goal: MasGoal, weekNumber: number, minutes: number) => {
      const next = weeksWithMinutes(goal, weekNumber, minutes);
      if (!next) {
        showToast('Bu dakikalarla hedefin toplamı geçersiz olur.', 'danger');
        return;
      }
      save.mutate(
        {
          id: goal.id,
          monthDate: goal.monthDate,
          title: goal.title,
          description: goal.description,
          projectId: goal.projectId,
          targetMinutes: next.total,
          strategyNote: null,
          weeks: next.weeks,
        },
        { onError },
      );
    },
    [save],
  );

  const renameWeek = useCallback(
    (week: MasMilestone, title: string) => {
      if (!title.trim() || title.trim() === week.title) return;
      updateWeek.mutate({ id: week.id, changes: { title } }, { onError });
    },
    [updateWeek],
  );

  const setWeekStatus = useCallback(
    (week: MasMilestone, status: MasMilestoneStatus) => updateWeek.mutate({ id: week.id, changes: { status } }, { onError }),
    [updateWeek],
  );

  const renameGoal = useCallback(
    (goal: MasGoal, title: string) => {
      if (!title.trim() || title.trim() === goal.title) return;
      update.mutate({ id: goal.id, changes: { title } }, { onError });
    },
    [update],
  );

  const setGoalStatus = useCallback(
    (goal: MasGoal, status: MasGoalStatus) => update.mutate({ id: goal.id, changes: { status } }, { onError }),
    [update],
  );

  /**
   * The month cut again by the calendar (no model): the weeks keep their
   * names, their minutes follow the days the project sleeps through. Used
   * after "Dondur" and "Uyandır"; quiet unless it fails.
   */
  const reweigh = useCallback(
    async (goal: MasGoal, pausedUntil: IsoDate | null) => {
      let exams: GoalExam[] = [];
      try {
        exams = (await examRepository.listBetween(monthStartOf(goal.monthDate), monthEndOf(goal.monthDate))).map((exam) => ({
          date: exam.examDate,
          label: `${exam.course.code ?? exam.course.name} — ${exam.title}`,
        }));
      } catch {
        // Without the exams the calendar alone decides.
      }
      const weeks = reweighedWeeks(goal, { today, exams, pausedUntil });
      if (!weeks) return;
      save.mutate(
        {
          id: goal.id,
          monthDate: goal.monthDate,
          title: goal.title,
          description: goal.description,
          projectId: goal.projectId,
          targetMinutes: goal.targetTotalMinutes,
          strategyNote: null,
          weeks,
        },
        { onError },
      );
    },
    [save, today],
  );

  /** "Aralık'ı planla — aynısı": last month's goal, same words and hours, cut into this month's weeks. */
  const carryForward = useCallback(
    (previous: MasGoal, monthDate: IsoDate): string | null => createGoal(carriedForm(previous), monthDate),
    [createGoal],
  );

  const deleteGoal = useCallback(
    async (goal: MasGoal) => {
      const ok = await confirmAction({
        title: 'Hedef silinsin mi?',
        message: `"${goal.title}" ve dört haftası silinir. Bağlı görevler MAS listende kalır.`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (ok) remove.mutate(goal.id, { onError });
    },
    [remove],
  );

  return { today, planning, createGoal, replan, reweigh, carryForward, setWeekMinutes, renameWeek, setWeekStatus, renameGoal, setGoalStatus, deleteGoal };
}

export type GoalPlannerController = ReturnType<typeof useGoalPlanner>;
