import { Button, PasswordField } from '@shared/ui';
import type { LlmApiKeyController } from '../model/useLlmApiKey';
import { LlmKeyHelp } from './LlmKeyHelp';

/** The key's box and how to get one. */
export function LlmApiKeyForm({ apiKey }: { apiKey: LlmApiKeyController }) {
  return (
    <div className="space-y-3">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          apiKey.onSave();
        }}
      >
        <PasswordField
          label={apiKey.hasKey ? 'Yeni anahtar' : 'OpenRouter anahtarı'}
          placeholder="sk-or-v1-…"
          autoComplete="off"
          value={apiKey.draft}
          onChange={(event) => apiKey.onChangeDraft(event.target.value)}
        />
        <Button type="submit" loading={apiKey.isSaving} disabled={!apiKey.canSave}>
          {apiKey.hasKey ? 'Anahtarı değiştir' : 'Anahtarı kaydet'}
        </Button>
      </form>
      <LlmKeyHelp hasKey={apiKey.hasKey} />
    </div>
  );
}
