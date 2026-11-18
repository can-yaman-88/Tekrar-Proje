import { type AutomationSettings, type WorkerDefaults, useSaveAutomationSettings } from '@entities/automation';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';

/**
 * The exam prompt's editor, shared by the prompt tab and the exam form (which
 * asks about unsaved changes before an exam goes). Saved: the student's own
 * prompt, or null for the worker's default — saving the default's text puts
 * the default back, as examiner_5.py's save_system_prompt does.
 */
export function usePromptEditor(settings: AutomationSettings | undefined, defaults: WorkerDefaults | undefined) {
  const save = useSaveAutomationSettings();
  const defaultPrompt = defaults?.examPrompt ?? null;
  const saved = settings?.examPrompt ?? defaultPrompt ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved;
  const dirty = draft !== null && draft.trim() !== saved.trim();
  const custom = settings?.examPrompt !== null && settings?.examPrompt !== undefined;

  const persist = useCallback(
    async (value: string): Promise<boolean> => {
      if (!value.trim()) {
        showToast('Sistem promptu boş olamaz.', 'danger');
        return false;
      }
      const backToDefault = defaultPrompt !== null && value.trim() === defaultPrompt.trim();
      try {
        await save.mutateAsync({ examPrompt: backToDefault ? null : value });
        setDraft(null);
        showToast(backToDefault ? 'Sistem promptu: varsayılan prompt kullanılıyor.' : 'Sistem promptu kaydedildi.', 'success');
        return true;
      } catch (error) {
        showToast(describeError(error).message, 'danger');
        return false;
      }
    },
    [defaultPrompt, save],
  );

  return {
    text,
    setText: (value: string) => setDraft(value),
    saved,
    defaultPrompt,
    custom,
    dirty,
    saving: save.isPending,
    isDefaultText: defaultPrompt !== null && text.trim() === defaultPrompt.trim(),
    save: () => persist(text),
    saveText: persist,
    revert: () => setDraft(null),
    loadDefault: () => defaultPrompt !== null && setDraft(defaultPrompt),
  };
}

export type PromptEditor = ReturnType<typeof usePromptEditor>;
