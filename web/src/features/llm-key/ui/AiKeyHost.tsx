import { useAiKeyStore } from '@shared/lib/ai-key';
import { useToastStore } from '@shared/lib/toast';
import { Button, Dialog } from '@shared/ui';
import { useEffect } from 'react';
import { useLlmApiKey } from '../model/useLlmApiKey';
import { LlmApiKeyForm } from './LlmApiKeyForm';

/**
 * Opens when a feature that needs the AI was pressed on an account without a
 * key: the key goes in here, and the student presses the same thing again.
 * Mounted once, around every signed-in page.
 */
export function AiKeyHost() {
  const needed = useAiKeyStore((state) => state.needed);
  return needed ? <AiKeyDialog /> : null;
}

function AiKeyDialog() {
  const { message, close } = useAiKeyStore();
  const apiKey = useLlmApiKey({ onSaved: close });
  const toast = useToastStore((state) => state.current);
  const dismiss = useToastStore((state) => state.dismiss);
  // The feature's own error says the same thing under this window.
  useEffect(() => {
    if (toast && toast.message === message) dismiss(toast.id);
  }, [toast, message, dismiss]);

  return (
    <Dialog
      open
      onClose={close}
      title="Bunun için yapay zekâ anahtarı gerekiyor"
      description="Bu özellik senin OpenRouter hesabınla çalışır, ücreti oradan düşer. Anahtarı kaydedince aynı düğmeye yeniden bas."
      footer={
        <Button variant="ghost" onClick={close}>
          Şimdi değil
        </Button>
      }
    >
      <div className="space-y-4">
        <LlmApiKeyForm apiKey={apiKey} />
        <p className="text-[13px] text-fg-muted">Anahtarsız da ders, konu, sınav ve görev ekler, haftanı planlar, sayaçla çalışırsın.</p>
      </div>
    </Dialog>
  );
}
