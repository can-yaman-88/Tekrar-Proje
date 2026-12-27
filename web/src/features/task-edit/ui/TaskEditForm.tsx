import {
  EDITABLE_TASK_STATUSES,
  TASK_GROUP_LABEL,
  TASK_GROUPS,
  TASK_STATUS_LABEL,
  type TaskGroup,
  type TaskStatus,
} from '@entities/task';
import { addDays, todayLocal } from '@shared/lib/date';
import { Button, Card, CardHeader, SegmentedControl, TextArea, TextField } from '@shared/ui';
import { PencilLine, Trash2 } from 'lucide-react';
import { Controller } from 'react-hook-form';
import type { TaskEditController } from '../model/useTaskEditForm';

// The same four labels as the board's filter: what is picked here is what the
// card says and the chip it is found under.
const LABEL_OPTIONS = TASK_GROUPS.map((group) => ({ value: group, label: TASK_GROUP_LABEL[group] }));
const STATUS_OPTIONS = EDITABLE_TASK_STATUSES.map((value) => ({ value, label: TASK_STATUS_LABEL[value] }));

const DUE_SHORTCUTS = [
  { label: 'Bugün', days: 0 },
  { label: 'Yarın', days: 1 },
  { label: '+3 gün', days: 3 },
  { label: '+1 hafta', days: 7 },
];

const shortcutClass =
  'rounded-md border border-border px-2 py-1 text-xs font-medium text-fg-muted hover:border-border-strong hover:text-fg';

export function TaskEditForm({ form }: { form: TaskEditController }) {
  const setDate = (field: 'dueDate' | 'startsOn', value: string) =>
    form.setValue(field, value, { shouldDirty: true, shouldValidate: true });

  return (
    <Card>
      <CardHeader icon={PencilLine} title="Görevi düzenle" />
      <div className="space-y-3 border-t border-border px-4 py-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-fg">Durum</p>
          <SegmentedControl<TaskStatus>
            label="Görev durumu"
            options={STATUS_OPTIONS}
            value={form.status}
            onChange={form.onChangeStatus}
            className="flex-wrap"
          />
          <p className="text-xs text-fg-muted">Durum hemen kaydedilir; tamamlamak konunun tekrar takvimini de ilerletir.</p>
        </div>

        <form className="space-y-3" onSubmit={form.onSubmit} noValidate>
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg">Etiket</p>
            <Controller
              control={form.control}
              name="label"
              render={({ field }) => (
                <SegmentedControl<TaskGroup>
                  label="Etiket"
                  options={LABEL_OPTIONS}
                  value={field.value}
                  onChange={field.onChange}
                  className="flex-wrap"
                />
              )}
            />
            {form.isHomework ? (
              <p className="text-xs text-fg-muted">
                Ödev, sana verilmiş ve teslim tarihi olan iştir: teslime kadar günlere paylaştırılır, haftalık plan ona yer
                ayırır ve adımlara bölebilirsin.
              </p>
            ) : form.dropsHomework ? (
              <p className="text-xs text-fg-muted">
                Ödev işareti kalkar: görev kendi çalışman olur ve teslim gününde durur.
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <TextField
                label="Teslim tarihi"
                type="date"
                error={form.errors.dueDate?.message ?? null}
                {...form.register('dueDate')}
              />
              <div className="flex flex-wrap gap-2">
                {DUE_SHORTCUTS.map((shortcut) => (
                  <button
                    key={shortcut.label}
                    type="button"
                    className={shortcutClass}
                    onClick={() => setDate('dueDate', addDays(todayLocal(), shortcut.days))}
                  >
                    {shortcut.label}
                  </button>
                ))}
              </div>
            </div>
            {/* Only homework is spread over the days before its deadline, so only it has a first day. */}
            {form.isHomework ? (
              <div className="space-y-2">
                <TextField
                  label="Başlama günü"
                  type="date"
                  hint="Boşsa ödev teslimden 7 gün önce açılır."
                  error={form.errors.startsOn?.message ?? null}
                  {...form.register('startsOn')}
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={shortcutClass} onClick={() => setDate('startsOn', todayLocal())}>
                    Bugünden başla
                  </button>
                  <button type="button" className={shortcutClass} onClick={() => setDate('startsOn', '')}>
                    Otomatik
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <TextField
              label="Çözülen"
              inputMode="numeric"
              error={form.errors.completedCount?.message ?? null}
              {...form.register('completedCount')}
            />
            <TextField
              label="Hedef"
              inputMode="numeric"
              placeholder="—"
              error={form.errors.targetCount?.message ?? null}
              {...form.register('targetCount')}
            />
            <TextField
              label="Süre (dk)"
              inputMode="numeric"
              placeholder="—"
              error={form.errors.estimatedMinutes?.message ?? null}
              {...form.register('estimatedMinutes')}
            />
          </div>

          <TextArea
            label="Yönerge"
            rows={4}
            placeholder="Neye odaklanmalısın?"
            error={form.errors.instructions?.message ?? null}
            {...form.register('instructions')}
          />

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="danger-soft"
              icon={Trash2}
              loading={form.isDeleting}
              onClick={() => void form.onDelete()}
            >
              Görevi sil
            </Button>
            <div className="ml-auto flex gap-2">
              {form.isDirty ? (
                <Button type="button" variant="ghost" onClick={form.onReset}>
                  Vazgeç
                </Button>
              ) : null}
              <Button variant="secondary" type="submit" loading={form.isSaving} disabled={!form.isDirty}>
                {form.isDirty ? 'Değişiklikleri kaydet' : 'Kaydedildi'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </Card>
  );
}
