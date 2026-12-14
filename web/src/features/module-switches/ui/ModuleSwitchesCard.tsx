import { useProfile, useSetHiddenModules } from '@entities/profile';
import { APP_MODULES, type AppModuleId } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Card, CardHeader, Switch } from '@shared/ui';
import { LayoutGrid } from 'lucide-react';

/** The card's anchor on Ayarlar (/settings#bolumler), where a hidden page's note sends the student. */
export const MODULES_SECTION_ID = 'bolumler';

/**
 * Modül kapatma: one switch per optional part of the app. Off hides it from
 * the menu, Ctrl+K and its pages; nothing is deleted and the server keeps
 * running it, so switching it back on brings everything back as it was.
 */
export function ModuleSwitchesCard() {
  const profile = useProfile();
  const setHidden = useSetHiddenModules();
  const value = profile.data?.hiddenModules;
  const hidden = value ?? [];
  // A database from before the setting: shown, but it says what it needs.
  const missing = profile.isSuccess && value === undefined;

  const toggle = (id: AppModuleId, show: boolean) => {
    const next = show ? hidden.filter((item) => item !== id) : [...hidden, id];
    setHidden.mutate(next, {
      onError: (error) => showToast(`${describeError(error).message} Ayar geri alındı.`, 'danger'),
    });
  };

  return (
    <div id={MODULES_SECTION_ID} className="scroll-mt-4">
      <Card>
        <CardHeader
          icon={LayoutGrid}
          title="Kullandığın bölümler"
          description={
            missing
              ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
              : 'Kullanmadığın bölümleri kapat, menüden ve Ctrl+K aramasından kalksın. Hiçbir şey silinmez: açınca her şey kaldığı gibi geri gelir.'
          }
        />
        <ul className="divide-y divide-border border-t border-border">
          {APP_MODULES.map((module) => {
            const labelId = `module-${module.id}-label`;
            return (
              <li key={module.id} className="flex items-start gap-3 px-5 py-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p id={labelId} className="text-sm font-medium text-fg">
                    {module.label}
                  </p>
                  <p className="text-[13px] text-fg-muted">{module.description}</p>
                </div>
                <Switch
                  checked={!hidden.includes(module.id)}
                  labelledBy={labelId}
                  className="mt-0.5"
                  disabled={profile.isPending || missing || setHidden.isPending}
                  onChange={(show) => toggle(module.id, show)}
                />
              </li>
            );
          })}
        </ul>
        <p className="px-5 py-3 text-xs text-fg-subtle">
          Kapattığın bölümün arka plandaki işleri (ör. tekrar hatırlatmaları) şimdilik çalışmaya devam eder.
        </p>
      </Card>
    </div>
  );
}
