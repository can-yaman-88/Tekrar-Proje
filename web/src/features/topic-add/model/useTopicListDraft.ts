import { useMemo, useState } from 'react';
import { hasWeekLikeNumbers, MAX_TITLE, MAX_WEEK, parseTopicList, type SkipReason, spreadOverWeeks, topicsPerWeekFor } from '../domain/parse-topic-list';

export interface TopicDraftRow {
  key: number;
  title: string;
  weekNumber: number | null;
  include: boolean;
  skip: SkipReason | null;
}

type RowEdit = Partial<Pick<TopicDraftRow, 'title' | 'weekNumber' | 'include'>>;

/**
 * A pasted list on its way to becoming topics: read as it is typed, each row
 * open to correction. New text starts the corrections over, because they
 * belonged to the rows that were there.
 */
export function useTopicListDraft(existingTitles: readonly string[] = []) {
  const [text, setText] = useState('');
  const [numbersAreWeeks, setNumbersAreWeeks] = useState(true);
  const [spread, setSpread] = useState(true);
  const [perWeek, setPerWeek] = useState<number | null>(null);
  const [edits, setEdits] = useState<Readonly<Record<number, RowEdit>>>({});

  const list = useMemo(() => parseTopicList(text, { numbersAreWeeks, existingTitles }), [text, numbersAreWeeks, existingTitles]);
  const canReadNumbers = useMemo(() => hasWeekLikeNumbers(text), [text]);
  const included = list.lines.map((line, index) => edits[index]?.include ?? line.skip === null);
  const count = included.filter(Boolean).length;
  const spreadBy = perWeek ?? topicsPerWeekFor(count);

  const base = list.lines.map((line, index) => ({ key: index, title: line.title, weekNumber: line.weekNumber, include: included[index] ?? false, skip: line.skip }));
  const placed = list.weeks === 'none' && spread ? spreadOverWeeks(base, spreadBy, (row) => row.include) : base;
  const rows: TopicDraftRow[] = placed.map((row) => {
    const edit = edits[row.key];
    return { ...row, title: edit?.title ?? row.title, weekNumber: edit && 'weekNumber' in edit ? (edit.weekNumber ?? null) : row.weekNumber };
  });

  return {
    text,
    onText: (value: string) => {
      setText(value);
      setEdits({});
      setPerWeek(null);
    },
    rows,
    truncated: list.truncated,
    /** Shown only when the lines start with numbers that could be weeks. */
    numbers: canReadNumbers ? { on: numbersAreWeeks, onChange: setNumbersAreWeeks } : null,
    /** Shown only when the list says nothing about weeks. */
    spreading:
      list.weeks === 'none' && list.lines.length > 0
        ? { on: spread, onChange: setSpread, perWeek: spreadBy, onPerWeek: (value: number) => setPerWeek(Math.min(10, Math.max(1, value))) }
        : null,
    onEdit: (key: number, edit: RowEdit) => setEdits((current) => ({ ...current, [key]: { ...current[key], ...edit } })),
    /** What would be written: ticked rows with a name. */
    topics: rows
      .filter((row) => row.include && row.title.trim().length > 0)
      .map((row) => ({ title: row.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE), weekNumber: row.weekNumber })),
    reset: () => {
      setText('');
      setEdits({});
      setPerWeek(null);
    },
  };
}

export type TopicListDraft = ReturnType<typeof useTopicListDraft>;

/** A week typed into a small box: empty means none, anything outside the term is ignored. */
export function weekFromInput(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const week = Number(trimmed);
  return Number.isInteger(week) && week >= 1 && week <= MAX_WEEK ? week : undefined;
}
