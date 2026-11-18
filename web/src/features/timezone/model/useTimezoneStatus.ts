import type { IsoDate } from '@contracts/enums.contract';
import { useProfile, useSetTimezone } from '@entities/profile';
import { deviceTimezone, todayInZone, zoneOffsetLabel } from '@shared/lib/date';
import { describeError, toAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';

export type TimezoneState = 'loading' | 'error' | 'synced' | 'differs' | 'browser-unknown';

export interface TimezoneStatus {
  state: TimezoneState;
  browserZone: string | null;
  browserOffset: string | null;
  profileZone: string | null;
  profileOffset: string | null;
  /** The day the server counts as today for this student (`user_today`). */
  studentToday: IsoDate | null;
  errorMessage: string | null;
  isSyncing: boolean;
  retry: () => void;
  /** Writes this browser's zone to the profile. */
  adoptBrowserZone: () => void;
}

/**
 * How the profile's timezone compares with this browser's. The app writes it
 * on every sign-in already (core/bootstrap/useTimezoneSync); this is for
 * seeing it, and for trying again when that write was refused.
 */
export function useTimezoneStatus(): TimezoneStatus {
  const profile = useProfile();
  const setTimezone = useSetTimezone();
  const browserZone = deviceTimezone();
  const profileZone = profile.data?.timezone ?? null;

  const state: TimezoneState = profile.isPending
    ? 'loading'
    : profile.isError
      ? 'error'
      : browserZone === null
        ? 'browser-unknown'
        : browserZone === profileZone
          ? 'synced'
          : 'differs';

  return {
    state,
    browserZone,
    browserOffset: browserZone ? zoneOffsetLabel(browserZone) : null,
    profileZone,
    profileOffset: profileZone ? zoneOffsetLabel(profileZone) : null,
    studentToday: profileZone ? todayInZone(profileZone) : null,
    errorMessage: profile.isError ? describeError(profile.error).message : null,
    isSyncing: setTimezone.isPending,
    retry: () => void profile.refetch(),
    adoptBrowserZone: () => {
      if (!browserZone) return;
      setTimezone.mutate(browserZone, {
        onSuccess: () => showToast(`Saat dilimin ${browserZone} olarak kaydedildi.`, 'success'),
        onError: (error) =>
          showToast(
            toAppError(error).kind === 'validation'
              ? 'Sunucu bu saat dilimini tanımadı; profilindeki değer korunuyor.'
              : describeError(error).message,
            'danger',
          ),
      });
    },
  };
}
