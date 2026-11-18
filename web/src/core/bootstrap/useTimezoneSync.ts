import { profileQueryOptions, profileRepository } from '@entities/profile';
import { selectUserId, useSessionStore } from '@entities/session';
import { deviceTimezone } from '@shared/lib/date';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

/**
 * Tells the server which timezone the student lives in.
 *
 * Every "which day was this" the server works out (`user_today`) — today's
 * tasks, the day a check-in's work happened, the day a session counts towards
 * capacity — hangs off the profile's timezone. Once per sign-in and page load,
 * the browser's zone is written if it differs. A name the database does not
 * know is refused there and simply left as it was; Ayarlar shows the
 * difference and can try again.
 */
export function useTimezoneSync(): void {
  const userId = useSessionStore(selectUserId);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (userId === null) return;
    const zone = deviceTimezone();
    if (zone === null) return;

    let cancelled = false;
    queryClient
      .ensureQueryData(profileQueryOptions())
      .then(async (profile) => {
        if (cancelled || profile.timezone === zone) return;
        await profileRepository.setTimezone(zone);
        // Today itself may have moved: everything that depends on it is refetched.
        await queryClient.invalidateQueries();
      })
      .catch(() => {
        // Offline or refused: the profile keeps its zone, and the next sign-in
        // or page load tries again.
      });
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient]);
}
