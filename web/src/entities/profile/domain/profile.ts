import type { BooxPageSize, QuizSettings } from '@contracts/assistant.contract';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import type { StudyStyle } from '@domain/study-style';
import type { AppModuleId } from '@shared/config';

export type { BooxPageSize, QuizSettings };

export interface Profile {
  id: string;
  displayName: string | null;
  timezone: string;
  /** Chosen model id; null means the project default. */
  llmModel: string | null;
  /**
   * The student's own provider key lives in Vault and never comes back to the
   * device. These two fields are all the app ever learns about it: enough to
   * show "a key is set, and it ends in 1a2b".
   */
  llmKeyHint: string | null;
  llmKeySetAt: string | null;
  /** When false, the Monday cron skips this student. */
  autoWeeklyPlan: boolean;
  /**
   * ISO weekdays (1 = Monday) the student can never study on. Their capacity is
   * zero everywhere, so no planner may put work on them.
   */
  blockedWeekdays: number[];
  /**
   * The student's own minutes per ISO weekday, where they know better than the
   * history. Every planner obeys it; a blocked weekday still wins.
   */
  capacityOverrides: Record<number, number>;
  /** Local hour the server pushes the day's due reviews; null = no push reminders. */
  reviewPushHour: number | null;
  /** Kartlar: new flashcards introduced a day at most; 0 = only reviews. */
  cardNewPerDay: number;
  /**
   * Kartlar' "Otomatik kart": every mistake-book entry with its "Doğrusu" and
   * every wrong answer of a canvas quiz makes a card (off by default).
   */
  cardsFromMistakes: boolean;
  /**
   * Settings' "Sınavları otomatik PDF olarak kaydet": every exam the assistant
   * writes is kept as a PDF on its topic (off by default); undefined = a
   * database from before the setting.
   */
  autoSaveExams: boolean | undefined;
  /**
   * How hard every model call thinks (Settings, beside the model); null lets
   * each model think as it does by default; undefined = a database from
   * before the setting.
   */
  llmEffort: ReasoningEffort | null | undefined;
  /**
   * Default PDF page size for BOOX e-ink layout (A4 default, A5, Letter);
   * undefined = a database from before the setting.
   */
  booxPageSize?: BooxPageSize | undefined;
  /** Active day window start HH:MM (default 08:00); undefined = database not migrated yet. */
  dayWindowStart?: string | undefined;
  /** Active day window end HH:MM (default 22:00; <= start wraps past midnight); undefined = not migrated yet. */
  dayWindowEnd?: string | undefined;
  /** Saved default preferences for quiz & material generation (7.4); undefined = not migrated yet. */
  quizSettings?: QuizSettings | undefined;
  /**
   * Modül kapatma: the parts of the app the student hid from their menu and
   * pages (display only); empty = everything shows; undefined = not migrated yet.
   */
  hiddenModules?: readonly AppModuleId[] | undefined;
  /** Çalışma düzeni: which steps a topic goes through; undefined = not migrated yet. */
  studyStyle?: StudyStyle | undefined;
}

/** What changing the study style did to the topics already worked on. */
export interface StudyStyleChange {
  /** Finished topics that stay finished under the style they were finished in. */
  kept: number;
  /** Topics that count as finished in the new style; their first review is set. */
  started: number;
}
