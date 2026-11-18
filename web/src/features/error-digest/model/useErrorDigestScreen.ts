import type { IsoDate } from '@contracts/enums.contract';
import { useErrorGroup, useIsAdmin, useLiveErrorDigest, useSetErrorGroupResolved, useStoredErrorDigests } from '@entities/error-report';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import { reportFacts, stackOf, timeOf, useDigestView, type DigestPeriod, type ReportRow } from './error-digest.view';

/**
 * The admin's error page: what broke in a period, grouped, with the reports
 * behind each group one click away and a way to say "this one is fixed".
 * Non-admins never get past the gate: their row is absent from app_admins.
 */
export function useErrorDigestScreen() {
  const admin = useIsAdmin();
  const isAdmin = admin.data === true;
  const [period, setPeriod] = useState<DigestPeriod>('7');
  const [weekStart, setWeekStart] = useState<IsoDate | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const days = period === '30' ? 30 : 7;
  const live = useLiveErrorDigest(days, isAdmin && period !== 'weeks');
  const stored = useStoredErrorDigests(isAdmin && period === 'weeks');
  const group = useErrorGroup(expanded);
  const resolve = useSetErrorGroupResolved();

  const weeks = useMemo(() => stored.data ?? [], [stored.data]);
  const selectedWeek = weeks.find((week) => week.weekStart === weekStart) ?? weeks[0] ?? null;
  const digest = period === 'weeks' ? (selectedWeek?.digest ?? null) : (live.data ?? null);
  const active = period === 'weeks' ? stored : live;
  const view = useDigestView(digest);

  const reports: ReportRow[] = useMemo(
    () =>
      (group.data?.reports ?? []).map((report) => ({
        id: report.id,
        // The admin's own clock, not the server's UTC.
        timeLabel: `${formatShortDate(localDateOf(report.createdAt))} ${timeOf(report.createdAt)}`,
        message: report.message,
        facts: reportFacts(report),
        stack: stackOf(report),
        reporter: report.reporter,
      })),
    [group.data],
  );

  const { mutate: resolveMutate } = resolve;
  const onResolve = useCallback(
    (fingerprint: string, resolved: boolean) =>
      resolveMutate(
        { fingerprint, resolved },
        {
          onSuccess: () =>
            showToast(
              resolved ? 'Düzeltildi olarak işaretlendi; yeniden görülürse "geri döndü" diye çıkar.' : 'Grup yeniden açıldı.',
              'success',
            ),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    [resolveMutate],
  );

  // A failed access check is not shown: to a student this card does not exist.
  const failed = isAdmin && active.isError && active.data === undefined ? active : null;

  return {
    isCheckingAccess: admin.isPending,
    isAdmin,
    isLoading: isAdmin && active.isPending && active.data === undefined,
    error: failed ? describeError(failed.error) : null,
    retry: () => void active.refetch(),
    period,
    onPeriod: (next: DigestPeriod) => {
      setPeriod(next);
      setExpanded(null);
    },
    weeks: weeks.map((week) => ({
      weekStart: week.weekStart,
      label: `${formatShortDate(week.weekStart)} haftası`,
      total: week.digest.total,
      isSelected: week.weekStart === selectedWeek?.weekStart,
    })),
    onWeek: (next: IsoDate) => {
      setWeekStart(next);
      setExpanded(null);
    },
    periodLabel:
      period === 'weeks'
        ? selectedWeek
          ? `${formatShortDate(selectedWeek.weekStart)} haftası (pazartesi–pazar)`
          : null
        : `Son ${days} gün`,
    view,
    expanded,
    onToggleGroup: (fingerprint: string) => setExpanded((current) => (current === fingerprint ? null : fingerprint)),
    detail: {
      isLoading: group.isPending && expanded !== null,
      error: group.isError ? describeError(group.error).message : null,
      reports,
      note: group.data?.note ?? null,
    },
    onResolve,
    resolvingFingerprint: resolve.isPending ? (resolve.variables?.fingerprint ?? null) : null,
  };
}

export type ErrorDigestController = ReturnType<typeof useErrorDigestScreen>;
