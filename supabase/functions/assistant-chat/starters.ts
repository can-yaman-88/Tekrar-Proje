// "Bugün ne yapmalıyım?": what a new conversation opens with.
//
// Read from the student's real state, by code, without the model: an exam
// coming with no topics, no term week, scores under 60 %, late work, a week
// that does not fit, reviews due, an exam within a week, days without a
// check-in. The most urgent four, each with the question a tap sends.
import type { StarterCard } from '../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { addDays, diffInDays } from '../_shared/domain/dates.ts';
import { WEAK_ACCURACY } from '../_shared/domain/spaced-repetition.ts';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { minutesLabel } from './tools/context.ts';
import { progressTopics, type StudyRecord, workload } from './tools/study-record.ts';
import { loadStudyRecord } from './tools/telemetry.ts';

const MAX_STARTERS = 4;
const EXAM_HORIZON_DAYS = 30;
const SPRINT_DAYS = 7;
const RECENT_SCORE_DAYS = 14;
const MIN_OVERDUE = 3;
const MIN_DUE_REVIEWS = 3;
const CHECKIN_GAP_DAYS = 3;
const TONE_RANK: Record<StarterCard['tone'], number> = { urgent: 0, warning: 1, info: 2 };

/** Every starter the state calls for, most urgent first. Pure: the rows are read already. */
export function chooseStarters(
  record: StudyRecord,
  facts: { coursesWithoutTermStart: number; lastCheckin: IsoDate | null },
): StarterCard[] {
  const { today } = record;
  const cards: StarterCard[] = [];
  const upcoming = record.exams
    .filter((exam) => exam.examDate >= today && diffInDays(today, exam.examDate) <= EXAM_HORIZON_DAYS)
    .sort((a, b) => a.examDate.localeCompare(b.examDate));

  const unscoped = upcoming.find((exam) => exam.topicIds.length === 0);
  if (unscoped) {
    const days = diffInDays(today, unscoped.examDate);
    cards.push({
      kind: 'exam_without_topics',
      tone: days <= SPRINT_DAYS ? 'urgent' : 'warning',
      title: `${unscoped.title}: konu kapsamı yok`,
      body: `${days} gün sonra; hangi konuları kapsadığı girilmediği için plan tahminle kurulur.`,
      prompt: `${unscoped.title} sınavı için önce konu kapsamını belirleyelim, sonra sınava kadar bir çalışma planı çıkar.`,
      needs: 'write',
    });
  }

  const sprint = upcoming.find((exam) => exam.topicIds.length > 0 && diffInDays(today, exam.examDate) <= SPRINT_DAYS);
  if (sprint) {
    const days = diffInDays(today, sprint.examDate);
    cards.push({
      kind: 'exam_soon',
      tone: 'urgent',
      title: `${sprint.title} ${days === 0 ? 'bugün' : `${days} gün sonra`}`,
      body: `${sprint.topicIds.length} konuyu kapsıyor; son hafta planı en zayıf konudan başlar.`,
      prompt: `${sprint.title} için son hafta sınav planını çıkar; en zayıf olduğum konulardan başla.`,
      needs: 'write',
    });
  }

  const week = workload(record, addDays(today, 6));
  if (week.gapMinutes > 0) {
    cards.push({
      kind: 'workload_gap',
      tone: 'urgent',
      title: 'Bu hafta sığmıyor',
      body: `Önümüzdeki 7 günde ${minutesLabel(week.workMinutes)} iş var, kapasiten ${minutesLabel(week.freeMinutes)}: ${minutesLabel(week.gapMinutes)} açık.`,
      prompt: 'Önümüzdeki 7 günün iş yükü kapasitemi aşıyor. Neyi nasıl sığdırabilirim, seçenekleri göster.',
      needs: null,
    });
  }

  const late = workload(record, addDays(today, -1)).items;
  if (late.length >= MIN_OVERDUE) {
    cards.push({
      kind: 'overdue',
      tone: 'warning',
      title: `${late.length} geciken görev`,
      body: `Toplam ${minutesLabel(late.reduce((sum, item) => sum + item.minutes, 0))}; en eskisi ${Math.max(...late.map((item) => item.daysLate))} gün gecikmiş.`,
      prompt: 'Geciken görevlerimi boş kapasiteme göre önümüzdeki günlere dağıt; sığmayan kalırsa söyle.',
      needs: 'write',
    });
  }

  const topics = progressTopics(record);
  const scoredSince = addDays(today, -RECENT_SCORE_DAYS);
  const lowScores = record.topics.filter((topic) => {
    const accuracy = topics.get(topic.id)?.lastAccuracy;
    if (accuracy === null || accuracy === undefined || accuracy >= WEAK_ACCURACY) return false;
    return record.tasks.some(
      (task) =>
        task.topicId === topic.id &&
        task.status === 'completed' &&
        task.correctCount !== null &&
        task.completedAt !== null &&
        task.completedAt.slice(0, 10) >= scoredSince,
    );
  });
  if (lowScores.length > 0) {
    cards.push({
      kind: 'low_accuracy',
      tone: 'warning',
      title: `${lowScores.length} konuda isabet %60'ın altında`,
      body: lowScores
        .slice(0, 3)
        .map((topic) => topic.title)
        .join(', '),
      prompt: 'Son sınavlarda isabetim düşük olan konuları hata defterimle birlikte analiz et ve bir telafi planı öner.',
      needs: null,
    });
  }

  if (facts.coursesWithoutTermStart > 0) {
    cards.push({
      kind: 'term_week_missing',
      tone: 'warning',
      title: 'Dönem haftası bilinmiyor',
      body: `${facts.coursesWithoutTermStart} dersin hangi haftada olduğu bilinmiyor; plan hangi konunun işlendiğini kestiremez.`,
      prompt: 'Derslerimin dönem haftası bilinmiyor. Kaçıncı haftada olduğumu sorup ayarlar mısın?',
      needs: 'write',
    });
  }

  const dueReviews = record.topics.filter((topic) => topic.nextReviewOn !== null && topic.nextReviewOn <= today);
  if (dueReviews.length >= MIN_DUE_REVIEWS) {
    cards.push({
      kind: 'reviews_due',
      tone: 'info',
      title: `${dueReviews.length} konunun tekrarı geldi`,
      body: dueReviews
        .slice(0, 3)
        .map((topic) => topic.title)
        .join(', '),
      prompt: 'Tekrarı gelen konularıma bak; hangilerine öncelik vermeliyim ve bu hafta nasıl yerleştiririm?',
      needs: null,
    });
  }

  const gap = facts.lastCheckin === null ? null : diffInDays(facts.lastCheckin, today);
  if (gap === null || gap >= CHECKIN_GAP_DAYS) {
    cards.push({
      kind: 'missing_checkins',
      tone: 'info',
      title: gap === null ? 'Henüz değerlendirme yok' : `${gap} gündür değerlendirme yok`,
      body: 'Ne yaptığını yazmadan plan, yapılan işi bilemiyor.',
      prompt: 'Son günlerde değerlendirme yazmadım. Planıma göre nerede olmam gerekiyordu, nerede kaldım? Özetle.',
      needs: null,
    });
  }

  return cards.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]).slice(0, MAX_STARTERS);
}

export async function loadStarters(deps: { user: TypedClient; userId: string }, today: IsoDate): Promise<StarterCard[]> {
  const [record, courses, logs] = await Promise.all([
    loadStudyRecord({ user: deps.user, userId: deps.userId, today }),
    deps.user.from('courses').select('id, term_start_date'),
    deps.user
      .from('daily_logs')
      .select('log_date')
      .eq('status', 'succeeded')
      .is('reverted_at', null)
      .lte('log_date', today)
      .order('log_date', { ascending: false })
      .limit(1),
  ]);
  if (courses.error) throw new HttpError('internal', 'Database error during load term starts.', { cause: courses.error });
  if (logs.error) throw new HttpError('internal', 'Database error during load check-ins.', { cause: logs.error });
  // A course without a start of its own borrows the semester's: only a term with no start at all is unknown.
  const anyStart = courses.data.some((course) => course.term_start_date !== null);
  return chooseStarters(record, {
    coursesWithoutTermStart: anyStart ? 0 : courses.data.length,
    lastCheckin: logs.data[0]?.log_date ?? null,
  });
}
