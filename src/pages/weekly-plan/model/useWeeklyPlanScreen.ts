import {
  buildPreview,
  buildRunCard,
  recentRequests,
  useDeleteStandingDirective,
  usePlanRuns,
  useRevertPlanRun,
  useStandingDirectives,
  useWeeklyPlan,
  type PlanRevertResult,
} from '@features/weekly-plan';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';

const revertMessage = (result: PlanRevertResult): string => {
  const parts = [`${result.removed} görev kalktı`, `${result.restored} görev geri geldi`];
  const kept = result.kept > 0 ? ` Dokunduğun ${result.kept} görev yerinde kaldı.` : '';
  const together = result.runs > 1 ? ` (${result.runs} plan birlikte)` : '';
  return `Plan geri alındı${together}: ${parts.join(', ')}.${kept}`;
};

/** Steer the week, see it before it is written, and take back what went wrong. */
export function useWeeklyPlanScreen() {
  const { week } = useLocalSearchParams<{ week?: string }>();
  const plan = useWeeklyPlan(week === 'next' ? 'next' : 'this');
  const runs = usePlanRuns();
  const standing = useStandingDirectives();
  const revert = useRevertPlanRun();
  const removeStanding = useDeleteStandingDirective();
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const runList = useMemo(() => runs.data ?? [], [runs.data]);
  const cards = useMemo(() => runList.map((run) => buildRunCard(run, runList)), [runList]);
  const recent = useMemo(() => recentRequests(runList), [runList]);
  const preview = useMemo(() => (plan.result ? buildPreview(plan.result) : null), [plan.result]);

  return {
    plan,
    recent,
    preview,
    previewKey: plan.result?.runId ?? null,
    history: {
      cards,
      isLoading: runs.isPending && runs.data === undefined,
      revertingId,
      onRevert: (runId: string) => {
        setRevertingId(runId);
        revert.mutate(runId, {
          onSuccess: (result) => showToast(revertMessage(result), 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
          onSettled: () => setRevertingId(null),
        });
      },
    },
    standing: {
      directives: standing.data ?? [],
      deletingId,
      onDelete: (id: string) => {
        setDeletingId(id);
        removeStanding.mutate(id, {
          onSuccess: () => showToast('Kalıcı talimat silindi; bir sonraki plandan itibaren uygulanmaz.', 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
          onSettled: () => setDeletingId(null),
        });
      },
    },
  };
}
