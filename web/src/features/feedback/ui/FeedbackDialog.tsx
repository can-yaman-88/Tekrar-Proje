import { APP } from '@domain/app-name';
import { Button, Callout, Dialog, TextArea } from '@shared/ui';
import { FEEDBACK_MAX } from '../model/feedback';
import { useFeedback } from '../model/useFeedback';

interface FeedbackDialogProps {
  open: boolean;
  onClose: () => void;
  /** The page the student is on; it goes with the note. */
  pathname: string;
}

/** "Bir şey mi ters gitti?": a short note to whoever runs this Tekrar. */
export function FeedbackDialog({ open, onClose, pathname }: FeedbackDialogProps) {
  const feedback = useFeedback(pathname, onClose);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Bir şey mi ters gitti?"
      description={`Ne olduğunu kısaca yaz. Notun, bulunduğun sayfanın adıyla birlikte ${APP.it} çalıştıran kişiye gider.`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Vazgeç
          </Button>
          <Button type="submit" form="feedback-form" disabled={!feedback.canSend} loading={feedback.isSending}>
            Gönder
          </Button>
        </>
      }
    >
      <form
        id="feedback-form"
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          feedback.onSubmit();
        }}
      >
        <TextArea
          label="Notun"
          rows={5}
          maxLength={FEEDBACK_MAX}
          value={feedback.text}
          onChange={(event) => feedback.setText(event.target.value)}
          placeholder="Örneğin: Kartlar sayfasında Kaydet’e basınca hiçbir şey olmadı."
          hint={`Sayfa: ${feedback.page}`}
        />
        {feedback.error ? <Callout tone="danger">{feedback.error}</Callout> : null}
      </form>
    </Dialog>
  );
}
