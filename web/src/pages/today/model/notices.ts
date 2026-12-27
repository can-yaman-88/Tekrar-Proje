/**
 * What Bugün may have to say above the day's work. Only one line shows at a
 * time: the first in this order; the others wait behind "2 uyarı daha".
 */
export type NoticeId = 'stale' | 'setup' | 'pressure' | 'question' | 'late' | 'school' | 'gap' | 'drafts';

export interface Notice {
  id: NoticeId;
  tone: 'danger' | 'warning' | 'info';
  title: string;
}

export interface NoticeFacts {
  /** The board failed to refresh and shows what it had. */
  isStale: boolean;
  /** The first run, left halfway: its next question. */
  setupNext: string | null;
  /** A hand-in that will not fit in the time left. */
  hasPressure: boolean;
  questions: { count: number; urgent: boolean };
  late: number;
  schoolUpdates: number;
  /** Days since the last report; null when there is none yet. */
  daysSinceReport: number | null;
  cardDrafts: number;
}

export function noticesOf(facts: NoticeFacts): Notice[] {
  const notices: (Notice | false)[] = [
    facts.isStale && { id: 'stale', tone: 'danger', title: 'Liste yenilenemedi, son yüklenen hâlini görüyorsun' },
    facts.setupNext !== null && { id: 'setup', tone: 'info', title: `İlk haftanı kurmaya devam et: ${facts.setupNext}` },
    facts.hasPressure && { id: 'pressure', tone: 'warning', title: 'Bir teslime vaktin yetmiyor' },
    facts.questions.count > 0 && {
      id: 'question',
      tone: facts.questions.urgent ? 'warning' : 'info',
      title: facts.questions.count === 1 ? 'Claude sana bir şey sordu' : `Claude sana ${facts.questions.count} şey sordu`,
    },
    facts.late > 0 && { id: 'late', tone: 'warning', title: `${facts.late} geciken iş var` },
    facts.schoolUpdates > 0 && { id: 'school', tone: 'info', title: `Okuldan ${facts.schoolUpdates} yeni güncelleme var` },
    // A new student has nothing to catch up on: "Günü kapat" below is enough.
    facts.daysSinceReport !== null &&
      facts.daysSinceReport > 1 && { id: 'gap', tone: 'info', title: `${facts.daysSinceReport} gündür günü kapatmadın` },
    facts.cardDrafts > 0 && { id: 'drafts', tone: 'info', title: `${facts.cardDrafts} kart taslağı onayını bekliyor` },
  ];
  return notices.filter((notice) => notice !== false);
}
