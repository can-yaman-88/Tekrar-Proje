import type { LmsApplyResponse } from '@contracts/lms.contract';
import { paths } from '@shared/config';
import { Callout, IconButton } from '@shared/ui';
import { X } from 'lucide-react';
import { Link } from 'react-router';

/** What "Seçilenleri uygula" did, in the planner's own lines — and where to take it back. */
export function ApplyResult({ result, onClose }: { result: LmsApplyResponse; onClose: () => void }) {
  return (
    <Callout
      tone="info"
      title={result.summary}
      actions={<IconButton icon={X} label="Kapat" size="sm" onClick={onClose} />}
    >
      {result.changes.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {result.changes.slice(0, 8).map((change, index) => (
            <li key={`${change.kind}-${index}`}>{change.text}</li>
          ))}
        </ul>
      ) : null}
      {result.filed > 0 ? <p className="mt-1">{result.filed} okul dosyası ilgili göreve bağlandı.</p> : null}
      <p className="mt-1.5">
        "/okul" değerlendirmesi olarak kaydedildi;{' '}
        <Link to={paths.history} className="font-medium underline underline-offset-2">
          Geçmiş → Değerlendirmeler
        </Link>
        'den tek dokunuşla geri alabilirsin.
      </p>
    </Callout>
  );
}
