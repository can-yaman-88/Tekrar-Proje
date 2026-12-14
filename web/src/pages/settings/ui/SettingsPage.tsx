import { AccountDataCard, useAccountData } from '@features/account-data';
import { AgentSyncCard } from '@features/agent-sync';
import { McpConnectionsCard } from '@features/assistant-mcp';
import { OutsideAiConnectionsCard } from '@features/outside-ai-connections';
import { CapacityCard } from '@features/capacity';
import { SessionForm } from '@features/class-schedule';
import { ErrorDigestCard } from '@features/error-digest';
import { FocusTimerCard } from '@features/focus-timer';
import { GoogleCalendarCard } from '@features/google-calendar';
import { LlmApiKeyCard } from '@features/llm-key';
import { LlmModelCard } from '@features/llm-model';
import { ModuleSwitchesCard } from '@features/module-switches';
import { SyllabusUploadCard } from '@features/syllabus-upload';
import { TermWeekCard } from '@features/term-week';
import { TimezoneCard } from '@features/timezone';
import { AutoPlanCard } from '@features/weekly-plan';
import { useToday } from '@shared/lib/date';
import { Page } from '@shared/ui';
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useSettingsPage } from '../model/useSettingsPage';
import { AccountCard } from './AccountCard';
import { AppearanceCard } from './AppearanceCard';
import { AutoSaveExamsCard } from './AutoSaveExamsCard';
import { BooxPageSizeCard } from './BooxPageSizeCard';
import { ClassScheduleCard } from './ClassScheduleCard';
import { CoursesCard } from './CoursesCard';
import { QuizSettingsCard } from './QuizSettingsCard';
import { SessionCard } from './SessionCard';

export function SettingsPage() {
  const vm = useSettingsPage();
  const account = useAccountData();
  const today = useToday();
  // "Ayarlar → Dış yapay zekâ bağlantıları" from another screen: that card comes into view.
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const timer = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 150);
    return () => clearTimeout(timer);
  }, [hash]);

  return (
    <Page
      title="Ayarlar"
      description="Dersler, izlence, ders programı, günlük kapasite, yapay zekâ modeli, dış yapay zekâ (MCP) ve cihaz bağlantıları."
      width="narrow"
    >
      <div className="space-y-5">
        <AccountCard />
        <TimezoneCard />
        <AppearanceCard />
        <ModuleSwitchesCard />
        <AutoPlanCard />

        <SyllabusUploadCard
          upload={vm.syllabus}
          uploads={vm.uploads.data ?? []}
          isLoadingUploads={vm.uploads.isPending}
          onRemove={vm.onRemoveUpload}
          removingId={vm.removingUploadId}
        />
        <CoursesCard courses={vm.courses.data} isLoading={vm.courses.isPending} today={today} />
        <TermWeekCard term={vm.term} />

        <SessionForm form={vm.editor} courses={vm.courses.data ?? []} />
        <ClassScheduleCard editor={vm.editor} />
        <CapacityCard capacity={vm.capacity} />

        <LlmApiKeyCard apiKey={vm.apiKey} />
        <LlmModelCard settings={vm.llmModel} />
        <AutoSaveExamsCard />
        <QuizSettingsCard />
        <BooxPageSizeCard />
        <GoogleCalendarCard />
        <OutsideAiConnectionsCard />
        <AgentSyncCard />
        <McpConnectionsCard />
        <FocusTimerCard link={vm.focusTimer} />
        <ErrorDigestCard digest={vm.errorDigest} />

        <AccountDataCard account={account} />
        <SessionCard />
      </div>
    </Page>
  );
}

