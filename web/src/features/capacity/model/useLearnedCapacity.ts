import { WEEKDAY_LABEL, type Weekday } from '@entities/class-session';
import { useProfile, useSetBlockedWeekdays, useSetCapacityOverrides } from '@entities/profile';
import { formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import {
  MAX_OVERRIDE,
  MIN_OVERRIDE,
  OVERRIDE_STEP,
  useCapacityView,
  type CapacityMode,
  type CapacityView,
} from './capacity.view';

/**
 * The budget every planner uses, per weekday, and where each number came
 * from. Each day can be set by hand: Otomatik (learned) · Elle 15–600 dk ·
 * Kapalı. Shows at once, put back if the server refuses.
 */
export function useLearnedCapacity(): CapacityView & {
  isLoading: boolean;
  isSaving: boolean;
  editing: Weekday | null;
  onEdit: (weekday: Weekday) => void;
  onCloseEditor: () => void;
  save: (weekday: Weekday, mode: CapacityMode, minutes: number | null) => void;
  step: number;
  minOverride: number;
  maxOverride: number;
} {
  const view = useCapacityView();
  const profile = useProfile();
  const setBlocked = useSetBlockedWeekdays();
  const setOverrides = useSetCapacityOverrides();
  const [editing, setEditing] = useState<Weekday | null>(null);

  const blocked = useMemo(() => profile.data?.blockedWeekdays ?? [], [profile.data]);
  const overrides = useMemo(() => profile.data?.capacityOverrides ?? {}, [profile.data]);

  const { mutate: mutateBlocked } = setBlocked;
  const { mutate: mutateOverrides } = setOverrides;

  const settingsKnown = profile.data !== undefined;
  const save = useCallback(
    (weekday: Weekday, mode: CapacityMode, minutes: number | null) => {
      // Both lists are written whole: over an unread profile they would wipe the other days.
      if (!settingsKnown) {
        showToast('Ayarların okunamadı, gün değişmedi. Sayfayı yenileyip tekrar dene.', 'danger');
        return;
      }
      const nextBlocked =
        mode === 'closed' ? [...new Set([...blocked, weekday])] : blocked.filter((day) => day !== weekday);
      const { [weekday]: _dropped, ...kept } = overrides;
      const nextOverrides: Record<number, number> =
        mode === 'manual' && minutes !== null ? { ...overrides, [weekday]: minutes } : mode === 'auto' ? kept : { ...overrides };

      const onError = (error: Error) => showToast(`${describeError(error).message} Ayar geri alındı.`, 'danger');
      const blockedChanged = nextBlocked.length !== blocked.length || nextBlocked.some((day, i) => day !== blocked[i]);
      if (blockedChanged) mutateBlocked(nextBlocked, { onError });
      if (JSON.stringify(nextOverrides) !== JSON.stringify(overrides)) mutateOverrides(nextOverrides, { onError });

      showToast(
        mode === 'closed'
          ? `${WEEKDAY_LABEL[weekday]} kapatıldı; plan o güne iş koymayacak.`
          : mode === 'manual'
            ? `${WEEKDAY_LABEL[weekday]} için ${formatMinutes(minutes ?? 0)} ayarlandı.`
            : `${WEEKDAY_LABEL[weekday]} yeniden otomatik.`,
        'success',
      );
      setEditing(null);
    },
    [blocked, overrides, mutateBlocked, mutateOverrides, settingsKnown],
  );

  return {
    ...view,
    isLoading: view.isLoading || profile.isPending,
    isSaving: setBlocked.isPending || setOverrides.isPending,
    editing,
    onEdit: (weekday) => setEditing((current) => (current === weekday ? null : weekday)),
    onCloseEditor: () => setEditing(null),
    save,
    step: OVERRIDE_STEP,
    minOverride: MIN_OVERRIDE,
    maxOverride: MAX_OVERRIDE,
  };
}

export type CapacityController = ReturnType<typeof useLearnedCapacity>;
