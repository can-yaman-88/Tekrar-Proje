import { LOG_KEEP_DAYS, type OutsideLogSettings, useUpdateOutsideLogSettings } from '@entities/outside-ai';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, Dialog, SegmentedControl, Switch } from '@shared/ui';

const KEEP_LABEL: Record<(typeof LOG_KEEP_DAYS)[number], string> = { 1: '1 gün', 7: '7 gün', 30: '30 gün', 90: '90 gün' };

export function LogSettingsDialog({
  open,
  onClose,
  settings,
  onClearAll,
}: {
  open: boolean;
  onClose: () => void;
  settings: OutsideLogSettings | undefined;
  onClearAll: () => void;
}) {
  const update = useUpdateOutsideLogSettings();
  const save = (fields: Parameters<typeof update.mutate>[0]) =>
    update.mutate(fields, { onError: (error) => showToast(describeError(error).message, 'danger') });
  const ready = settings?.ready ?? false;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Dış Asistan ayarları"
      description="Bu ayarlar yalnızca senin hesabın için geçerli."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Kapat
        </Button>
      }
    >
      {!ready ? (
        <Callout tone="warning" title="Veritabanı henüz güncellenmedi">
          Bu ayarlar için yeni veritabanı değişikliğinin yüklenmesi gerekiyor. Yüklenene kadar günlük eskisi gibi bir gün tutulur.
        </Callout>
      ) : (
        <div className="space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-fg">Günlük ne kadar tutulsun?</h3>
            <p className="text-sm text-fg-muted">
              Bu süreden eski satırlar kendiliğinden silinir. Sabitlediğin satırlar hiç silinmez.
            </p>
            <SegmentedControl
              label="Günlüğü tutma süresi"
              value={String(settings?.keepDays ?? 30)}
              onChange={(value) => save({ keepDays: Number(value) })}
              options={LOG_KEEP_DAYS.map((days) => ({ value: String(days), label: KEEP_LABEL[days] }))}
            />
          </section>

          <section className="flex items-start justify-between gap-4">
            <div>
              <h3 id="dismiss-expired-label" className="text-sm font-semibold text-fg">
                Süresi geçen önerileri kendiliğinden kaldır
              </h3>
              <p className="mt-1 text-sm text-fg-muted">
                Bir plan önizlemesinin geçerlilik süresi dolunca uygulanmadan kaldırılır, bekleyenler listesini doldurmaz.
              </p>
            </div>
            <Switch
              checked={settings?.dismissExpired ?? true}
              onChange={(checked) => save({ dismissExpired: checked })}
              labelledBy="dismiss-expired-label"
            />
          </section>

          <section className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-fg">Günlüğü temizle</h3>
            <p className="text-sm text-fg-muted">
              Sabitlenenler dışındaki bütün satırları siler. Yapay zekânın yaptığı değişiklikler yerinde kalır.
            </p>
            <Button variant="danger-soft" onClick={onClearAll}>
              Günlüğü temizle
            </Button>
          </section>
        </div>
      )}
    </Dialog>
  );
}
