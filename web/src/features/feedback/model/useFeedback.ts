import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { sendFeedback } from '../data/feedback.api';
import { cleanFeedback, feedbackPage } from './feedback';

/** State of the "Bir şey mi ters gitti?" dialog: the note, sending it, closing. */
export function useFeedback(pathname: string, onDone: () => void) {
  const [text, setText] = useState('');
  const note = cleanFeedback(text);
  const page = feedbackPage(pathname);

  const send = useMutation({
    mutationFn: () => sendFeedback(note ?? '', page),
    onSuccess: () => {
      setText('');
      showToast('Notun iletildi, teşekkürler.', 'success');
      onDone();
    },
  });

  return {
    text,
    setText,
    page,
    canSend: note !== null && !send.isPending,
    isSending: send.isPending,
    error: send.error ? describeError(send.error).message : null,
    onSubmit: () => {
      if (note !== null) send.mutate();
    },
  };
}
