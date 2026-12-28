import type { CheckinPreview } from '@contracts/daily-checkin.contract';
import type { ErrorDescription } from '@shared/lib/errors';
import { Button, Callout, Card } from '@shared/ui';
import { useMemo } from 'react';
import { splitChanges } from '../domain/result';
import { ChangeList, CheckInNotes } from './CheckInCards';

export interface CheckInApprovalProps {
  preview: CheckinPreview;
  onApprove: () => void;
  onDiscard: () => void;
  isApproving: boolean;
  isDiscarding: boolean;
  error: ErrorDescription | null;
}

/**
 * A report with files, read and not applied: a file may say things the
 * student never meant, so they see every change first. The same cards as the
 * result, which follows once they approve.
 */
export function CheckInApproval({ preview, onApprove, onDiscard, isApproving, isDiscarding, error }: CheckInApprovalProps) {
  const lines = useMemo(() => splitChanges(preview.changes), [preview.changes]);
  const busy = isApproving || isDiscarding;

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-3">
        {preview.renewed ? (
          <Callout tone="warning" title="Liste yenilendi">
            <p>Planın bu arada değişti, onayladığın liste uygulanmadı. Güncel hali aşağıda.</p>
          </Callout>
        ) : null}
        <Card>
          <div className="space-y-1 px-4 py-4">
            <p className="text-xs font-medium text-fg-muted">Günün özeti</p>
            <p className="text-lg leading-snug font-medium text-fg">{preview.summary}</p>
          </div>
        </Card>
        <ChangeList
          title="Onaylarsan şunlar olacak"
          description="Dosyada yazan bir istek de buraya girebilir. Tanımadığın bir satır varsa onaylama."
          changes={lines.done}
        />
        <CheckInNotes
          warnings={lines.warnings}
          answers={preview.answers}
          files={lines.files}
          attachmentNotes={preview.attachmentNotes}
          unmatchedMentions={preview.unmatchedMentions}
          filesDescription="Onaylarsan dosyaların ait oldukları yere kopyalanır."
        />
      </div>

      <aside className="space-y-3">
        {error ? (
          <Callout tone="danger" role="alert" title={error.title}>
            <p>{error.message}</p>
          </Callout>
        ) : null}
        <div className="flex flex-col gap-2">
          <Button onClick={onApprove} loading={isApproving} disabled={busy}>
            {isApproving ? 'Uygulanıyor…' : 'Onayla'}
          </Button>
          <Button variant="secondary" onClick={onDiscard} loading={isDiscarding} disabled={busy}>
            Vazgeç, yazıya dön
          </Button>
        </div>
      </aside>
    </div>
  );
}
