import { isModuleOpen } from '@domain/modules';
import type { AppModuleId } from '@shared/config';
import { useProfile } from './profile.queries';

const NONE: readonly AppModuleId[] = [];

/** The modules the student hid; nothing while the profile loads, so nothing flickers away. */
export function useHiddenModules(): readonly AppModuleId[] {
  const profile = useProfile();
  return profile.data?.hiddenModules ?? NONE;
}

/** Is this part of the app on? The one question every screen asks (the server's own is module_open). */
export const useModuleOpen = (module: AppModuleId): boolean => isModuleOpen(useHiddenModules(), module);
