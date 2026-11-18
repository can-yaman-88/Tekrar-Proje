import type { IsoDate } from '@contracts/enums.contract';
import { diffInDays, formatShortDate, localDateOf } from '@shared/lib/date';

/** "Bugün", "Dün", "3 gün önce", "12 Eki": when a note last changed. */
export function changedLabel(at: string, today: IsoDate): string {
  const day = localDateOf(at);
  const ago = diffInDays(day, today);
  if (ago <= 0) return 'Bugün';
  if (ago === 1) return 'Dün';
  if (ago < 7) return `${ago} gün önce`;
  return formatShortDate(day);
}
