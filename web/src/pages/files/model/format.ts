import type { IsoDate } from '@contracts/enums.contract';
import type { LibraryFile } from '@entities/attachment';
import { diffInDays, formatShortDate, localDateOf } from '@shared/lib/date';

/** "Bugün", "Dün", "3 gün önce", "12 Eki". */
export function addedLabel(createdAt: string, today: IsoDate): string {
  const day = localDateOf(createdAt);
  const ago = diffInDays(day, today);
  if (ago <= 0) return 'Bugün';
  if (ago === 1) return 'Dün';
  if (ago < 7) return `${ago} gün önce`;
  return formatShortDate(day);
}

/** "Fizik II › Gauss Yasası", "Fizik II", "Okuma › Suç ve Ceza", "Genel" — and the task it was added to. */
export function placeOf(file: LibraryFile): string {
  if (file.projectId) return file.projectPageTitle ? `${file.projectTitle ?? 'Proje'} › ${file.projectPageTitle}` : `${file.projectTitle ?? 'Proje'} · proje`;
  if (!file.courseName) return 'Genel';
  return file.topicTitle ? `${file.courseName} › ${file.topicTitle}` : `${file.courseName} · dersin geneli`;
}

