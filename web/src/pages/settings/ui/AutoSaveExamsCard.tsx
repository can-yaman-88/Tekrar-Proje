import { useProfile, useSetAutoSaveExams } from '@entities/profile';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Card, Switch } from '@shared/ui';
import { FileDown } from 'lucide-react';

/** "Sınavları otomatik PDF olarak kaydet" — on or off, saved at once. */
export function AutoSaveExamsCard() {
  const profile = useProfile();
  const setAuto = useSetAutoSaveExams();
  const value = profile.data?.autoSaveExams;
  const enabled = value ?? false;
  // A database from before the setting: shown, but it says what it needs.
  const missing = profile.isSuccess && value === undefined;

  return (
    <Card>
      <div className="flex items-start gap-3 px-5 py-4">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <FileDown className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p id="auto-save-exams-label" className="text-[15px] font-semibold text-fg">
            Sınavları otomatik PDF olarak kaydet
          </p>
          <p className="text-[13px] text-fg-muted">
            {missing
              ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
              : enabled
                ? 'Açık: asistanın hazırladığı her deneme sınavı, mini sınav ve karışık set, cevap bitince konusunun (görevi varsa görevin de) eklerine PDF olarak kaydedilir. Cevap anahtarı sonda yer alır.'
                : 'Kapalı: sınavlar yalnızca tuvaldeki “Eklere kaydet” ile kaydedilir.'}
          </p>
        </div>
        <Switch
          checked={enabled}
          labelledBy="auto-save-exams-label"
          className="mt-1"
          disabled={profile.isPending || missing || setAuto.isPending}
          onChange={(next) =>
            setAuto.mutate(next, {
              onError: (error) => showToast(`${describeError(error).message} Ayar geri alındı.`, 'danger'),
            })
          }
        />
      </div>
    </Card>
  );
}
