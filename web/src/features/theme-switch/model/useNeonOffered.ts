import { selectUserCreatedAt, useSessionStore } from '@entities/session';
import { useThemeStore } from '@shared/ui';

/** Accounts opened from here on are not shown the neon skin; the ones that knew it keep it. */
export const NEON_UNTIL = '2026-12-27T00:00:00Z';

/** Whether the green neon skin is offered here: to accounts from before NEON_UNTIL, and wherever it is on. */
export function useNeonOffered(): boolean {
  const createdAt = useSessionStore(selectUserCreatedAt);
  const isOn = useThemeStore((s) => s.skin === 'neon');
  return isOn || (createdAt != null && Date.parse(createdAt) < Date.parse(NEON_UNTIL));
}
