import { distributeMilestone, type FreeDay, nameSlots } from '@domain/mas-goals';
import { useDeleteMasTasks, useDistributeMilestone, useMilestoneTaskNames, type MasMilestone } from '@entities/mas';
import { formatDayShort, formatMinutes, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';

export interface DistributeRequest {
  milestone: MasMilestone;
  /** The goal's project: the new tasks belong to it. */
  projectId: string | null;
  /** The week's days and what each still holds once study work and MAS deep work are off it. */
  days: readonly FreeDay[];
  /** Minutes of the tasks already linked to the week (skipped ones left out). */
  linkedMinutes: number;
}

/**
 * "⚡ Günlere görev olarak dağıt": what is left of the week's minutes goes onto
 * the days with the most free capacity as two to four deep-work tasks, named
 * by mas-manage (or by the calendar, when it cannot be reached), linked to
 * the week. A toast offers "Geri al".
 */
export function useMilestoneDistributor() {
  const today = useToday();
  const names = useMilestoneTaskNames();
  const write = useDistributeMilestone();
  const undo = useDeleteMasTasks();
  /** The milestone being spread right now. */
  const [busy, setBusy] = useState<string | null>(null);

  const distribute = useCallback(
    async ({ milestone, projectId, days, linkedMinutes }: DistributeRequest) => {
      if (milestone.id.startsWith('draft-')) {
        showToast('Plan hâlâ kaydediliyor; birazdan yeniden dene.');
        return;
      }
      const plan = distributeMilestone({
        allocatedMinutes: milestone.allocatedMinutes,
        linkedMinutes,
        weekStart: milestone.weekStart,
        weekEnd: milestone.weekEnd,
        today,
        days,
      });
      if (plan.reason === 'past') {
        showToast('Bu haftanın günleri geçti; dağıtılacak gün kalmadı.');
        return;
      }
      if (plan.reason === 'covered') {
        showToast('Bu haftanın görevleri hedef dakikayı zaten karşılıyor.');
        return;
      }

      setBusy(milestone.id);
      let named = nameSlots(plan.slots, milestone.title, null).tasks;
      try {
        const answer = await names.mutateAsync({ today, milestoneId: milestone.id, slots: plan.slots });
        if (answer.tasks.length === plan.slots.length) named = answer.tasks;
      } catch {
        // The calendar's names: "Başlık · 1/3".
      }
      const tasks = named.map((task) => ({ id: crypto.randomUUID(), title: task.title, scheduledDate: task.date, estimatedMinutes: task.minutes }));
      const ids = tasks.map((task) => task.id);
      const when = [...new Set(tasks.map((task) => formatDayShort(task.scheduledDate).split(' ')[0]))].join(', ');
      write.mutate(
        { milestoneId: milestone.id, projectId, tasks },
        {
          onSuccess: () =>
            showToast(
              `${tasks.length} görev eklendi (${when}).${plan.overCapacityMinutes > 0 ? ` Boş kapasiteyi ${formatMinutes(plan.overCapacityMinutes)} aşıyor.` : ''}`,
              'success',
              { label: 'Geri al', onClick: () => undo.mutate(ids, { onError: (error) => showToast(describeError(error).message, 'danger') }) },
            ),
          onError: (error) => showToast(`${describeError(error).message} Görevler geri alındı.`, 'danger'),
          onSettled: () => setBusy(null),
        },
      );
    },
    [names, today, undo, write],
  );

  return { distribute, busy };
}

export type MilestoneDistributor = ReturnType<typeof useMilestoneDistributor>;
