import { type BooxPageSize, BooxPageSizeSchema, type QuizSettings, QuizSettingsSchema } from '@contracts/assistant.contract';
import type { Json } from '@db';
import { parseCapacityOverrides } from '@domain/capacity';
import { isReasoningEffort, type ReasoningEffort } from '@domain/reasoning-effort';
import { normaliseDayWindow } from '@domain/schedule';
import { isStudyStyle, type StudyStyle } from '@domain/study-style';
import { BaseRepository } from '@shared/api/repository';
import { type AppModuleId, isAppModuleId } from '@shared/config';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import { z } from 'zod';
import type { Profile, StudyStyleChange } from '../domain/profile';

const PROFILE_SELECT =
  'id, display_name, timezone, llm_model, llm_key_hint, llm_key_set_at, auto_weekly_plan, blocked_weekdays, capacity_overrides, review_push_hour, card_new_per_day';
const StudyStyleChangeSchema = z.object({ kept: z.number().int(), started: z.number().int() });
/** Postgres' "undefined column": a database from before that migration. */
const UNDEFINED_COLUMN = '42703';

export class ProfileRepository extends BaseRepository {
  async get(): Promise<Profile> {
    const userId = await this.requireUserId();
    const [row, cardsFromMistakes, llmEffort, autoSaveExams, booxPageSize, dayWindow, quizSettings, hiddenModules, studyStyle] = await Promise.all([
      this.execute('profiles.get', this.db.from('profiles').select(PROFILE_SELECT).eq('id', userId).single()),
      this.readMistakeSwitch(userId),
      this.readEffort(userId),
      this.readAutoSaveExams(userId),
      this.readBooxPageSize(userId),
      this.readDayWindow(userId),
      this.readQuizSettings(userId),
      this.readHiddenModules(userId),
      this.readStudyStyle(userId),
    ]);
    return {
      id: row.id,
      displayName: row.display_name,
      timezone: row.timezone,
      llmModel: row.llm_model,
      llmKeyHint: row.llm_key_hint,
      llmKeySetAt: row.llm_key_set_at,
      autoWeeklyPlan: row.auto_weekly_plan,
      blockedWeekdays: [...row.blocked_weekdays].sort((a, b) => a - b),
      capacityOverrides: parseCapacityOverrides(row.capacity_overrides),
      reviewPushHour: row.review_push_hour,
      cardNewPerDay: row.card_new_per_day,
      cardsFromMistakes,
      llmEffort,
      autoSaveExams,
      booxPageSize,
      dayWindowStart: dayWindow?.start,
      dayWindowEnd: dayWindow?.end,
      quizSettings,
      hiddenModules,
      studyStyle,
    };
  }

  /** 20261229100000: Çalışma düzeni. Read separately; undefined = not migrated yet. */
  private async readStudyStyle(userId: string): Promise<StudyStyle | undefined> {
    const { data, error } = await this.db.from('profiles').select('study_style').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.studyStyle');
    return isStudyStyle(data?.study_style) ? data.study_style : undefined;
  }

  /** Finished topics stay finished and half-done ones go on in the new style: the server sorts that out. */
  async setStudyStyle(style: StudyStyle): Promise<StudyStyleChange> {
    const result = await this.execute('profiles.setStudyStyle', this.db.rpc('set_study_style', { p_style: style }));
    return StudyStyleChangeSchema.parse(result);
  }

  /** 20261214030000: Modül kapatma. Read separately; undefined = not migrated yet. */
  private async readHiddenModules(userId: string): Promise<AppModuleId[] | undefined> {
    const { data, error } = await this.db.from('profiles').select('hidden_modules').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.hiddenModules');
    return (data?.hidden_modules ?? []).filter(isAppModuleId);
  }

