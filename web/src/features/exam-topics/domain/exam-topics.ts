/** A topic as the exam's topic list shows it. */
export interface ExamTopicOption {
  id: string;
  title: string;
  weekNumber: number | null;
  inStudyCycle: boolean;
}

/** One syllabus week of a course, in the order the syllabus lists it. */
export interface WeekGroup {
  key: string;
  week: number | null;
  label: string;
  topics: ExamTopicOption[];
}

/** The course's topics by week; topics come in syllabus order, so the weeks do too. */
export function groupByWeek(topics: readonly ExamTopicOption[]): WeekGroup[] {
  const groups = new Map<string, WeekGroup>();
  for (const topic of topics) {
    const key = topic.weekNumber === null ? 'none' : String(topic.weekNumber);
    const group = groups.get(key) ?? {
      key,
      week: topic.weekNumber,
      label: topic.weekNumber === null ? 'Haftası belirsiz' : `${topic.weekNumber}. hafta`,
      topics: [],
    };
    group.topics.push(topic);
    groups.set(key, group);
  }
  // Weekless topics last: they have no place in the syllabus to sit in.
  return [...groups.values()].sort((a, b) => (a.week ?? Number.MAX_SAFE_INTEGER) - (b.week ?? Number.MAX_SAFE_INTEGER));
}

/** Ticks every one of `ids`, or — when all of them are ticked already — none. */
export function toggleAll(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  const allIn = ids.length > 0 && ids.every((id) => next.has(id));
  for (const id of ids) {
    if (allIn) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** "1–3, 5. hafta": the weeks of the linked topics, runs folded together. */
export function weeksLabel(weeks: readonly (number | null)[]): string | null {
  const sorted = [...new Set(weeks.filter((week): week is number => week !== null))].sort((a, b) => a - b);
  const first = sorted[0];
  if (first === undefined) return null;
  const runs: string[] = [];
  let start = first;
  let previous = start;
  for (const week of [...sorted.slice(1), Number.NaN]) {
    if (week === previous + 1) {
      previous = week;
      continue;
    }
    runs.push(start === previous ? `${start}` : `${start}–${previous}`);
    start = week;
    previous = week;
  }
  return `${runs.join(', ')}. hafta`;
}

