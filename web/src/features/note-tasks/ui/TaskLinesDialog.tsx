import type { IsoDate } from '@contracts/enums.contract';
import { useLibraryPlaces } from '@entities/attachment';
import { findTaskLines, linkTaskLines, type Note, type TaskLine } from '@entities/note';
import { type NewTask, TASK_GROUP_LABEL, TASK_TYPE_BY_GROUP, type TaskGroup, useCreateTasks } from '@entities/task';
import { addDays, formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, Dialog } from '@shared/ui';
import { ListPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { guessTopic } from '../model/guessTopic';

export interface TaskLinesDialogProps {
  open: boolean;
  onClose: () => void;
  note: Note;
  /** The note's text as it reads now. */
  body: string;
  /** Writes the note with the taken-out lines linked to their tasks (a version is kept). */
  onLinked: (next: string) => Promise<void>;
}

interface Row {
  line: TaskLine;
  include: boolean;
  title: string;
  dueDate: IsoDate;
  topicId: string;
  group: TaskGroup;
  minutes: number;
}

const GROUPS: TaskGroup[] = ['homework', 'concepts', 'quiz', 'feynman'];

/** The label a line reads like: "ödev" → Ödev, "feynman" → Feynman, "soru / test" → Sınav, else Concepts. */
function groupOf(title: string): TaskGroup {
  const folded = title.toLocaleLowerCase('tr');
  if (/ödev|teslim|proje|rapor/.test(folded)) return 'homework';
  if (/feynman|anlat/.test(folded)) return 'feynman';
  if (/soru|test|quiz|sınav|problem/.test(folded)) return 'quiz';
  return 'concepts';
}

/**
 * "Satırlardan görev çıkar": the note's open to-do lines (`- [ ] … @yarın`)
 * shown as the tasks they would become — day, topic, label, minutes — to be
 * checked first; the ticked ones are written to the plan under ids the app
 * chose, and each line becomes a link to its task.
 */
export function TaskLinesDialog({ open, onClose, note, body, onLinked }: TaskLinesDialogProps) {
  const today = useToday();
  const places = useLibraryPlaces(today);
  const create = useCreateTasks();
  const base = note.dailyDate ?? today;
  const lines = useMemo(() => findTaskLines(body, base), [base, body]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  // Read once the places are known: each line's topic guessed from its words.
  const shown: Row[] =
    rows ??
    lines.map((line) => ({
      line,
      include: true,
      title: line.title,
      dueDate: line.dueDate ?? (note.dailyDate ? addDays(note.dailyDate, 1) : today),
      topicId: guessTopic(line.title, places.data, note.topicId) ?? '',
      group: groupOf(line.title),
      minutes: line.minutes ?? 30,
    }));
  const change = (index: number, patch: Partial<Row>) => setRows(shown.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const courseName = new Map((places.data?.courses ?? []).map((course) => [course.id, course.name]));
  const topics = [...(places.data?.topics ?? [])].sort(
    (a, b) => (courseName.get(a.courseId) ?? '').localeCompare(courseName.get(b.courseId) ?? '', 'tr') || (a.week ?? 99) - (b.week ?? 99) || a.position - b.position,
  );
  const picked = shown.filter((row) => row.include);
  const missingTopic = picked.some((row) => !row.topicId);

  const save = async () => {
    if (picked.length === 0 || missingTopic) return;
    setBusy(true);
    const created = picked.map((row) => ({ row, id: crypto.randomUUID() }));
    const tasks: NewTask[] = created.map(({ row, id }) => ({
      id,
      topicId: row.topicId,
      title: row.title.trim() || row.line.title,
      type: row.group === 'homework' ? 'problem_set' : TASK_TYPE_BY_GROUP[row.group],
      source: row.group === 'homework' ? 'homework' : 'manual',
      dueDate: row.dueDate,
      estimatedMinutes: Math.min(600, Math.max(5, Math.round(row.minutes))),
    }));
    try {
      await create.mutateAsync(tasks);
      await onLinked(linkTaskLines(body, created.map(({ row, id }) => ({ line: row.line, taskId: id, title: row.title.trim() || row.line.title }))));
      showToast(`${tasks.length} görev plana eklendi; satırlar görevlere bağlandı.`, 'success');
      onClose();
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title="Satırlardan görev çıkar"
      description="Notundaki işaretlenmemiş yapılacaklar (- [ ] …) görev olarak plana yazılır. @yarın, @cuma, @5 Kasım günü; ~45dk süreyi verir. Önce kontrol et."
      footer={
        <>
          {missingTopic ? <span className="mr-auto text-sm text-warning">Her görevin bir konusu olmalı.</span> : null}
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={ListPlus} onClick={() => void save()} loading={busy} disabled={picked.length === 0 || missingTopic}>
            {picked.length} görevi plana ekle
          </Button>
        </>
      }
    >
      {shown.length === 0 ? (
        <Callout tone="info" title="Çıkarılacak satır yok">
          Notta işaretlenmemiş bir yapılacak satırı yok. Örnek: <code>- [ ] Fizik ödevi 3. soru @yarın ~45dk</code>
        </Callout>
      ) : (
        <ul className="space-y-3">
          {shown.map((row, index) => (
            <li key={`${row.line.from}`} className="rounded-xl border border-border p-3">
              <label className="mb-2 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 size-4 accent-primary" checked={row.include} onChange={(event) => change(index, { include: event.target.checked })} />
                <input
                  value={row.title}
                  onChange={(event) => change(index, { title: event.target.value.slice(0, 200) })}
                  aria-label="Görevin adı"
                  className="min-w-0 flex-1 rounded-md bg-transparent px-1 font-medium text-fg outline-none focus:bg-surface-muted"
                />
              </label>
              <div className="grid gap-2 pl-6 text-xs sm:grid-cols-[1fr_9rem_8rem_6rem]">
                <label className="flex flex-col gap-1 text-fg-muted">
                  Konu
                  <select
                    value={row.topicId}
                    onChange={(event) => change(index, { topicId: event.target.value })}
                    className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg"
                  >
                    <option value="">Konu seç…</option>
                    {topics.map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {courseName.get(topic.courseId) ?? ''} › {topic.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-fg-muted">
                  Gün ({formatShortDate(row.dueDate)})
                  <input
                    type="date"
                    value={row.dueDate}
                    onChange={(event) => event.target.value && change(index, { dueDate: event.target.value })}
                    className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg"
                  />
                </label>
                <label className="flex flex-col gap-1 text-fg-muted">
                  Etiket
                  <select
                    value={row.group}
                    onChange={(event) => change(index, { group: event.target.value as TaskGroup })}
                    className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg"
                  >
                    {GROUPS.map((group) => (
                      <option key={group} value={group}>
                        {TASK_GROUP_LABEL[group]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-fg-muted">
                  Dakika
                  <input
                    type="number"
                    min={5}
                    max={600}
                    step={5}
                    value={row.minutes}
                    onChange={(event) => change(index, { minutes: Number(event.target.value) || 30 })}
                    className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg tabular-nums"
                  />
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
