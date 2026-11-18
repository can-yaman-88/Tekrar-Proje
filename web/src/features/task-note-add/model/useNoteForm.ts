import { zodResolver } from '@hookform/resolvers/zod';
import { useAddTaskNote, useDeleteTaskNote, type TaskNote } from '@entities/task-note';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useForm } from 'react-hook-form';
import { NOTE_MAX_LENGTH, NoteFormSchema, type NoteFormValues } from '../domain/note.schema';

export function useNoteForm(taskId: string) {
  const addNote = useAddTaskNote(taskId);
  const deleteNote = useDeleteTaskNote(taskId);
  const form = useForm<NoteFormValues>({ resolver: zodResolver(NoteFormSchema), defaultValues: { body: '' } });

  return {
    register: form.register,
    error: form.formState.errors.body?.message ?? null,
    maxLength: NOTE_MAX_LENGTH,
    isSaving: addNote.isPending,
    onSubmit: form.handleSubmit(({ body }) =>
      addNote.mutate(body, {
        onSuccess: () => form.reset({ body: '' }),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    ),
    onDelete: async (note: TaskNote) => {
      const confirmed = await confirmAction({
        title: 'Not silinsin mi?',
        message: note.body.length > 140 ? `${note.body.slice(0, 140)}…` : note.body,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (!confirmed) return;
      deleteNote.mutate(note.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
    },
    isDeleting: deleteNote.isPending,
  };
}

export type NoteFormController = ReturnType<typeof useNoteForm>;
