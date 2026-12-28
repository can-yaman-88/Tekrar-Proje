import type { BooxPageSize, QuizSettings } from '@contracts/assistant.contract';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import type { StudyStyle } from '@domain/study-style';
import type { AppModuleId } from '@shared/config';
import { profileRepository } from '../data/profile.repository';
import type { Profile, StudyStyleChange } from '../domain/profile';

export const profileKeys = {
  all: ['profile'] as const,
  me: () => [...profileKeys.all, 'me'] as const,
};

export const profileMutationKeys = {
  timezone: [...profileKeys.all, 'timezone'] as const,
  autoWeeklyPlan: [...profileKeys.all, 'auto-weekly-plan'] as const,
  apiKey: [...profileKeys.all, 'api-key'] as const,
  llmModel: [...profileKeys.all, 'llm-model'] as const,
  llmEffort: [...profileKeys.all, 'llm-effort'] as const,
  blockedWeekdays: [...profileKeys.all, 'blocked-weekdays'] as const,
  capacityOverrides: [...profileKeys.all, 'capacity-overrides'] as const,
  cardNewPerDay: [...profileKeys.all, 'card-new-per-day'] as const,
  cardsFromMistakes: [...profileKeys.all, 'cards-from-mistakes'] as const,
  autoSaveExams: [...profileKeys.all, 'auto-save-exams'] as const,
  booxPageSize: [...profileKeys.all, 'boox-page-size'] as const,
  dayWindow: [...profileKeys.all, 'day-window'] as const,
  quizSettings: [...profileKeys.all, 'quiz-settings'] as const,
  hiddenModules: [...profileKeys.all, 'hidden-modules'] as const,
  studyStyle: [...profileKeys.all, 'study-style'] as const,
};

/** Settings writes reach the server in the order they were made. */
export const PROFILE_SCOPE = { id: 'profile' } as const;

export const profileQueryOptions = () =>
  queryOptions({ queryKey: profileKeys.me(), queryFn: () => profileRepository.get() });

export function useProfile() {
  return useQuery(profileQueryOptions());
}

/**
 * Writes the student's timezone. Every day the server works out — today's
 * tasks, the day a check-in counts for — follows from it, so everything is
 * refreshed afterwards, not just the profile.
 */
export function useSetTimezone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: profileMutationKeys.timezone,
    mutationFn: (timezone: string) => profileRepository.setTimezone(timezone),
    onSettled: () => queryClient.invalidateQueries(),
  });
}

/**
 * A settings write that shows at once and is put back if the server refuses.
 * Capacity writes refresh everything: every plan on screen feeds off them,
 * not just the card that changed.
 */
function useProfileSetting<TVariables, TResult = void>(
  mutationKey: readonly unknown[],
  mutationFn: (variables: TVariables) => Promise<TResult>,
  apply: (profile: Profile, variables: TVariables) => Profile,
  refreshEverything = false,
) {
  const queryClient = useQueryClient();
  return useMutation<TResult, Error, TVariables, { previous: Profile | undefined }>({
    mutationKey,
    scope: PROFILE_SCOPE,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: profileKeys.me() });
      const previous = queryClient.getQueryData<Profile>(profileKeys.me());
      if (previous) queryClient.setQueryData<Profile>(profileKeys.me(), apply(previous, variables));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(profileKeys.me(), context.previous);
    },
    onSettled: () => {
      // The rest refreshes in the background: awaited, the setting would stay "saving" behind the
      // slowest query on screen (on Ayarlar, the model catalogue) long after the write landed.
      if (refreshEverything) {
        void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== profileKeys.all[0] });
      }
      return queryClient.invalidateQueries({ queryKey: profileKeys.all });
    },
  });
}

/** "Pazartesi otomatik planla" — shown at once, put back if the server refuses. */
export function useSetAutoWeeklyPlan() {
  return useProfileSetting<boolean>(
    profileMutationKeys.autoWeeklyPlan,
    (enabled) => profileRepository.setAutoWeeklyPlan(enabled),
    (profile, enabled) => ({ ...profile, autoWeeklyPlan: enabled }),
  );
}

export function useSetBlockedWeekdays() {
  return useProfileSetting<readonly number[]>(
    profileMutationKeys.blockedWeekdays,
    (weekdays) => profileRepository.setBlockedWeekdays(weekdays),
    (profile, weekdays) => ({ ...profile, blockedWeekdays: [...new Set(weekdays)].sort((a, b) => a - b) }),
    true,
  );
}

