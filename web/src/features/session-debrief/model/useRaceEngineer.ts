import { type DebriefCause, type DebriefQuestionResponse, SESSION_CAUSES } from '@contracts/session-coach.contract';
import { bookDecision, chipsFor, coachStepLabel, MAX_OPEN_MISTAKES_PER_TOPIC, stopHeadline, templateQuestion } from '@domain/session-coach';
import { useModuleOpen, useStudyStyle } from '@entities/profile';
import { type PendingDebrief, useDebriefQuestion } from '@entities/session-coach';
import { useTopicMistakes } from '@entities/topic-mistake';
import { useMemo, useState } from 'react';
import type { RecordDebriefVariables } from './useRecordDebrief';

/** The note's sentence, one line: what the database keeps. */
export const DEBRIEF_SENTENCE_MAX = 300;

/**
 * check: the work is open and the session did not overrun — first, did it
 *        get done? (A "yes" is the student ticking it, not a guess.)
 * ask:   the question, the chips and one line of their own words.
 */
export type EngineerPhase = 'check' | 'ask';

export type EngineerHint = 'book' | 'note' | 'vague' | 'session_cause' | 'chip_only' | 'topic_full' | 'empty';

/** What saving will do with what is on the card now, in words the card shows. */
export const HINT_TEXT: Record<EngineerHint, string> = {
  book: 'Hata defterine yazılır: bu konuya bir dahaki dönüşünde karşına çıkar.',
  note: 'Akşamki değerlendirmene not olarak düşer.',
  vague: 'Genel kaldı. Deftere somut hata girer: tam olarak ne yanlış gitti? Böyle kaydedersen akşamki değerlendirmene not olarak düşer.',
  session_cause: 'Oturumla ilgili bir neden: deftere değil, akşamki değerlendirmene not olarak düşer.',
  chip_only: 'Yalnızca neden seçtin: not olarak kaydedilir. Bir cümle eklersen hata defterine de yazılabilir.',
  topic_full: `Bu konuda zaten ${MAX_OPEN_MISTAKES_PER_TOPIC} açık madde var; cümlen not olarak kalır. Birini “Çözdüm” deyip kapatırsan yer açılır.`,
  empty: 'Bir neden seç ya da bir cümle yaz.',
};

export function engineerHint(cause: DebriefCause | null, text: string, openCount: number | null, bookOpen = true): EngineerHint {
  const decision = bookDecision(cause, text);
  if (decision === 'no_sentence' && cause === null) return 'empty';
  // Defter turned off: whatever is written stays a note, and the book is not mentioned.
  if (!bookOpen) return 'note';
  // A session cause never becomes an entry, with or without a sentence.
  if (cause !== null && SESSION_CAUSES.includes(cause)) return 'session_cause';
  if (decision === 'no_sentence') return 'chip_only';
  if (decision === 'vague') return 'vague';
  return openCount !== null && openCount >= MAX_OPEN_MISTAKES_PER_TOPIC ? 'topic_full' : 'book';
}

/**
 * One Yarış Mühendisi card, for one stop. The template question is on screen
 * at once; the model's sharper one takes its place only while the student has
 * not started answering — the card never changes under their hands.
 */
export function useRaceEngineer(pending: PendingDebrief) {
  const studyStyle = useStudyStyle();
  const [phase, setPhase] = useState<EngineerPhase>(pending.trigger === 'unfinished' ? 'check' : 'ask');
  const [cause, setCause] = useState<DebriefCause | null>(null);
  const [text, setText] = useState('');
  const [completed, setCompleted] = useState(pending.done);
  // The question the student is answering; frozen once they start.
  const [frozen, setFrozen] = useState<DebriefQuestionResponse | null>(null);

  const template: DebriefQuestionResponse = useMemo(
    () => ({ question: templateQuestion(pending.step, pending.trigger, studyStyle), chips: chipsFor(pending.step), source: 'template' }),
    [pending.step, pending.trigger, studyStyle],
  );
  const asked = useDebriefQuestion(
    phase === 'ask'
      ? {
          key: pending.key,
          taskId: pending.taskId,
          trigger: pending.trigger,
          estimateMinutes: pending.estimate,
          actualMinutes: pending.actual,
        }
      : null,
  );
  const shown = frozen ?? asked.data ?? template;
  const touched = cause !== null || text.trim().length > 0;
  const freeze = () => {
    if (frozen === null) setFrozen(shown);
  };

  const openEntries = useTopicMistakes(pending.topicId).data;
  const openCount = openEntries ? openEntries.filter((entry) => entry.resolvedAt === null).length : null;
  const bookOpen = useModuleOpen('notebook');
  const hint = engineerHint(cause, text, openCount, bookOpen);
  const decision = bookDecision(cause, text);

  /** The note to save, under ids chosen here; null while it says nothing. */
  const toSave = (): RecordDebriefVariables | null => {
    const body = text.replace(/\s+/g, ' ').trim();
    if (cause === null && body.length < 2) return null;
    const toBook = bookOpen && decision === 'book';
    return {
      input: {
        id: crypto.randomUUID(),
        taskId: pending.taskId,
        on: pending.on,
        reason: pending.trigger,
        estimate: pending.estimate,
        actual: pending.actual,
        cause,
        body: body.length >= 2 ? body.slice(0, DEBRIEF_SENTENCE_MAX) : null,
        question: shown.question,
        toBook,
        mistakeId: toBook ? crypto.randomUUID() : null,
      },
      display: {
        taskTitle: pending.title,
        topicId: pending.topicId,
        topicTitle: pending.topicTitle,
        courseLabel: pending.courseLabel,
      },
    };
  };

  return {
    pending,
    phase,
    headline: stopHeadline(pending.estimate, pending.actual),
    stepLabel: coachStepLabel(pending.step, studyStyle),
    question: shown.question,
    /** The model wrote it (not the template). */
    isModelQuestion: shown.source === 'model',
    isAsking: phase === 'ask' && asked.isFetching && !touched && frozen === null,
    chips: shown.chips,
    cause,
    onPickCause: (next: DebriefCause) => {
      freeze();
      setCause((current) => (current === next ? null : next));
    },
    text,
    onChangeText: (next: string) => {
      freeze();
      setText(next.replace(/[\r\n]+/g, ' ').slice(0, DEBRIEF_SENTENCE_MAX));
    },
    hint,
    hintText: HINT_TEXT[hint],
    canSave: hint !== 'empty',
    saveLabel: decision === 'book' && hint === 'book' ? 'Deftere yaz' : 'Not olarak kaydet',
    toSave,
    /** The work is done — the student says so, and ticks it. */
    isDone: completed,
    markCompleted: () => setCompleted(true),
    /** "Yarıda kaldı": on to the question. */
    onUnfinished: () => setPhase('ask'),
  };
}

export type RaceEngineerController = ReturnType<typeof useRaceEngineer>;
