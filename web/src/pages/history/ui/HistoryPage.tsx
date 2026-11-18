import { cn } from '@shared/lib/cn';
import { Page } from '@shared/ui';
import { useSearchParams } from 'react-router';
import { CheckinHistoryTab } from './CheckinHistoryTab';
import { FinishedTab } from './FinishedTab';
import { PlansTab } from './PlansTab';

const TABS = [
  { key: 'checkins', label: 'Değerlendirmeler' },
  { key: 'done', label: 'Biten işler' },
  { key: 'plans', label: 'Planlar' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: TabKey = TABS.find((item) => item.key === requested)?.key ?? 'checkins';

  return (
    <Page title="Geçmiş" description="Yazdığın değerlendirmeler, bitirdiğin işler ve uygulanan planlar." width="narrow">
      <div role="tablist" aria-label="Geçmiş" className="mb-5 flex gap-1 border-b border-border">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`history-tab-${item.key}`}
            aria-selected={tab === item.key}
            aria-controls={`history-panel-${item.key}`}
            onClick={() => setParams(item.key === 'checkins' ? {} : { tab: item.key }, { replace: true })}
            className={cn(
              '-mb-px border-b-2 px-3 pb-2.5 text-sm font-medium transition-colors',
              tab === item.key ? 'border-primary text-primary' : 'border-transparent text-fg-muted hover:text-fg',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`history-panel-${tab}`} aria-labelledby={`history-tab-${tab}`}>
        {tab === 'checkins' ? <CheckinHistoryTab /> : tab === 'done' ? <FinishedTab /> : <PlansTab />}
      </div>
    </Page>
  );
}
