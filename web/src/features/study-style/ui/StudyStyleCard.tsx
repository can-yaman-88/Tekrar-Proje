import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Card, CardBody, CardHeader, ErrorState, Skeleton } from '@shared/ui';
import { Route } from 'lucide-react';
import type { StudyStyleController } from '../model/useStudyStyleChoice';
import { StudyStylePicker } from './StudyStylePicker';

/** Ayarlar › Planlama: how a topic is studied. The change waits for its own button, with what it does written above it. */
export function StudyStyleCard({ choice }: { choice: StudyStyleController }) {
  const onSave = () => {
    choice.save().catch((error: unknown) => showToast(`${describeError(error).message} Düzenin değişmedi.`, 'danger'));
  };

  return (
    <Card aria-busy={choice.isLoading}>
      <CardHeader
        icon={Route}
        title="Çalışma düzeni"
        description={
          choice.isMissing
            ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
            : 'Bir konuyu hangi adımlarla çalıştığın. Haftalık plan görevleri buna göre çıkarır, konunun ne zaman bittiği ve ilk tekrarın günü de buna bağlıdır.'
        }
      />
      {choice.isMissing ? null : (
        <CardBody className="space-y-4 border-t border-border pt-4">
          {choice.isLoading ? (
            <Skeleton className="h-56 w-full rounded-xl" />
          ) : choice.error ? (
            <ErrorState title="Çalışma düzenin okunamadı" message={choice.error.message} action={{ label: 'Tekrar dene', onClick: choice.retry }} />
          ) : (
            <StudyStylePicker value={choice.value} onPick={choice.onPick} disabled={choice.isSaving} />
          )}
          {choice.isChanged ? (
            <div className="space-y-3 rounded-lg bg-surface-muted p-3">
              <ul className="list-disc space-y-1 pl-4 text-sm text-fg">
                <li>Bitirdiğin konular bitmiş kalır, tekrar günleri değişmez.</li>
                <li>Yarım konularda yaptığın adımlar sayılır.</li>
                <li>Plandaki görevlerin yerinde kalır; yeni düzen bir sonraki planla başlar.</li>
              </ul>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={choice.onCancel} disabled={choice.isSaving}>
                  Vazgeç
                </Button>
                <Button onClick={onSave} loading={choice.isSaving}>
                  Bu düzene geç
                </Button>
              </div>
            </div>
          ) : null}
        </CardBody>
      )}
    </Card>
  );
}
