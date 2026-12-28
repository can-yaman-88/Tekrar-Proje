import { APP } from '@domain/app-name';
import { confirmAction } from '@shared/lib/confirm';
import { Button, Card, CardHeader, Skeleton } from '@shared/ui';
import { KeyRound } from 'lucide-react';
import type { LlmApiKeyController } from '../model/useLlmApiKey';
import { LlmApiKeyForm } from './LlmApiKeyForm';

export function LlmApiKeyCard({ apiKey }: { apiKey: LlmApiKeyController }) {
  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        title="Yapay zekâ anahtarı"
        description={`${APP.of} kendi yapay zekâ özellikleri (asistan, değerlendirme, izlence okuma) senin OpenRouter anahtarınla çalışır ve ücreti senin hesabından düşer. Anahtar sunucuda şifreli saklanır; uygulamaya bir daha inmez, bu yüzden kutucuk her zaman boş açılır.`}
      />
      <div className="space-y-3 px-4 pb-4">
        {apiKey.isLoading ? (
          <Skeleton className="h-11 w-full" />
        ) : apiKey.hasKey ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-success-muted/40 px-3 py-3">
            <p className="flex-1 text-sm text-success">Anahtar tanımlı: {apiKey.keyLabel}</p>
            <Button
              variant="secondary"
              size="sm"
              loading={apiKey.isClearing}
              onClick={() => {
                void confirmAction({
                  title: 'Anahtar silinsin mi?',
                  message:
                    `Anahtarın olmadan ${APP.of} kendi yapay zekâ özellikleri çalışmaz. Dışarıdan bağladığın bir yapay zekâ varsa çalışmaya devam eder.`,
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
            Henüz anahtar girmedin. {APP.of} kendi içindeki yapay zekâ özellikleri (asistan, günlük değerlendirme, izlence
            okuma) için buraya anahtarını gir.
          </p>
        )}
        <LlmApiKeyForm apiKey={apiKey} />
        <p className="text-xs text-fg-muted">Bakiye yetmezse çağrılar “bakiye yetmedi” hatasıyla döner.</p>
      </div>
    </Card>
  );
}
