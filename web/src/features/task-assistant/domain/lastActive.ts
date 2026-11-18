import type { IsoDate } from '@contracts/enums.contract';
import { diffInDays, formatShortDate, localDateOf } from '@shared/lib/date';

/** "bugün", "dün", "3 gün önce", then "12 Eki": when a conversation last moved. */
export function lastActiveLabel(timestamp: string, today: IsoDate): string {
  const day = localDateOf(timestamp);
  const ago = diffInDays(day, today);
  if (ago <= 0) return 'bugün';
  if (ago === 1) return 'dün';
  if (ago < 7) return `${ago} gün önce`;
  return formatShortDate(day);
}
