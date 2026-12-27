import { EXAM_KIND_LABEL, SELECTABLE_EXAM_KINDS } from '@entities/exam';
import { Button, TextField } from '@shared/ui';
import { Plus } from 'lucide-react';
import { useId } from 'react';
import type { ExamEditorController } from '../model/useExamEditor';

/** "Sınav ekle": kind, title, date, and the syllabus weeks it covers. */
export function ExamForm({ editor }: { editor: ExamEditorController }) {
  const kindId = useId();
  return (
    <form
      className="space-y-3 rounded-xl border border-border bg-surface-muted/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void editor.onSubmit();
      }}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-[9rem_1fr_11rem]">
        <div className="flex flex-col gap-2">
          <label htmlFor={kindId} className="text-xs font-medium text-fg">
            Tür
          </label>
          <select id={kindId} {...editor.register('kind')} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-fg shadow-soft">
            {SELECTABLE_EXAM_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {EXAM_KIND_LABEL[kind]}
              </option>
            ))}
          </select>
        </div>
        <TextField label="Adı" {...editor.register('title')} error={editor.errors.title} />
        <TextField label="Tarih" type="date" {...editor.register('examDate')} error={editor.errors.examDate} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="İlk hafta (isteğe bağlı)"
          inputMode="numeric"
          placeholder="1"
          {...editor.register('fromWeek')}
          error={editor.errors.fromWeek}
        />
        <TextField
          label="Son hafta (isteğe bağlı)"
          inputMode="numeric"
          placeholder="örn. 7"
          hint="Bu haftaların konuları sınava bağlanır; sonra sınav ekranından tek tek de seçebilirsin."
          {...editor.register('untilWeek')}
          error={editor.errors.untilWeek}
        />
      </div>
      <Button variant="secondary" type="submit" icon={Plus} loading={editor.isSaving}>
        Sınavı ekle
      </Button>
    </form>
  );
}
