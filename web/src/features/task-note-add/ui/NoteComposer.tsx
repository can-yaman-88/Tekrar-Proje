import { Button, TextArea } from '@shared/ui';
import type { NoteFormController } from '../model/useNoteForm';

export function NoteComposer({ form }: { form: NoteFormController }) {
  return (
    <form className="space-y-2" onSubmit={form.onSubmit} noValidate>
      <TextArea
        label="Yeni not"
        rows={3}
        maxLength={form.maxLength}
        placeholder="Nerede takıldın, hangi formülü unuttun? (Ctrl+Enter ile ekle)"
        error={form.error}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void form.onSubmit();
          }
        }}
        {...form.register('body')}
      />
      <div className="flex justify-end">
        <Button variant="secondary" type="submit" loading={form.isSaving}>
          Not ekle
        </Button>
      </div>
    </form>
  );
}
