import { confirmAction } from '@shared/lib/confirm';
import { Button, Card, CardHeader, PasswordField, Skeleton } from '@shared/ui';
import { KeyRound } from 'lucide-react';
import type { LlmApiKeyController } from '../model/useLlmApiKey';
import { LlmKeyHelp } from './LlmKeyHelp';

export function LlmApiKeyCard({ apiKey }: { apiKey: LlmApiKeyController }) {
  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        title="Yapay zekâ anahtarı"
        description="Tekrar'ın kendi yapay zekâ özellikleri (asistan, değerlendirme, izlence, haftalık plan) senin OpenRouter anahtarınla çalışır ve ücreti senin hesabından düşer. Anahtar sunucuda şifreli saklanır; uygulamaya bir daha inmez, bu yüzden kutucuk her zaman boş açılır."
      />
      <div className="space-y-3 px-5 pb-5">
        {apiKey.isLoading ? (
          <Skeleton className="h-11 w-full" />
        ) : apiKey.hasKey ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-success-muted/40 px-3 py-2.5">
            <p className="flex-1 text-sm text-success">Anahtar tanımlı: {apiKey.keyLabel}</p>
            <Button
              variant="secondary"
              size="sm"
              loading={apiKey.isClearing}
              onClick={() => {
                void confirmAction({
                  title: 'Anahtar silinsin mi?',
                  message:
                    'Anahtarın olmadan Tekrar’ın kendi yapay zekâ özellikleri çalışmaz. Dış yapay zekâ olarak bağladığın Claude ya da ChatGPT çalışmaya devam eder.',
                  confirmLabel: 'Sil',
                  tone: 'danger',
                }).then((confirmed) => {
                  if (confirmed) apiKey.onClear();
                });
              }}
            >
              Sil
            </Button>
          </div>
        ) : (
          <p className="text-sm text-fg-muted">
            Henüz anahtar girmedin. Claude ya da ChatGPT üyeliğin varsa onu dış yapay zekâ olarak bağlayıp anahtarsız
            kullanabilirsin; Tekrar’ın kendi içindeki yapay zekâ özellikleri için buraya anahtarını gir.
          </p>
        )}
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
        <p className="text-[13px] text-fg-muted">Bakiye yetmezse çağrılar “bakiye yetmedi” hatasıyla döner.</p>
      </div>
    </Card>
  );
}
