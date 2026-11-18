import type { StudyCycleChange } from '@entities/topic';

/** What the switch did, in a sentence: removed work and work that stayed. */
export function describeStudyCycleChange(change: StudyCycleChange, inStudyCycle: boolean): string {
  const topics = change.topics === 1 ? 'Konu' : `${change.topics} konu`;
  if (inStudyCycle) {
    return `${topics} yeniden çalışma döngüsünde; haftalık plan ve tekrarlar onu da hesaba katar.`;
  }
  const parts = [`${topics} döngü dışı bırakıldı.`];
  if (change.tasksRemoved > 0) parts.push(`${change.tasksRemoved} plan görevi kaldırıldı.`);
  if (change.tasksKept > 0) {
    parts.push(`${change.tasksKept} görev duruyor: kendin eklediğin ya da başladığın işler silinmez.`);
  }
  return parts.join(' ');
}
