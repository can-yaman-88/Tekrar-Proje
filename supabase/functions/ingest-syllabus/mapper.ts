// Deterministic normalisation of the LLM's syllabus reading into database rows.
// Everything the model gets wrong (bad dates, duplicate topics, silly weights)
// is dropped here with a warning rather than reaching the database.
import type { FoundDeadline, FoundExam, SyllabusExtraction, SyllabusFindings } from '../_shared/contracts/syllabus.contract.ts';
import type { ExamKind, IsoDate } from '../_shared/contracts/enums.contract.ts';
import { addDays, diffInDays } from '../_shared/domain/dates.ts';

export type TopicRow = {
  title: string;
  week_number: number | null;
  position: number;
  /** The reader's guess; the student can switch it on the course page. */
  in_study_cycle: boolean;
};
export type ExamRow = {
  kind: ExamKind;
  title: string;
  exam_date: IsoDate;
  start_time: null;
  weight_percent: number | null;
  topic_weeks: number[];
};
export type SyllabusPayload = {
  course: { name: string; code: string | null; color_hex: null; term_start_date: IsoDate | null };
  topics: TopicRow[];
  exams: ExamRow[];
};

/** A course that is there already, and how far each of its weeks is filled. */
export interface TargetCourse {
  name: string;
  code: string | null;
  lastPositions: ReadonlyMap<number | null, number>;
}

/**
 * Has the rows join a course that is there already. Its topics come after the
 * ones the week holds: two topics on one place would drop the second. A course
 * the student picked keeps the name and code they gave it.
 */
export function mergeInto(payload: SyllabusPayload, target: TargetCourse, picked: boolean): void {
  payload.course.name = target.name;
  if (picked && target.code) payload.course.code = target.code;
  for (const topic of payload.topics) topic.position += (target.lastPositions.get(topic.week_number) ?? -1) + 1;
}

export interface MappedSyllabus {
  payload: SyllabusPayload | null;
  /** The same exams, and the hand-ins, for the student to go over first; an undated one is kept here. */
  findings: SyllabusFindings;
  warnings: string[];
}

export interface MapOptions {
  /** The exams go to the student first: none is written, and an undated one is no reason for a warning. */
  review?: boolean;
}

const MAX_TOPICS = 100;
const MAX_EXAMS = 25;
const MAX_DEADLINES = 40;
const MAX_WEEK = 30;
/** An exam date this far from today is a misread year, not a real exam. */
const MAX_PAST_DAYS = 400;
const MAX_FUTURE_DAYS = 800;
/** Titles that mean "laboratory", whatever kind the model assigned to them. */
const LAB_TITLE = /\b(lab|labs|laboratory|laboratuvar|laboratuar)\b/i;

const trim = (value: string | null, max: number): string | null => {
  const text = value?.trim().replace(/\s+/g, ' ') ?? '';
  return text === '' ? null : text.slice(0, max);
};

/**
 * Week titles that are nothing to study whatever the model said: the course's
 * own introduction, an exam week, a holiday, a presentation or review week.
 * Whole-title matches only — "Introduction to thermodynamics" is a subject.
 */
const NOT_STUDY_TITLES: readonly RegExp[] = [
  /^(course )?(introduction|overview|orientation)( to the course)?$/,
  /^(course )?syllabus( overview| review)?$/,
  /^(ders(in|e)? )?(giriş|tanıtım|tanıtımı)$/,
  /^(izlence|dersin işlenişi)$/,
  /^(midterm|final|quiz|vize|ara ?sınav|bütünleme|make ?up)( exam| sınavı)?( \d+)?( week| haftası)?$/,
  /^(sınav|sınavlar|exam|exams)( week| haftası)?$/,
  /(^| )(holiday|tatil|bayramı?|no class|ders yok)( |$)/,
  /^(general review|review|genel tekrar|tekrar)( week| haftası)?$/,
  /^(project presentations?|presentations|proje sunumları|sunumlar)$/,
];

const tidy = (title: string): string =>
  title
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** False for a row the study loop should leave alone; the model's guess, overruled by the obvious. */
export const isStudyTopic = (title: string, modelSays: boolean): boolean => {
  if (!modelSays) return false;
  // Both casings: Turkish lowers "SINAV" to "sınav" but "MIDTERM" to "mıdterm".
  const forms = [tidy(title.toLocaleLowerCase('tr-TR')), tidy(title.toLowerCase())];
  return !NOT_STUDY_TITLES.some((pattern) => forms.some((form) => pattern.test(form)));
};

const validWeek = (week: number | null): number | null =>
  week === null || !Number.isFinite(week) || week < 1 || week > MAX_WEEK ? null : Math.trunc(week);

const isIsoDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/**
 * Syllabi often date exams by week ("Midterm: 8. hafta"). With week 1's date
 * known, such an exam lands on the Sunday of that week — the end of the week it
 * belongs to, so nothing is scheduled past it.
 */
