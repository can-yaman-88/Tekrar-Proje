import type { IsoDate } from '@contracts/enums.contract';
import { courseAccent, type CourseWithStats } from '@entities/course';
import { useExamsBetween } from '@entities/exam';
import { useHiddenModules } from '@entities/profile';
import { ExamForm, useExamEditor } from '@features/exam-edit';
import { SyllabusFindingsCallout } from '@features/syllabus-review';
import { addDays, formatShortDate } from '@shared/lib/date';
import { IconButton } from '@shared/ui';
import { SchoolRadar } from '@widgets/school-radar';
import { Trash2 } from 'lucide-react';
import { useId, useState } from 'react';

/** "Sınavların ne zaman?": typed in, taken from the syllabus, or from the school's calendar. */
export function ExamsStep({ courses, today }: { courses: readonly CourseWithStats[]; today: IsoDate }) {
  const hidden = useHiddenModules();
  const [picked, setPicked] = useState<string | null>(null);
  const [school, setSchool] = useState(false);
  const courseId = (courses.find((course) => course.id === picked) ?? courses[0])?.id ?? '';
  const selectId = useId();

  return (
    <div className="space-y-5">
      <SyllabusFindingsCallout />
      <ExamList today={today} />
      <div className="space-y-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={selectId} className="text-[13px] font-medium text-fg">
            Ders
          </label>
          <select id={selectId} value={courseId} onChange={(event) => setPicked(event.target.value)} className="h-11 rounded-lg border border-border bg-surface px-3 text-[15px] text-fg">
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        </div>
        {courseId ? <CourseExamForm key={courseId} courseId={courseId} /> : null}
      </div>
      {hidden.includes('radar') ? null : (
        <details className="rounded-xl border border-border px-4 py-3" onToggle={(event) => setSchool(event.currentTarget.open)}>
          <summary className="cursor-pointer text-[15px] font-medium text-fg">
            Okul takvimimi bağla <span className="font-normal text-fg-muted">(isteğe bağlı)</span>
          </summary>
          <p className="mt-2 mb-3 text-[13px] text-fg-muted">Okulun Moodle kullanıyorsa teslim ve sınav tarihleri oradan da gelir. Sonra Radar’dan da bağlayabilirsin.</p>
          {school ? <SchoolRadar /> : null}
        </details>
      )}
    </div>
  );
}

function CourseExamForm({ courseId }: { courseId: string }) {
  return <ExamForm editor={useExamEditor(courseId)} />;
}

/** Far enough for a year's finals. */
const EXAM_DAYS = 300;

function ExamList({ today }: { today: IsoDate }) {
  const exams = useExamsBetween(today, addDays(today, EXAM_DAYS));
  const editor = useExamEditor(exams.data?.[0]?.course.id ?? '');
  if (!exams.data || exams.data.length === 0) return null;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Eklediğin sınavlar">
      {exams.data.map((exam) => (
        <li key={exam.id} className="flex items-center gap-2 px-3 py-1.5">
          <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: courseAccent(exam.course) }} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[15px] text-fg">
            {exam.course.name} · {exam.title}
          </span>
          <span className="shrink-0 text-[13px] text-fg-muted tabular-nums">{formatShortDate(exam.examDate)}</span>
          <IconButton icon={Trash2} label={`${exam.course.name} ${exam.title} sınavını sil`} disabled={editor.isRemoving} onClick={() => editor.onRemove(exam.id)} />
        </li>
      ))}
    </ul>
  );
}
