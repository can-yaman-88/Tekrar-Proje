import type { SyllabusUpload } from '@entities/syllabus-upload';
import { Button, Callout, Card, CardHeader, Skeleton } from '@shared/ui';
import { FileUp, TriangleAlert, X } from 'lucide-react';
import { useRef } from 'react';
import { type SyllabusUploadController, uploadSummary } from '../model/useSyllabusUpload';

export interface SyllabusUploadCardProps {
  upload: SyllabusUploadController;
  uploads: readonly SyllabusUpload[];
  isLoadingUploads: boolean;
  onRemove: (upload: SyllabusUpload) => void;
  /** The upload being removed, if any. */
  removingId: string | null;
}

const STATUS_LABEL = {
  pending: 'sırada',
  processing: 'okunuyor…',
  succeeded: 'eklendi',
  failed: 'başarısız',
} as const;

/** Upload button + the state of recent uploads. */
export function SyllabusUploadCard({ upload, uploads, isLoadingUploads, onRemove, removingId }: SyllabusUploadCardProps) {
  const result = upload.result;
  const warnings = result?.warnings ?? [];
  const outOfCycleTopics = result?.outOfCycleTopics ?? [];
  const fileInput = useRef<HTMLInputElement | null>(null);

  return (
    <Card>
      <CardHeader
        icon={FileUp}
        title="İzlence yükle"
        description="Dersin PDF izlencesini seç. Haftalık konular eklenir; teslimleri ve sınavları önce sana gösterir."
      />
      <div className="space-y-3 px-5 pb-5">
        <input
          ref={fileInput}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          aria-label="PDF izlence seç"
          onChange={(event) => {
            upload.onFileChosen(event.target.files?.[0] ?? null);
            event.target.value = '';
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button icon={FileUp} loading={upload.isUploading} onClick={() => fileInput.current?.click()}>
            {upload.isUploading ? 'İşleniyor…' : 'PDF seç'}
          </Button>
          {upload.canRetry ? (
            <Button variant="secondary" disabled={upload.isUploading} onClick={upload.retry}>
              Aynı dosyayı tekrar dene
            </Button>
          ) : null}
        </div>
        <p className="text-[13px] text-fg-muted">
          Okumak için yapay zekâ anahtarı gerekir. Taranmış, yani fotoğraf gibi olan PDF'lerin yazısı okunamaz. İkisi de sana uymuyorsa dersin
          sayfasındaki “Konu ekle” listeyi yapıştırarak alır.
        </p>
        {upload.pickedName && upload.isUploading ? (
          <p className="text-[13px] text-fg-muted">{upload.pickedName} yükleniyor ve okunuyor…</p>
        ) : null}
        {upload.error ? (
          <Callout tone="danger" title="İzlence okunamadı">
            <p>{upload.error.message}</p>
          </Callout>
        ) : null}

        {result && !upload.isUploading && !upload.error ? (
          <Callout
            tone="info"
            title={`${result.courseName}: ${uploadSummary(result)}`}
            actions={
              <Button variant="ghost" size="sm" icon={X} onClick={upload.dismissResult}>
                Kapat
              </Button>
            }
          >
            {warnings.length === 0 && outOfCycleTopics.length === 0 ? <p>Her şey temiz okundu.</p> : null}
          </Callout>
        ) : null}

        {warnings.length > 0 ? (
          <div className="space-y-1 rounded-lg bg-warning-muted p-3">
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-warning">
              <TriangleAlert className="size-3.5" aria-hidden /> Son yüklemeden notlar
            </p>
            {warnings.map((warning) => (
              <p key={warning} className="text-[13px] text-fg">
                • {warning}
              </p>
            ))}
          </div>
        ) : null}

        {outOfCycleTopics.length > 0 ? (
          <div className="space-y-1 rounded-lg bg-surface-muted p-3">
            <p className="text-[13px] font-medium text-fg">Döngü dışı başlayan konular</p>
            <p className="text-[13px] text-fg">{outOfCycleTopics.join(' · ')}</p>
            <p className="text-[13px] text-fg-muted">
              İşlenecek bir şey içermiyor gibi göründüler; plan ve tekrar görevi çıkmaz. Yanlışsa konunun
              sayfasında “Çalışma döngüsünde” anahtarını aç.
            </p>
          </div>
        ) : null}

        {isLoadingUploads ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : uploads.length === 0 ? null : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {uploads.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fg">{item.filename}</p>
                  <p
                    className={
                      item.status === 'failed'
                        ? 'text-[13px] text-danger'
                        : item.status === 'succeeded'
                          ? 'text-[13px] text-success'
                          : 'text-[13px] text-fg-muted'
                    }
                  >
                    {STATUS_LABEL[item.status]}
                    {item.errorMessage ? ` — ${item.errorMessage}` : ''}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={X}
                  aria-label={`${item.filename} kaydını kaldır`}
                  loading={removingId === item.id}
                  disabled={removingId !== null}
                  onClick={() => onRemove(item)}
                >
                  Kaldır
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
