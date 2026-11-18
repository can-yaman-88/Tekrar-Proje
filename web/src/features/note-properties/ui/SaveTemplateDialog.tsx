import { type Note, useSaveNoteTemplate } from '@entities/note';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, TextField } from '@shared/ui';
import { LayoutTemplate } from 'lucide-react';
import { useState } from 'react';

/**
 * "Şablon olarak kaydet": the note's shape — its text, kind, tags and
 * properties — as one of the student's own templates. In the title,
 * {{konu}}, {{ders}} and {{tarih}} are filled in when a note is made from it.
 */
export function SaveTemplateDialog({ note, body, onClose }: { note: Note; body: string; onClose: () => void }) {
  const save = useSaveNoteTemplate();
  const [name, setName] = useState(note.title.slice(0, 60));
  const [description, setDescription] = useState('');
  const [title, setTitle] = useState(note.topicTitle && note.title.includes(note.topicTitle) ? note.title.replace(note.topicTitle, '{{konu}}') : '{{konu}}');

  const submit = async () => {
    if (!name.trim()) {
      showToast('Şablona bir ad ver.', 'info');
      return;
    }
    try {
      await save.mutateAsync({
        id: crypto.randomUUID(),
        name,
        description,
        kind: note.kind === 'daily' ? 'general' : note.kind,
        title,
        body,
        tags: note.tags,
        properties: note.properties,
      });
      showToast('Şablon kaydedildi; “Yeni not”ta “Şablonlarım” altında.', 'success');
      onClose();
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Şablon olarak kaydet"
      description="Bu notun metni, türü, etiketleri ve özellikleri yeni notlar için şablon olur."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={LayoutTemplate} onClick={() => void submit()} loading={save.isPending}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Şablonun adı" value={name} onChange={(event) => setName(event.target.value.slice(0, 60))} data-autofocus />
        <TextField label="Kısa açıklama" value={description} onChange={(event) => setDescription(event.target.value.slice(0, 200))} placeholder="Laboratuvar föyü: amaç, düzenek, ölçümler" />
        <TextField
          label="Yeni notun adı"
          value={title}
          onChange={(event) => setTitle(event.target.value.slice(0, 200))}
          hint="{{konu}}, {{ders}} ve {{tarih}} not açılırken doldurulur."
        />
      </div>
    </Dialog>
  );
}
