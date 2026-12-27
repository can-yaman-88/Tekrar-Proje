import { courseLabel } from '@entities/course';
import { TASK_GROUP_LABEL, TASK_GROUPS, type TaskGroup } from '@entities/task';
import { paths } from '@shared/config';
import { Button, buttonStyles, Dialog, EmptyState, SegmentedControl, Skeleton, TextField } from '@shared/ui';
import { GraduationCap } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import { useTaskAdd } from '../model/useTaskAdd';

export interface TaskAddDialogProps {
  /** Filled in already on a course's or a topic's own page. */
  courseId?: string;
  topicId?: string;
  onClose: () => void;
}

const LABELS = TASK_GROUPS.map((group) => ({ value: group, label: TASK_GROUP_LABEL[group] }));
const selectClass =
  'h-10 w-full rounded-lg border border-border bg-surface px-2.5 text-[15px] text-fg shadow-soft hover:border-border-strong focus-visible:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary-muted';

/** A task by hand. Mount it only while it is open. */
export function TaskAddDialog({ courseId, topicId, onClose }: TaskAddDialogProps) {
  const vm = useTaskAdd({ courseId, topicId, onAdded: onClose });
  const courseFieldId = useId();
  const topicFieldId = useId();
  const errors = vm.form.formState.errors;
  const noCourse = !vm.isLoading && vm.courses.length === 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Görev ekle"
      size="sm"
      footer={
        noCourse ? undefined : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={vm.isSaving}>
              Vazgeç
            </Button>
            <Button type="submit" form="task-add" loading={vm.isSaving} disabled={vm.isLoading}>
              Görevi ekle
            </Button>
          </>
        )
      }
    >
      {vm.isLoading ? (
        <Skeleton className="h-56 w-full rounded-xl" />
      ) : noCourse ? (
        <div className="pb-4 text-center">
          <EmptyState icon={GraduationCap} title="Önce bir ders ekle" message="Her görev bir derse bağlanır. Dersin adını yazman yeter." className="py-6" />
          <Link to={`${paths.courses}?ekle=ders`} className={buttonStyles({ variant: 'primary' })} onClick={onClose}>
            Ders ekle
          </Link>
        </div>
      ) : (
        <form
          id="task-add"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void vm.onSubmit();
          }}
        >
          <TextField
            label="Ne yapacaksın?"
            placeholder="örn. Statik ödev 3"
            maxLength={200}
            error={errors.title?.message ?? null}
            {...vm.form.register('title', { onChange: (event: { target: { value: string } }) => vm.onTitle(event.target.value) })}
            data-autofocus
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={courseFieldId} className="text-[13px] font-medium text-fg">
              Ders
            </label>
            <select id={courseFieldId} value={vm.courseId} onChange={(event) => vm.onCourse(event.target.value)} className={selectClass}>
              <option value="" disabled>
                Ders seç
              </option>
              {vm.courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                  {course.code ? ` (${courseLabel(course)})` : ''}
                </option>
              ))}
            </select>
            {errors.courseId ? <p className="text-[13px] text-danger">{errors.courseId.message}</p> : null}
          </div>
          {vm.topics.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={topicFieldId} className="text-[13px] font-medium text-fg">
                Konu (isteğe bağlı)
              </label>
              <select id={topicFieldId} {...vm.form.register('topicId')} className={selectClass}>
                <option value="">Dersin geneli</option>
                {vm.topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.weekNumber === null ? topic.title : `${topic.weekNumber}. hafta · ${topic.title}`}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-fg">Etiket</p>
            <SegmentedControl<TaskGroup> label="Etiket" options={LABELS} value={vm.group} onChange={vm.onGroup} className="flex-wrap" />
          </div>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <TextField
              label={vm.group === 'homework' ? 'Teslim günü' : 'Gün'}
              type="date"
              hint={vm.group === 'homework' ? 'İş, teslime kadarki günlere paylaştırılır.' : undefined}
              error={errors.dueDate?.message ?? null}
              {...vm.form.register('dueDate', { onChange: () => vm.onTouch('dueDate') })}
            />
            <TextField
              label="Süre (dk)"
              inputMode="numeric"
              error={errors.minutes?.message ?? null}
              {...vm.form.register('minutes', { onChange: () => vm.onTouch('minutes') })}
            />
          </div>
        </form>
      )}
    </Dialog>
  );
}
