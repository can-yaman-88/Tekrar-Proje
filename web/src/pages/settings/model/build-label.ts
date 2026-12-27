/** "0.1.0 · fe7edeb · 16 Aralık 2026 11:16": what the running site was built from, in Istanbul time. */
export function buildLabel(version: string, commit: string, builtAt: string): string {
  const built = new Date(builtAt);
  const when = Number.isNaN(built.getTime())
    ? null
    : new Intl.DateTimeFormat('tr-TR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Istanbul',
      }).format(built);
  return [version, commit || null, when].filter(Boolean).join(' · ');
}
