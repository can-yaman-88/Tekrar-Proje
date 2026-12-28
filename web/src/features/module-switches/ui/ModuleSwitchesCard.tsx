import { useProfile, useSetHiddenModules } from '@entities/profile';
import { APP_MODULES, type AppModule, type AppModuleId } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Card, CardHeader, ErrorState, Skeleton, Switch } from '@shared/ui';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import { useLocation } from 'react-router';

/** The card's anchor on Ayarlar (/settings#bolumler), where a hidden page's note sends the student. */
export const MODULES_SECTION_ID = 'bolumler';

/**
 * Modül kapatma: one switch per optional part of the app. Off hides it from
 * the menu, Ctrl+K and its pages, and the server makes no more work for it;
 * nothing is deleted, so switching it back on brings everything back as it was.
 * A switch writes the whole list, so there are none until the saved list is read.
 */
export function ModuleSwitchesCard() {
  const location = useLocation();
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

  const rows = (modules: readonly AppModule[]) => (
    <ul className="divide-y divide-border border-t border-border">
      {modules.map((module) => {
        const labelId = `module-${module.id}-label`;
        return (
          <li key={module.id} className="flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p id={labelId} className="text-sm font-medium text-fg">
                {module.label}
              </p>
              <p className="text-xs text-fg-muted">{module.description}</p>
            </div>
            <Switch
              checked={!hidden.includes(module.id)}
              labelledBy={labelId}
              className="mt-0.5"
              disabled={missing || setHidden.isPending}
              onChange={(show) => toggle(module.id, show)}
            />
          </li>
        );
      })}
    </ul>
  );
  const advanced = APP_MODULES.filter((module) => module.advanced);
  const advancedOn = advanced.filter((module) => !hidden.includes(module.id)).length;

  return (
    <div id={MODULES_SECTION_ID} className="scroll-mt-4">
      <Card>
        <CardHeader
          icon={LayoutGrid}
          title="Kullandığın bölümler"
          description={
            missing
              ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
              : 'Kullanmadığın bölümleri kapat: menüden kalkar, senin için görev de hatırlatma da üretmez. Hiçbir şey silinmez, açınca her şey kaldığı gibi geri gelir.'
          }
        />
        {profile.data === undefined ? (
          profile.isError ? (
            <ErrorState
              className="border-t border-border py-6"
              title="Ayarların okunamadı"
              message={`${describeError(profile.error).message} Bölümlerin değişmedi.`}
              action={{ label: 'Tekrar dene', onClick: () => void profile.refetch() }}
            />
          ) : (
            <div className="space-y-3 border-t border-border p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          )
        ) : (
          <>
            {rows(APP_MODULES.filter((module) => !module.advanced))}
            <details className="group border-t border-border" open={location.hash === `#${MODULES_SECTION_ID}` || undefined}>
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-fg">Gelişmiş</span>
                  <span className="block text-xs text-fg-muted">
                    Ders planlamak için gerekmeyen bölümler. {advanced.length} bölümden {advancedOn} tanesi açık.
                  </span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-fg-muted transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              {rows(advanced)}
            </details>
          </>
        )}
        <p className="px-4 py-3 text-xs text-fg-muted">
          Kapattığın bölüm için bağlı bir yapay zekâ da işlem yapamaz, “bu bölüm kapalı” cevabını alır. Bugün listende duran eski
          görevler kalır, istersen silersin.
        </p>
      </Card>
    </div>
  );
}
