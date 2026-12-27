import type { CourseRef } from '@entities/course';
import { cn } from '@shared/lib/cn';
import { showToast } from '@shared/lib/toast';
import { accentNames, Button, courseTone, Dialog, TextField } from '@shared/ui';
import { Check } from 'lucide-react';
import { Controller } from 'react-hook-form';
import { useCourseForm } from '../model/useCourseForm';

export interface CourseDialogProps {
  /** Given: the course is changed. Not given: a new one is added. */
  course?: CourseRef;
  onClose: () => void;
  onAdded?: (courseId: string) => void;
}

/** A course by hand: its name is enough. Mount it only while it is open, so it starts from the right values. */
export function CourseDialog({ course, onClose, onAdded }: CourseDialogProps) {
  const vm = useCourseForm({
    course,
    onSaved: (courseId, name) => {
      showToast(course ? 'Ders güncellendi.' : `${name} eklendi.`, 'success');
      onClose();
      if (!course) onAdded?.(courseId);
    },
  });
  const errors = vm.form.formState.errors;

  return (
    <Dialog
      open
      onClose={onClose}
      title={course ? 'Dersi düzenle' : 'Ders ekle'}
      description={course ? undefined : 'Konularını sonra yazar, yapıştırır ya da izlenceden okutursun.'}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={vm.isSaving}>
            Vazgeç
          </Button>
          <Button type="submit" form="course-form" loading={vm.isSaving}>
            {course ? 'Kaydet' : 'Dersi ekle'}
          </Button>
        </>
      }
    >
      <form id="course-form" className="space-y-4" onSubmit={(event) => void vm.onSubmit(event)} noValidate>
        <TextField label="Dersin adı" placeholder="örn. Statik" maxLength={120} error={errors.name?.message ?? null} {...vm.form.register('name')} data-autofocus />
        <TextField label="Kodu (isteğe bağlı)" placeholder="örn. ME 201" maxLength={20} error={errors.code?.message ?? null} {...vm.form.register('code')} />
        <Controller
          control={vm.form.control}
          name="colorHex"
          render={({ field }) => (
            <fieldset>
              <legend className="mb-2 text-xs font-medium text-fg">Rengi</legend>
              <div className="flex flex-wrap gap-2">
                {vm.colors.map((color, index) => {
                  const picked = field.value.toUpperCase() === color.toUpperCase();
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={picked}
                      aria-label={accentNames[index]}
                      title={accentNames[index]}
                      onClick={() => field.onChange(color)}
                      className={cn('inline-flex size-11 items-center justify-center rounded-full border-2', picked ? 'border-fg' : 'border-transparent hover:border-border-strong')}
                    >
                      <span className="inline-flex size-8 items-center justify-center rounded-full text-on-primary" style={{ backgroundColor: courseTone(color) }}>
                        {picked ? <Check className="size-4" aria-hidden /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
        />
      </form>
    </Dialog>
  );
}
