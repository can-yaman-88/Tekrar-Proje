import { Button, Card, CardHeader, Skeleton } from '@shared/ui';
import { CalendarRange } from 'lucide-react';
import type { TermWeekController } from '../model/useTermWeek';

export function TermWeekCard({ term }: { term: TermWeekController }) {
  if (term.isLoading) {
    return (
      <Card>
        <CardHeader icon={CalendarRange} title="Dönem haftası" />
        <div className="space-y-2 px-5 pb-5">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-9 w-48" />
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        icon={CalendarRange}
        title="Dönem haftası"
        description={
          term.currentWeek === null
            ? 'Bu hafta dönemin kaçıncı haftası? Söylersen plan, henüz işlenmemiş haftaların konularını beklemeye alır.'
            : term.currentWeek < 1
              ? 'Dönem henüz başlamadı.'
              : `Bu hafta dönemin ${term.currentWeek}. haftası.`
        }
      />
      <div className="space-y-3 px-5 pb-5">
        <p className="text-[13px] text-fg-muted">{term.sourceLabel}</p>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            disabled={!term.canDecrease || term.isSaving}
            onClick={term.onDecrease}
            aria-label="Bir hafta geri"
          >
            −
          </Button>
          <p className="flex-1 text-center text-[15px] font-semibold text-fg" aria-live="polite">
            {term.draft}. hafta
          </p>
          <Button
            variant="secondary"
            disabled={!term.canIncrease || term.isSaving}
            onClick={term.onIncrease}
            aria-label="Bir hafta ileri"
          >
            +
          </Button>
        </div>
        {term.ownStartCount > 0 ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={term.includeOwnStarts}
              disabled={term.isSaving}
              onChange={(event) => term.onIncludeOwnStarts(event.target.checked)}
              className="size-4 accent-primary"
            />
            Kendi başlangıcı olan {term.ownStartCount} dersi de buna çek
          </label>
        ) : null}
        {term.isDirty ? (
          <Button loading={term.isSaving} onClick={term.onSave}>
            Kaydet
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
