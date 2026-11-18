import type { IsoDate } from '@contracts/enums.contract';
import { useFreezeMasProject, useThawMasProject, type MasProject } from '@entities/mas';
import { formatShortDate } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback } from 'react';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/**
 * "❄️ Dondur" and "Uyandır". Freezing puts the project to sleep, keeps the
 * first fifteen minutes of the next sitting and takes its dated tasks back
 * to its pool (with "Geri al"). `onSleepChanged` hears the new sleep date so
 * the month's plan can be weighed again (no share for the weeks it sleeps).
 */
export function useProjectFreeze(onSleepChanged?: (project: MasProject, pausedUntil: IsoDate | null) => void) {
  const freeze = useFreezeMasProject();
  const thaw = useThawMasProject();

  const sleep = useCallback(
    (project: MasProject, until: IsoDate | null, next: string | null) => {
      freeze.mutate(
        { id: project.id, until, next },
        {
          onError,
          onSuccess: (moved) => {
            onSleepChanged?.(project, until);
            const where = until ? ` ${formatShortDate(until)} tarihine kadar` : '';
            const count = moved.length > 0 ? ` ${moved.length} görev havuza alındı; ders bütçenden düşmez.` : '';
            showToast(`${project.title}${where} donduruldu.${count}`, 'success', {
              label: 'Geri al',
              onClick: () =>
                thaw.mutate(
                  { id: project.id, restore: moved },
                  { onError, onSuccess: () => onSleepChanged?.(project, null) },
                ),
            });
          },
        },
      );
    },
    [freeze, onSleepChanged, thaw],
  );

  const wake = useCallback(
    (project: MasProject) =>
      thaw.mutate(
        { id: project.id, restore: null },
        {
          onError,
          onSuccess: () => {
            onSleepChanged?.(project, null);
            showToast(`${project.title} uyandı. Havuzdaki işleri günlere çekebilirsin.`, 'success');
          },
        },
      ),
    [onSleepChanged, thaw],
  );

  return { sleep, wake, busy: freeze.isPending || thaw.isPending };
}
