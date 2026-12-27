import { Button, Dialog, TextField } from '@shared/ui';
import { useState } from 'react';
import { MAX_TITLE, MAX_WEEK } from '../domain/parse-topic-list';
import { weekFromInput } from '../model/useTopicListDraft';
import { useTopicWrites } from '../model/useTopicWrites';

export interface TopicEditDialogProps {
  courseId: string;
  topic: { id: string; title: string; weekNumber: number | null };
  onClose: () => void;
}

/** One topic's name and week. Its reviews, tasks and notes stay with it. */
export function TopicEditDialog({ courseId, topic, onClose }: TopicEditDialogProps) {
  const [title, setTitle] = useState(topic.title);
  const [week, setWeek] = useState(topic.weekNumber === null ? '' : String(topic.weekNumber));
  const { update } = useTopicWrites(courseId);
  const weekNumber = weekFromInput(week);
  const name = title.replace(/\s+/g, ' ').trim();
  const changed = name !== topic.title || weekNumber !== topic.weekNumber;

  const save = () => {
    if (!name || weekNumber === undefined || !changed) return;
    update.mutate(
      {
        topicId: topic.id,
        title: topic.title,
        patch: { ...(name === topic.title ? {} : { title: name }), ...(weekNumber === topic.weekNumber ? {} : { weekNumber }) },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Konuyu düzenle"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={update.isPending}>
            Vazgeç
          </Button>
          <Button type="submit" form="topic-edit" loading={update.isPending} disabled={!name || weekNumber === undefined || !changed}>
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id="topic-edit"
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <TextField label="Adı" value={title} maxLength={MAX_TITLE} onChange={(event) => setTitle(event.target.value)} error={name ? null : 'Konunun bir adı olmalı.'} data-autofocus />
        <TextField
          label="Haftası"
          inputMode="numeric"
          value={week}
          onChange={(event) => setWeek(event.target.value)}
          placeholder="boş bırakabilirsin"
          error={weekNumber === undefined ? `Hafta 1 ile ${MAX_WEEK} arasında olmalı.` : null}
        />
      </form>
    </Dialog>
  );
}
