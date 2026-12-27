import { useCourseTopics } from '@entities/topic';
import { Button, Dialog } from '@shared/ui';
import { useMemo } from 'react';
import { useTopicListDraft } from '../model/useTopicListDraft';
import { useTopicWrites } from '../model/useTopicWrites';
import { TopicListEditor } from './TopicListEditor';

export interface TopicAddDialogProps {
  open: boolean;
  onClose: () => void;
  courseId: string;
  courseName: string;
}

/** "Konu ekle": one topic or a whole pasted list, checked first, then written in one undoable step. */
export function TopicAddDialog({ open, onClose, courseId, courseName }: TopicAddDialogProps) {
  const topics = useCourseTopics(courseId);
  const existing = useMemo(() => (topics.data ?? []).map((topic) => topic.title), [topics.data]);
  const draft = useTopicListDraft(existing);
  const { add } = useTopicWrites(courseId);
  const close = () => {
    if (add.isPending) return;
    draft.reset();
    onClose();
  };
  const save = () =>
    add.mutate(draft.topics, {
      onSuccess: () => {
        draft.reset();
        onClose();
      },
    });

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Konu ekle"
      description={`${courseName} dersine. Önce ne ekleneceğini görürsün.`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={add.isPending}>
            Vazgeç
          </Button>
          <Button onClick={save} loading={add.isPending} disabled={draft.topics.length === 0}>
            {draft.topics.length > 1 ? `${draft.topics.length} konuyu ekle` : 'Konuyu ekle'}
          </Button>
        </>
      }
    >
      <TopicListEditor draft={draft} disabled={add.isPending} />
    </Dialog>
  );
}
