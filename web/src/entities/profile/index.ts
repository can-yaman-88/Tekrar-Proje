export { profileRepository } from './data/profile.repository';
export type { BooxPageSize, Profile, QuizSettings } from './domain/profile';
export {
  profileKeys,
  profileMutationKeys,
  profileQueryOptions,
  useClearLlmApiKey,
  useProfile,
  useSetAutoSaveExams,
  useSetAutoWeeklyPlan,
  useSetBlockedWeekdays,
  useSetBooxPageSize,
  useSetCapacityOverrides,
  useSetCardNewPerDay,
  useSetCardsFromMistakes,
  useSetDayWindow,
  useSetHiddenModules,
  useSetLlmApiKey,
  useSetLlmEffort,
  useSetLlmModel,
  useSetQuizSettings,
  useSetTimezone,
} from './model/profile.queries';
export { useHiddenModules, useModuleOpen } from './model/useHiddenModules';
