import { OutsideAiButton } from '@entities/outside-ai';
import { useModuleOpen } from '@entities/profile';
import { assistantAskPath } from '@shared/config';
import { Badge, buttonStyles, Card, CardHeader } from '@shared/ui';
import { CircleAlert, Search } from 'lucide-react';
import { Link } from 'react-router';
import { type CheckinStruggle, diagnosisPrompt, sortStruggles } from '../domain/struggles';

/**
 * "Zorlandığın yerler": every difficulty the report named. A concrete mistake
 * went into the mistake book; a vague one ("integralde zorlandım") did not —
 * reading it again fixes nothing. It moved the topic's review forward, and
 * here it offers to find where exactly it goes wrong.
 */
export function CheckInStruggles({ struggles }: { struggles: readonly CheckinStruggle[] }) {
  const bookOpen = useModuleOpen('notebook');
  if (struggles.length === 0) return null;
  const vague = struggles.filter((struggle) => !struggle.inMistakeBook && !struggle.resolved).length;
  return (
    <Card>
      <CardHeader
        icon={CircleAlert}
        title="Zorlandığın yerler"
        description={
          !bookOpen
            ? 'Raporundan okuduklarım. Nerede takıldığını kısa bir sınavla bulabiliriz.'
            : vague > 0
              ? 'Somut hatalar hata defterine yazıldı. Genel zorlanmalar deftere girmez; tekrarlarını öne aldım. Nerede takıldığını kısa bir sınavla bulalım, yanlışların deftere somut olarak geçsin.'
              : 'Hepsi somut: hata defterine yazıldı.'
        }
      />
      <ul className="divide-y divide-border border-t border-border">
        {sortStruggles(struggles).map((struggle) => (
          <li key={`${struggle.topicId}:${struggle.label}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg">
                {struggle.label}
                {struggle.topicTitle && struggle.topicTitle !== struggle.label ? (
                  <span className="font-normal text-fg-muted"> · {struggle.topicTitle}</span>
                ) : null}
              </p>
              {struggle.detail ? <p className="text-xs text-fg-muted">“{struggle.detail}”</p> : null}
            </div>
            {struggle.inMistakeBook ? (
              <Badge tone="primary">Hata defterinde</Badge>
            ) : struggle.resolved ? (
              <Badge tone="success">Halletmişsin</Badge>
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                <Link
                  to={assistantAskPath(diagnosisPrompt(struggle), { kind: 'topic', id: struggle.topicId }, { needs: 'files' })}
                  className={buttonStyles({ size: 'sm', variant: 'secondary' })}
                >
                  <Search className="size-3.5" aria-hidden />
                  Nerede takıldığımı bul
                </Link>
                <OutsideAiButton text={diagnosisPrompt(struggle)} refs={{ kind: 'topic', id: struggle.topicId }} needs="files" size="sm" variant="ghost" />
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
