import { mondayOf, teachingWeekOf, termStartFor } from '@domain/term';
import { useCourseTerms, useSetTermStart } from '@entities/course';
import { formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useId, useState } from 'react';
import { sharedTermStart } from '../model/useTermWeek';

const WEEKS = Array.from({ length: 16 }, (_, index) => index + 1);
const fieldClass =
  'h-11 rounded-lg border border-border bg-surface px-3 text-[15px] text-fg hover:border-border-strong focus-visible:border-primary focus-visible:outline-none disabled:opacity-60';

/**
 * "Bu hafta derslerin kaçıncı haftası?" for every course at once, saved as it
 * is picked. Before the term, the day it starts is asked instead.
 */
export function TermWeekPicker() {
  const today = useToday();
  const terms = useCourseTerms();
  const save = useSetTermStart();
  const id = useId();
  const [asksDate, setAsksDate] = useState(false);

  const courses = terms.data ?? [];
  const start = sharedTermStart(courses);
  const week = start === null ? null : teachingWeekOf(start, today);
  const notStarted = asksDate || (week !== null && week < 1);
  const value = notStarted ? '0' : week === null ? '' : String(Math.min(week, 16));

  const write = (termStartDate: string) =>
    save.mutate(
      // A course whose syllabus gave a date of its own keeps it.
      { courseIds: courses.filter((course) => course.termStartDate === null || course.termStartDate === start).map((course) => course.id), termStartDate },
      { onError: (error) => showToast(describeError(error).message, 'danger') },
    );

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[15px] font-medium text-fg">
        Bu hafta derslerin kaçıncı haftası?
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={id}
          value={value}
          disabled={terms.isPending || courses.length === 0}
          onChange={(event) => {
            const picked = event.target.value;
            setAsksDate(picked === '0');
            if (picked !== '' && picked !== '0') write(termStartFor(today, Number(picked)));
          }}
          className={fieldClass}
        >
          <option value="" disabled>
            Seç
          </option>
          <option value="0">Dersler daha başlamadı</option>
          {WEEKS.map((number) => (
            <option key={number} value={number}>
              {number}. hafta
            </option>
          ))}
        </select>
        {notStarted ? (
          <input
            type="date"
            aria-label="Dersler hangi gün başlıyor?"
            min={today}
            value={week !== null && week < 1 && start !== null ? start : ''}
            onChange={(event) => {
              if (!event.target.value) return;
              write(mondayOf(event.target.value));
              setAsksDate(false);
            }}
            className={fieldClass}
          />
        ) : null}
      </div>
      <p className="text-[13px] text-fg-muted">
        {notStarted
          ? start !== null && week !== null && week < 1
            ? `İlk hafta ${formatShortDate(start)} haftası. Haftası gelmeyen konular plana girmez.`
            : 'Derslerin başladığı günü seç.'
          : week === null
            ? 'Seçersen plan, derste henüz işlenmemiş konuları bekletir.'
            : 'Plan, sonraki haftaların konularını bekletir.'}
      </p>
    </div>
  );
}