/** Kartlar: new cards a day — shown at once, put back if the server refuses. */
export function useSetCardNewPerDay() {
  return useProfileSetting<number>(
    profileMutationKeys.cardNewPerDay,
    (count) => profileRepository.setCardNewPerDay(count),
    (profile, count) => ({ ...profile, cardNewPerDay: Math.max(0, Math.min(200, Math.round(count))) }),
  );
}

/** The thinking level from Settings — shown at once, put back if the server refuses. */
export function useSetLlmEffort() {
  return useProfileSetting<ReasoningEffort | null>(
    profileMutationKeys.llmEffort,
    (effort) => profileRepository.setLlmEffort(effort),
    (profile, effort) => ({ ...profile, llmEffort: effort }),
  );
}

/** "Sınavları otomatik PDF olarak kaydet" — shown at once, put back if the server refuses. */
export function useSetAutoSaveExams() {
  return useProfileSetting<boolean>(
    profileMutationKeys.autoSaveExams,
    (enabled) => profileRepository.setAutoSaveExams(enabled),
    (profile, enabled) => ({ ...profile, autoSaveExams: enabled }),
  );
}

/** BOOX PDF sayfa boyutu (A4, A5, Letter) — shown at once, put back if the server refuses. */
export function useSetBooxPageSize() {
  return useProfileSetting<BooxPageSize>(
    profileMutationKeys.booxPageSize,
    (size) => profileRepository.setBooxPageSize(size),
    (profile, size) => ({ ...profile, booxPageSize: size }),
  );
}

/** Aktif gün penceresi (varsayılan 08:00–22:00, gece yarısını aşan bitiş desteklenir). */
export function useSetDayWindow() {
  return useProfileSetting<{ start: string; end: string }>(
    profileMutationKeys.dayWindow,
    ({ start, end }) => profileRepository.setDayWindow(start, end),
    (profile, { start, end }) => ({ ...profile, dayWindowStart: start, dayWindowEnd: end }),
    true,
  );
}

/** Sınav ve materyal üretim tercihleri (`profiles.quiz_settings`, 7.4). */
export function useSetQuizSettings() {
  return useProfileSetting<QuizSettings>(
    profileMutationKeys.quizSettings,
    (settings) => profileRepository.setQuizSettings(settings),
    (profile, settings) => ({ ...profile, quizSettings: settings }),
  );
}

/** Modül kapatma: the menu changes at once, put back if the server refuses. */
export function useSetHiddenModules() {
  return useProfileSetting<readonly AppModuleId[]>(
    profileMutationKeys.hiddenModules,
    (hidden) => profileRepository.setHiddenModules(hidden),
    (profile, hidden) => ({ ...profile, hiddenModules: hidden }),
  );
}

/**
 * Çalışma düzeni: shown at once, put back if the server refuses. Everything
 * else is read again, because task labels, progress and plans follow from it.
 */
export function useSetStudyStyle() {
  return useProfileSetting<StudyStyle, StudyStyleChange>(
    profileMutationKeys.studyStyle,
    (style) => profileRepository.setStudyStyle(style),
    (profile, style) => ({ ...profile, studyStyle: style }),
    true,
  );
}

/** Kartlar: "Otomatik kart" — shown at once, put back if the server refuses. */
export function useSetCardsFromMistakes() {
  return useProfileSetting<boolean>(
    profileMutationKeys.cardsFromMistakes,
    (enabled) => profileRepository.setCardsFromMistakes(enabled),
    (profile, enabled) => ({ ...profile, cardsFromMistakes: enabled }),
  );
}

export function useSetCapacityOverrides() {
  return useProfileSetting<Readonly<Record<number, number>>>(
    profileMutationKeys.capacityOverrides,
    (overrides) => profileRepository.setCapacityOverrides(overrides),
    (profile, overrides) => ({ ...profile, capacityOverrides: { ...overrides } }),
    true,
  );
}

export function useSetLlmModel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: profileMutationKeys.llmModel,
    mutationFn: (modelId: string | null) => profileRepository.setLlmModel(modelId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: profileKeys.all }),
  });
}

export function useSetLlmApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: profileMutationKeys.apiKey,
    // A secret is checked and stored on the spot or not at all — never queued.
    networkMode: 'always',
    mutationFn: (apiKey: string) => profileRepository.setLlmApiKey(apiKey),
    onSettled: () => queryClient.invalidateQueries({ queryKey: profileKeys.all }),
  });
}

export function useClearLlmApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: profileMutationKeys.apiKey,
    networkMode: 'always',
    mutationFn: () => profileRepository.clearLlmApiKey(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: profileKeys.all }),
  });
}

