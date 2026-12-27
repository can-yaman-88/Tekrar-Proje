import { EXAM_KIND_LABEL } from '@entities/exam';
import { useSettleFindings, type WaitingFindings } from '@entities/syllabus-upload';
import { cn } from '@shared/lib/cn';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog } from '@shared/ui';
import { useState } from 'react';
import { approvedFrom, countLabel, type DeadlineRow, draftFromFindings, type ExamRow, type RowNote, rowProblem } from '../domain/review-draft';

const NOTE: Record<Exclude<RowNote, null>, string> = {
  'no-date': 'İzlencede tarihi yazmıyor. Eklemek istersen tarihini yaz.',
  past: 'Tarihi geçmiş.',
  estimated: 'Tarih hafta numarasından hesaplandı, kontrol et.',
};
const DEADLINE_LABEL = { homework: 'Ödev', project: 'Proje', presentation: 'Sunum', other: 'Teslim' } as const;
const fieldClass =
  'h-10 rounded-lg border border-border bg-surface px-2.5 text-[15px] text-fg hover:border-border-strong focus-visible:border-primary focus-visible:outline-none disabled:opacity-60';

export interface SyllabusReviewDialogProps {
  waiting: WaitingFindings;
  onClose: () => void;
}

/**
 * What a syllabus named besides its topics: exams and hand-ins, each open to
 * correction, written only when the student approves. Mount it only while open.
 */
export function SyllabusReviewDialog({ waiting, onClose }: SyllabusReviewDialogProps) {
  const today = useToday();
  const settle = useSettleFindings();
  const [draft, setDraft] = useState(() => draftFromFindings(waiting.findings, today));
  const approved = approvedFrom(draft);
  const label = countLabel(draft.exams.filter((row) => row.include).length, draft.deadlines.filter((row) => row.include).length);

  const editExam = (key: string, patch: Partial<ExamRow>) =>
    setDraft((current) => ({ ...current, exams: current.exams.map((row) => (row.key === key ? { ...row, ...patch } : row)) }));
  const editDeadline = (key: string, patch: Partial<DeadlineRow>) =>
    setDraft((current) => ({ ...current, deadlines: current.deadlines.map((row) => (row.key === key ? { ...row, ...patch } : row)) }));

  const save = () => {
    if (!approved) return;
    settle.mutate(
      { uploadId: waiting.uploadId, approved },
      {
        onSuccess: (added) => {
          const text = countLabel(added.exams, added.deadlines);
          showToast(text ? `${waiting.courseName}: ${text} eklendi.` : 'Liste kapandı, hiçbir şey eklenmedi.', text ? 'success' : 'info');
          onClose();
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`${waiting.courseName} izlencesinde bulunanlar`}
      description="Yanlış olanı düzelt ya da işaretini kaldır. Onayladıkların derse eklenir."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={settle.isPending}>
            Sonra bakarım
          </Button>
          <Button onClick={save} loading={settle.isPending} disabled={approved === null}>
            {label ? `${label} ekle` : 'Hiçbirini ekleme'}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {draft.deadlines.length > 0 ? (
          <Section title="Teslimler" hint="Ödev olarak eklenir; iş, teslime kadarki günlere paylaştırılır.">
            {draft.deadlines.map((row) => (
              <FoundRow key={row.key} row={row} kindLabel={DEADLINE_LABEL[row.source.kind]} disabled={settle.isPending} onEdit={(patch) => editDeadline(row.key, patch)}>
                <label className="flex items-center gap-1.5 text-[13px] text-fg-muted">
                  <input
                    inputMode="numeric"
                    value={row.minutes}
                    disabled={settle.isPending || !row.include}
                    onChange={(event) => editDeadline(row.key, { minutes: event.target.value })}
                    aria-label={`${row.title} süresi (dakika)`}
                    className={cn(fieldClass, 'w-16 text-center tabular-nums')}
                  />
                  dk
                </label>
              </FoundRow>
            ))}
          </Section>
        ) : null}
        {draft.exams.length > 0 ? (
          <Section title="Sınavlar" hint="Kapsadığı haftalar yazıyorsa konuları da bağlanır.">
            {draft.exams.map((row) => (
              <FoundRow key={row.key} row={row} kindLabel={EXAM_KIND_LABEL[row.source.kind]} disabled={settle.isPending} onEdit={(patch) => editExam(row.key, patch)} />
            ))}
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-[15px] font-semibold text-fg">{title}</h3>
        <p className="text-[13px] text-fg-muted">{hint}</p>
      </div>
      <ul className="divide-y divide-border rounded-xl border border-border">{children}</ul>
    </section>
  );
}

interface FoundRowProps {
  row: ExamRow | DeadlineRow;
  kindLabel: string;
  disabled: boolean;
  onEdit: (patch: { include?: boolean; title?: string; date?: string }) => void;
  children?: React.ReactNode;
}

function FoundRow({ row, kindLabel, disabled, onEdit, children }: FoundRowProps) {
  const problem = rowProblem(row);
  return (
    <li className={cn('flex items-start gap-3 px-3 py-3', !row.include && 'bg-surface-muted/50')}>
      <input
        type="checkbox"
        checked={row.include}
        disabled={disabled}
        onChange={(event) => onEdit({ include: event.target.checked })}
        aria-label={`${row.title} eklensin`}
        className="mt-2.5 size-5 shrink-0 accent-primary"
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={row.title}
            disabled={disabled || !row.include}
            maxLength={120}
            onChange={(event) => onEdit({ title: event.target.value })}
            aria-label={`${kindLabel} adı`}
            className={cn(fieldClass, 'min-w-40 flex-1')}
          />
          <input
            type="date"
            value={row.date}
            disabled={disabled}
            // A date given to a row without one is a yes to it.
            onChange={(event) => onEdit({ date: event.target.value, ...(event.target.value && !row.include ? { include: true } : {}) })}
            aria-label={`${row.title} tarihi`}
            className={fieldClass}
          />
          {children}
        </div>
        <p className={cn('text-[13px]', problem ? 'text-danger' : row.note ? 'text-warning' : 'text-fg-muted')}>
          {problem ?? [kindLabel, row.source.weightPercent ? `notun %${row.source.weightPercent}` : null, row.note ? NOTE[row.note] : null].filter(Boolean).join(' · ')}
        </p>
      </div>
    </li>
  );
}