function sundayOfWeek(termStart: IsoDate, week: number): IsoDate {
  const weekMonday = addDays(termStart, (week - 1) * 7);
  const weekday = new Date(`${weekMonday}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const daysToSunday = weekday === 0 ? 0 : 7 - weekday;
  return addDays(weekMonday, daysToSunday);
}

/** A weight the database accepts, else null: "500 %" is not a weight. */
const validWeight = (weight: number | null): number | null =>
  weight !== null && Number.isFinite(weight) && weight > 0 && weight <= 100 ? weight : null;

const isPlausible = (today: IsoDate, date: IsoDate): boolean => {
  const offset = diffInDays(today, date);
  return offset >= -MAX_PAST_DAYS && offset <= MAX_FUTURE_DAYS;
};

export function mapSyllabus(extraction: SyllabusExtraction, today: IsoDate, { review = false }: MapOptions = {}): MappedSyllabus {
  const warnings: string[] = [];
  const findings: { exams: FoundExam[]; deadlines: FoundDeadline[] } = { exams: [], deadlines: [] };

  const courseName = trim(extraction.course.name, 120);
  if (!courseName) return { payload: null, findings, warnings: ['Ders adı okunamadı.'] };

  const statedTermStart = extraction.course.termStartDate?.trim() ?? '';
  const termStart = isIsoDate(statedTermStart) ? statedTermStart : null;

  // --- topics: de-duplicated, ordered, positioned within their week
  const seenTitles = new Set<string>();
  const positionByWeek = new Map<number | null, number>();
  const topics: TopicRow[] = [];
  let droppedTopics = 0;

  for (const topic of extraction.topics) {
    if (topics.length >= MAX_TOPICS) break;
    const title = trim(topic.title, 200);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seenTitles.has(key)) {
      droppedTopics++;
      continue;
    }
    seenTitles.add(key);
    const week = validWeek(topic.weekNumber);
    const position = positionByWeek.get(week) ?? 0;
    positionByWeek.set(week, position + 1);
    topics.push({ title, week_number: week, position, in_study_cycle: isStudyTopic(title, topic.isStudyContent !== false) });
  }
  if (droppedTopics > 0) warnings.push(`${droppedTopics} tekrar eden konu atlandı.`);

  // --- exams: a usable date is mandatory, everything else is optional
  const exams: ExamRow[] = [];
  const seenExams = new Set<string>();

  for (const exam of extraction.exams) {
    if (exams.length >= MAX_EXAMS) break;
    // Labs are the student's own business: never imported, never warned about.
    if (exam.kind === 'lab' || LAB_TITLE.test(exam.title)) continue;
    const title = trim(exam.title, 120) ?? exam.kind;
    const stated = exam.date?.trim() ?? '';
    const week = validWeek(exam.weekNumber);

    const topicWeeks = [...new Set(exam.coversWeeks.map(validWeek).filter((w): w is number => w !== null))];

    // A real date wins; otherwise a week number plus the term start gives one.
    let date = isIsoDate(stated) ? stated : '';
    const estimated = !date && week !== null && termStart !== null;
    if (!date && week !== null && termStart !== null) date = sundayOfWeek(termStart, week);
    const plausible = date !== '' && isPlausible(today, date);
    const found: FoundExam = {
      kind: exam.kind,
      title,
      date: plausible ? date : null,
      estimated: plausible && estimated,
      weightPercent: validWeight(exam.weightPercent),
      topicWeeks,
    };
    const key = `${title.toLowerCase()}|${found.date ?? ''}`;
    if (seenExams.has(key)) continue;
    seenExams.add(key);
    findings.exams.push(found);
    if (review) continue;

    if (estimated) warnings.push(`"${title}" tarihi yazmıyordu; ${week}. haftanın pazarına (${date}) konuldu.`);
    if (!date) {
      warnings.push(
        week === null
          ? `"${title}" için tarih okunamadı, sınav eklenmedi.`
          : `"${title}" yalnızca hafta numarasıyla verilmiş ama dönem başlangıcı bilinmiyor, sınav eklenmedi.`,
      );
      continue;
    }
    if (!plausible) {
      warnings.push(`"${title}" tarihi (${date}) mantıklı görünmedi, sınav eklenmedi.`);
      continue;
    }
    exams.push({ kind: exam.kind, title, exam_date: date, start_time: null, weight_percent: found.weightPercent, topic_weeks: topicWeeks });
  }

  // --- hand-ins: always the student's to approve, so an undated one is kept too
  const seenDeadlines = new Set<string>();
  for (const deadline of extraction.deadlines ?? []) {
    if (findings.deadlines.length >= MAX_DEADLINES) break;
    const title = trim(deadline.title, 200);
    if (!title || LAB_TITLE.test(title)) continue;
    const stated = deadline.date?.trim() ?? '';
    const week = validWeek(deadline.weekNumber);
    let date = isIsoDate(stated) ? stated : '';
    const estimated = !date && week !== null && termStart !== null;
    if (!date && week !== null && termStart !== null) date = sundayOfWeek(termStart, week);
    const plausible = date !== '' && isPlausible(today, date);
    const key = `${title.toLowerCase()}|${plausible ? date : ''}`;
    if (seenDeadlines.has(key)) continue;
    seenDeadlines.add(key);
    findings.deadlines.push({
      kind: deadline.kind,
      title,
      date: plausible ? date : null,
      estimated: plausible && estimated,
      weightPercent: validWeight(deadline.weightPercent),
    });
  }

  if (topics.length === 0) warnings.push('Haftalık konu listesi bulunamadı.');
  if (review ? findings.exams.length === 0 : exams.length === 0) {
    warnings.push('Sınav tarihi bulunamadı. Ders sayfasından elle ekleyebilirsin.');
  }

  return {
    payload: {
      course: {
        name: courseName,
        code: trim(extraction.course.code, 20),
        color_hex: null,
        term_start_date: termStart,
      },
      topics,
      exams,
    },
    findings,
    warnings,
  };
}
