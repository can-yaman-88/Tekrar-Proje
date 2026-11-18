import type { IsoDate } from '@contracts/enums.contract';
import { DEBRIEF_CAUSE_LABEL } from '@contracts/session-coach.contract';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Card, CardHeader, IconButton } from '@shared/ui';
import { Flag, X } from 'lucide-react';
import { BOOK_OUTCOME_LABEL, type SessionDebrief } from '../domain/session-debrief';
import { useDayDebriefs, useRemoveDebrief } from '../model/session-coach.queries';

function minutesLine(note: SessionDebrief): string {
  return note.estimate ? `Tahmin ${note.estimate} dk → ${note.actual} dk` : `${note.actual} dk`;
}

/**
 * "Gündüz takıldıkların": what the student wrote when the clock stopped on
 * this study day (Yarış Mühendisi). The check-in reads them as well; this is
 * so the student sees them before writing the evening report.
 */
export function DayDebriefsCard({ on }: { on: IsoDate }) {
  const notes = useDayDebriefs(on);
  const remove = useRemoveDebrief();
  const list = notes.data ?? [];
  if (list.length === 0) return null;

  return (
    <Card>
      <CardHeader
        icon={Flag}
        title="Gündüz takıldıkların"
        description="Sayaç durunca düştüğün notlar. Değerlendirmen bunlarla birlikte okunur; somut olanlar hata defterine de yazıldı."
      />
      <ul className="divide-y divide-border border-t border-border" aria-label="Sayaç notları">
        {list.map((note) => (
          <li key={note.id} className="group flex items-start gap-3 px-5 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[13px] text-fg-muted">
                <span className="font-medium text-fg">{note.taskTitle ?? note.topicTitle}</span> · {note.courseLabel} ›{' '}
                {note.topicTitle} · <span className="tabular-nums">{minutesLine(note)}</span>
              </p>
              {note.body ? <p className="text-sm text-fg">“{note.body}”</p> : null}
              <div className="flex flex-wrap items-center gap-1.5">
                {note.cause ? <Badge tone="neutral">{DEBRIEF_CAUSE_LABEL[note.cause]}</Badge> : null}
                {note.label ? <Badge tone="neutral">{note.label}</Badge> : null}
                <Badge tone={note.book === 'added' || note.book === 'duplicate' ? 'primary' : 'neutral'}>
                  {note.isPending ? 'Bağlantı bekleniyor' : BOOK_OUTCOME_LABEL[note.book]}
                </Badge>
              </div>
            </div>
            <IconButton
              icon={X}
              size="sm"
              label="Bu notu sil"
              disabled={remove.isPending || note.isPending}
              className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() =>
                remove.mutate(note, {
                  onSuccess: () => showToast('Not silindi. Hata defterindeki madde duruyor.', 'success'),
                  onError: (error) => showToast(describeError(error).message, 'danger'),
                })
              }
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
