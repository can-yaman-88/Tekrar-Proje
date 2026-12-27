import { useHiddenModules } from '@entities/profile';
import { GmailRadarPanel, useGmailRadar } from '@features/mas-radar';
import { Page } from '@shared/ui';
import { SchoolRadar } from '@widgets/school-radar';

/**
 * Radar — what comes in from outside, in one place: the school (Moodle's
 * deadlines and exam dates through its calendar link — or, through the app's
 * key, its assignments and announcements too — as suggestions for the plan)
 * and Gmail (mails that wait for a reply, read-only).
 */
export function RadarPage() {
  const hidden = useHiddenModules();
  if (hidden.includes('gmail_radar')) {
    return (
      <Page title="Okul takvimi" description="Okulundan gelenler. Hiçbir şey sen onaylamadan planına girmez." width="narrow">
        <SchoolRadar />
      </Page>
    );
  }
  return (
    <Page title="Okul takvimi" description="Okulundan ve Gmail'inden gelenler tek yerde. Hiçbir şey sen onaylamadan planına girmez." width="wide">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SchoolRadar />
        <div className="min-w-0">
          <GmailRadar />
        </div>
      </div>
    </Page>
  );
}

function GmailRadar() {
  return <GmailRadarPanel radar={useGmailRadar()} />;
}
