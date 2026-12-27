import { courseAccent, type CourseWithStats, useCourse, useSetGeneralStudy } from '@entities/course';
import { SyllabusUploadButton } from '@features/syllabus-upload';
import { TermWeekPicker } from '@features/term-week';
import { TopicAddDialog } from '@features/topic-add';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button } from '@shared/ui';
import { CircleCheck, ClipboardPaste } from 'lucide-react';
import { useState } from 'react';

/** "Bu derslerde neler işleniyor?": a pasted list, the syllabus, or no topics at all. */
export function TopicsStep({ courses }: { courses: readonly CourseWithStats[] }) {
  return (
    <div className="space-y-5">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {courses.map((course) => (
          <CourseTopicsRow key={course.id} course={course} />
        ))}
      </ul>
      <TermWeekPicker />
    </div>
  );
}

function CourseTopicsRow({ course }: { course: CourseWithStats }) {
  const detail = useCourse(course.id);
  const general = useSetGeneralStudy();
  const [pasting, setPasting] = useState(false);
  const hasTopics = course.topicCount > 0;
  const whole = !hasTopics && detail.data?.generalStudy === true;

  return (
    <li className="space-y-2 px-3 py-3">
      <div className="flex items-center gap-2">
        <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: courseAccent(course) }} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-fg">{course.name}</span>
        {hasTopics || whole ? <CircleCheck className="size-4 shrink-0 text-success" aria-hidden /> : null}
        <span className="shrink-0 text-[13px] text-fg-muted">{hasTopics ? `${course.topicCount} konu` : whole ? 'haftada bir genel çalışma' : 'konu yok'}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={ClipboardPaste} onClick={() => setPasting(true)}>
          Konuları yapıştır
        </Button>
        <SyllabusUploadButton courseId={course.id} courseName={course.name} />
        {hasTopics ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={whole}
            loading={general.isPending}
            onClick={() =>
              general.mutate({ courseId: course.id, on: !whole }, { onError: (error) => showToast(describeError(error).message, 'danger') })
            }
          >
            {whole ? 'Vazgeç, konu gireceğim' : 'Konusuz çalış'}
          </Button>
        )}
      </div>
      {pasting ? <TopicAddDialog open onClose={() => setPasting(false)} courseId={course.id} courseName={course.name} /> : null}
    </li>
  );
}
