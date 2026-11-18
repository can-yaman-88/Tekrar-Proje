/** "az önce", "12 dk önce", "3 saat önce", "dün 14:20", "28 Eki 09:05" — when a version was kept. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const at = new Date(iso);
  const minutes = Math.round((now - at.getTime()) / 60_000);
  if (minutes < 1) return 'az önce';
  if (minutes < 60) return `${minutes} dk önce`;
  const clock = at.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at.getTime() >= startOfToday) return minutes < 180 ? `${Math.round(minutes / 60)} saat önce` : `bugün ${clock}`;
  if (at.getTime() >= startOfToday - 86_400_000) return `dün ${clock}`;
  const sameYear = at.getFullYear() === today.getFullYear();
  return `${at.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} ${clock}`;
}