  /** The modules hidden from the menu and pages; an empty list shows everything. */
  async setHiddenModules(hidden: readonly AppModuleId[]): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db
      .from('profiles')
      .update({ hidden_modules: [...new Set(hidden)] })
      .eq('id', userId)
      .select('id')
      .single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'Bölüm gizleme için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setHiddenModules');
  }

  /** 20261020000100: "Sınavları otomatik PDF olarak kaydet". Read separately; undefined = not there yet. */
  private async readAutoSaveExams(userId: string): Promise<boolean | undefined> {
    const { data, error } = await this.db.from('profiles').select('auto_save_exams').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.autoSaveExams');
    return data?.auto_save_exams ?? false;
  }

  /** Every exam the assistant writes kept as a PDF on its topic, by itself. */
  async setAutoSaveExams(enabled: boolean): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('profiles').update({ auto_save_exams: enabled }).eq('id', userId).select('id').single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setAutoSaveExams');
  }

  /** 20261205000500: BOOX PDF page size (A4 default, A5, Letter). Read separately; undefined = not migrated yet. */
  private async readBooxPageSize(userId: string): Promise<BooxPageSize | undefined> {
    const { data, error } = await this.db.from('profiles').select('boox_page_size').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.booxPageSize');
    const parsed = BooxPageSizeSchema.safeParse(data?.boox_page_size);
    return parsed.success ? parsed.data : 'A4';
  }

  /** Updates the student's preferred BOOX PDF page size (A4, A5 or Letter). */
  async setBooxPageSize(size: BooxPageSize): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('profiles').update({ boox_page_size: size }).eq('id', userId).select('id').single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'BOOX sayfa boyutu için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setBooxPageSize');
  }

  /** 20261205000700: Active day window (default 08:00–22:00; overnight end supported). */
  private async readDayWindow(userId: string): Promise<{ start: string; end: string } | undefined> {
    const { data, error } = await this.db
      .from('profiles')
      .select('day_window_start, day_window_end')
      .eq('id', userId)
      .maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.dayWindow');
    return normaliseDayWindow(data?.day_window_start, data?.day_window_end);
  }

  /** Updates the student's active day window (`HH:MM`, overnight end e.g. `02:30` supported). */
  async setDayWindow(start: string, end: string): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db
      .from('profiles')
      .update({ day_window_start: start, day_window_end: end })
      .eq('id', userId)
      .select('id')
      .single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'Gün penceresi ayarı için veritabanı güncellemesi gerekiyor (supabase db push).');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setDayWindow');
  }

  /** 20261205000800: Quiz & material generation defaults (`profiles.quiz_settings`, 7.4). */
  private async readQuizSettings(userId: string): Promise<QuizSettings | undefined> {
    const { data, error } = await this.db.from('profiles').select('quiz_settings').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.quizSettings');
    return QuizSettingsSchema.safeParse(data?.quiz_settings ?? {}).data ?? {};
  }

  /** Updates `profiles.quiz_settings` (7.4). */
  async setQuizSettings(settings: QuizSettings): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db
      .from('profiles')
      .update({ quiz_settings: settings as unknown as Json })
      .eq('id', userId)
      .select('id')
      .single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'Sınav tercihleri için veritabanı güncellemesi gerekiyor (supabase db push).');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setQuizSettings');
  }

  /** 20261019000300: Kartlar' switch. Read separately so a database without it still loads the profile. */
  private async readMistakeSwitch(userId: string): Promise<boolean> {
    const { data, error } = await this.db.from('profiles').select('cards_from_mistakes').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return false;
    if (error) throw fromPostgrestError(error, 'profiles.mistakeSwitch');
    return data?.cards_from_mistakes ?? false;
  }

  /** 20261020000000: the thinking level. Read separately, like the switch above; undefined = not there yet. */
  private async readEffort(userId: string): Promise<ReasoningEffort | null | undefined> {
    const { data, error } = await this.db.from('profiles').select('llm_effort').eq('id', userId).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN) return undefined;
    if (error) throw fromPostgrestError(error, 'profiles.effort');
    return isReasoningEffort(data?.llm_effort) ? data.llm_effort : null;
  }

  /** How hard every model call thinks; null lets each model think as it does by default. */
  async setLlmEffort(effort: ReasoningEffort | null): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('profiles').update({ llm_effort: effort }).eq('id', userId).select('id').single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'Düşünme seviyesi için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    if (error) throw fromPostgrestError(error, 'profiles.setLlmEffort');
  }

  /** Kartlar' "Otomatik kart": new mistake-book entries and a canvas quiz's wrong answers become cards. */
  async setCardsFromMistakes(enabled: boolean): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'profiles.setCardsFromMistakes',
      this.db.from('profiles').update({ cards_from_mistakes: enabled }).eq('id', userId).select('id').single(),
    );
  }

  /** Kartlar: new cards a day at most (0–200). */
  async setCardNewPerDay(count: number): Promise<void> {
    const userId = await this.requireUserId();
    const clean = Math.max(0, Math.min(200, Math.round(count)));
    await this.execute(
      'profiles.setCardNewPerDay',
      this.db.from('profiles').update({ card_new_per_day: clean }).eq('id', userId).select('id').single(),
    );
  }

  /**
   * The browser's IANA timezone, so the server can tell which day a timestamp
   * belongs to (`user_today`). The database refuses names it does not know.
   */
  async setTimezone(timezone: string): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'profiles.setTimezone',
      this.db.from('profiles').update({ timezone }).eq('id', userId).select('id').single(),
    );
  }

  /** When false, the Monday job skips this student. */
  async setAutoWeeklyPlan(enabled: boolean): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'profiles.setAutoWeeklyPlan',
      this.db.from('profiles').update({ auto_weekly_plan: enabled }).eq('id', userId).select('id').single(),
    );
  }

  /**
   * The student's own minutes per weekday. Only sane values are sent; the
   * database checks them again (15–600, weekdays 1–7). A blocked weekday
   * still wins on read, so overrides need no cross-check here.
   */
  async setCapacityOverrides(overrides: Readonly<Record<number, number>>): Promise<void> {
    const userId = await this.requireUserId();
    const clean: Record<string, number> = {};
    for (const [weekday, minutes] of Object.entries(parseCapacityOverrides(overrides))) clean[weekday] = minutes;
    await this.execute(
      'profiles.setCapacityOverrides',
      this.db.from('profiles').update({ capacity_overrides: clean }).eq('id', userId).select('id').single(),
    );
  }

  /**
   * The days the student is never available. The database refuses a full week
   * (at most 6 days), and so does the app before it gets there: a plan with
   * nowhere to go is not a plan.
   */
  async setBlockedWeekdays(weekdays: readonly number[]): Promise<void> {
    const userId = await this.requireUserId();
    const unique = [...new Set(weekdays)].filter((day) => day >= 1 && day <= 7).sort((a, b) => a - b);
    if (unique.length > 6) throw new AppError('validation', 'Haftanın tamamını kapatamazsın.');
    await this.execute(
      'profiles.setBlockedWeekdays',
      this.db.from('profiles').update({ blocked_weekdays: unique }).eq('id', userId).select('id').single(),
    );
  }

  /**
   * Hands the key to the database, which puts it in Vault and returns only its
   * last four characters. One-way trip: nothing in the app can read it back.
   */
  async setLlmApiKey(apiKey: string): Promise<string> {
    const result = await this.execute('profiles.setLlmApiKey', this.db.rpc('set_llm_api_key', { p_key: apiKey }));
    const payload = result as { hint?: string } | null;
    return payload?.hint ?? '';
  }

  /** Removes the key; calls fall back to the project's key. */
  async clearLlmApiKey(): Promise<void> {
    await this.execute('profiles.clearLlmApiKey', this.db.rpc('clear_llm_api_key'));
  }

  /** `null` restores the project default. */
  async setLlmModel(llmModel: string | null): Promise<void> {
    const userId = await this.requireUserId();
    await this.execute(
      'profiles.setLlmModel',
      this.db.from('profiles').update({ llm_model: llmModel }).eq('id', userId).select('id').single(),
    );
  }
}

export const profileRepository = new ProfileRepository();

