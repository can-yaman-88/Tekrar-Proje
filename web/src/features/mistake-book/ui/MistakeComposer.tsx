import { MISTAKE_BODY_MAX, MISTAKE_CONCEPT_MAX } from '@entities/topic-mistake';
import { Button, TextArea, TextField } from '@shared/ui';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MistakeActions } from '../model/useMistakeActions';

/**
 * Writing a slip down by hand, without waiting for the evening check-in. The
 * sentence is what matters; the label only groups it.
 */
export function MistakeComposer({
  topicId,
  actions,
  onDone,
}: {
  topicId: string;
  actions: MistakeActions;
  onDone?: () => void;
}) {
  const [body, setBody] = useState('');
  const [concept, setConcept] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!actions.add(topicId, body, concept.trim() === '' ? null : concept)) return;
    setBody('');
    setConcept('');
    onDone?.();
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-surface-muted/40 p-3.5">
      <TextArea
        label="Nerede takıldın?"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={MISTAKE_BODY_MAX}
        rows={2}
        placeholder="Örn. birim çevirirken paydayı ters alıyorum"
      />
      <TextField
        label="Kısa etiket (isteğe bağlı)"
        value={concept}
        onChange={(event) => setConcept(event.target.value)}
        maxLength={MISTAKE_CONCEPT_MAX}
        placeholder="Örn. Mol hesapları"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" icon={Plus}>
          Deftere ekle
        </Button>
        {onDone ? (
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Vazgeç
          </Button>
        ) : null}
      </div>
    </form>
  );
}
