import {
  SCHEDULE_BLOCK_KINDS,
  SCHEDULE_KIND_LABELS,
  WEEKDAY_SHORT,
  type ScheduleBlockKind,
  type Weekday,
} from '@entities/class-session';
import type { CourseRef } from '@entities/course';
import { Button, Card, CardHeader, TextField } from '@shared/ui';
import { CalendarPlus } from 'lucide-react';
import { Controller } from 'react-hook-form';
import type { ScheduleEditorController } from '../model/useScheduleEditor';

const WEEKDAY_OPTIONS = [
  { value: '1', label: WEEKDAY_SHORT[1] },
  { value: '2', label: WEEKDAY_SHORT[2] },
  { value: '3', label: WEEKDAY_SHORT[3] },
  { value: '4', label: WEEKDAY_SHORT[4] },
  { value: '5', label: WEEKDAY_SHORT[5] },
  { value: '6', label: WEEKDAY_SHORT[6] },
  { value: '7', label: WEEKDAY_SHORT[7] },
] as const;

export function SessionForm({ form, courses }: { form: ScheduleEditorController; courses: readonly CourseRef[] }) {
  return (
    <Card>
      <CardHeader
        icon={CalendarPlus}
        title="Sabit program bloğu ekle"
        description="Ders, uygulama, laboratuvar ya da derssiz sabit bloklar (antrenman, iş). Katılmadığın blokları işaretlemeden bırakırsan kapasiteyi daraltmaz."
      />
      <form
        className="space-y-4 px-5 pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          void form.onSubmit();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <span className="text-[13px] font-medium text-fg">Tür</span>
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <select
                  aria-label="Tür"
                  value={field.value ?? 'lecture'}
                  onChange={(event) => field.onChange(event.target.value as ScheduleBlockKind)}
                  onBlur={field.onBlur}
                  className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-[15px] text-fg"
                >
                  {SCHEDULE_BLOCK_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {SCHEDULE_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-[13px] font-medium text-fg">Ders (isteğe bağlı)</span>
            <Controller
              control={form.control}
              name="courseId"
              render={({ field }) => (
                <select
                  aria-label="Ders"
                  value={field.value ?? ''}
                  onChange={(event) => field.onChange(event.target.value)}
                  onBlur={field.onBlur}
                  className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-[15px] text-fg"
                >
                  <option value="">Derssiz blok (antrenman, iş…)</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.code ?? course.name}
                    </option>
                  ))}
                </select>
              )}
            />
            {form.errors.courseId ? <p className="text-[13px] text-danger">{form.errors.courseId}</p> : null}
          </div>
        </div>

        <Controller
          control={form.control}
          name="title"
          render={({ field }) => (
            <TextField
              label="Blok başlığı (derssiz blokta zorunlu)"
              placeholder="örn. Spor salonu, Yarı zamanlı iş, Recitation"
              error={form.errors.title}
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
            />
          )}
        />

        <fieldset className="space-y-1.5">
          <legend className="text-[13px] font-medium text-fg">Gün</legend>
          <Controller
            control={form.control}
            name="weekday"
            render={({ field }) => (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Gün">
                {WEEKDAY_OPTIONS.map((option) => {
                  const selected = String(field.value) === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => field.onChange(Number(option.value) as Weekday)}
                      className={
                        selected
                          ? 'h-8 rounded-md bg-primary px-3 text-[13px] font-medium text-on-primary'
                          : 'h-8 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-fg-muted hover:text-fg'
                      }
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            )}
          />
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <Controller
            control={form.control}
            name="startTime"
            render={({ field }) => (
              <TextField label="Başlangıç" placeholder="09:00" error={form.errors.startTime} {...field} />
            )}
          />
          <Controller
            control={form.control}
            name="endTime"
            render={({ field }) => (
              <TextField label="Bitiş" placeholder="10:50" error={form.errors.endTime} {...field} />
            )}
          />
        </div>

        <Controller
          control={form.control}
          name="location"
          render={({ field }) => (
            <TextField
              label="Yer (isteğe bağlı)"
              placeholder="D-201"
              error={form.errors.location}
              value={field.value ?? ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              name={field.name}
              ref={field.ref}
            />
          )}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="validFrom"
            render={({ field }) => (
              <TextField
                label="Geçerlilik başlangıcı (isteğe bağlı)"
                type="date"
                error={form.errors.validFrom}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                ref={field.ref}
              />
            )}
          />
          <Controller
            control={form.control}
            name="validUntil"
            render={({ field }) => (
              <TextField
                label="Geçerlilik bitişi (isteğe bağlı)"
                type="date"
                error={form.errors.validUntil}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                ref={field.ref}
              />
            )}
          />
        </div>

        <Controller
          control={form.control}
          name="attend"
          render={({ field }) => (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-surface-muted p-3">
              <input
                type="checkbox"
                checked={field.value ?? true}
                onChange={(event) => field.onChange(event.target.checked)}
                onBlur={field.onBlur}
                name={field.name}
                ref={field.ref}
                className="mt-1 size-4 accent-primary"
              />
              <span>
                <span className="block text-sm font-medium text-fg">Bu bloğa katılıyorum</span>
                <span className="block text-[13px] text-fg-muted">
                  İşaretliyse günlük kapasiteden ve boş aralıklardan düşer; işaretli değilse listede kalır ama günü meşgul saymaz.
                </span>
              </span>
            </label>
          )}
        />

        <Button type="submit" loading={form.isSaving}>
          Programa ekle
        </Button>
      </form>
    </Card>
  );
}
