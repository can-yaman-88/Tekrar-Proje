import { useHiddenModules } from '@entities/profile';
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
import { SyllabusFindingsCallout } from '@features/syllabus-review';
import { SyllabusUploadCard } from '@features/syllabus-upload';
import { TermWeekCard } from '@features/term-week';
import { TimezoneCard } from '@features/timezone';
import { AutoPlanCard } from '@features/weekly-plan';
import { SETTINGS_SECTIONS } from '@shared/config';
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
  const hidden = useHiddenModules();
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

        <div id={SETTINGS_SECTIONS.syllabus} className="scroll-mt-4 space-y-3">
          <SyllabusUploadCard
            upload={vm.syllabus}
            uploads={vm.uploads.data ?? []}
            isLoadingUploads={vm.uploads.isPending}
            onRemove={vm.onRemoveUpload}
            removingId={vm.removingUploadId}
          />
          {/* Just read: its hand-ins and exams open right here. */}
          <SyllabusFindingsCallout openFor={vm.syllabus.findingsUploadId} />
        </div>
        <CoursesCard courses={vm.courses.data} isLoading={vm.courses.isPending} today={today} />
        <div id={SETTINGS_SECTIONS.termWeek} className="scroll-mt-4">
          <TermWeekCard term={vm.term} />
        </div>

        <SessionForm form={vm.editor} courses={vm.courses.data ?? []} />
        <div id={SETTINGS_SECTIONS.classSchedule} className="scroll-mt-4">
          <ClassScheduleCard editor={vm.editor} />
        </div>
        <div id={SETTINGS_SECTIONS.capacity} className="scroll-mt-4">
          <CapacityCard capacity={vm.capacity} />
        </div>

        <div id={SETTINGS_SECTIONS.aiKey} className="scroll-mt-4">
          <LlmApiKeyCard apiKey={vm.apiKey} />
        </div>
        <LlmModelCard settings={vm.llmModel} />
        <AutoSaveExamsCard />
        <QuizSettingsCard />
        <BooxPageSizeCard />
        <GoogleCalendarCard />
        {/* Dış Asistan and Focus Timer: their cards show once the part is on (Kullandığın bölümler › Gelişmiş). */}
        {hidden.includes('outside_assistant') ? null : (
          <>
            <div id={SETTINGS_SECTIONS.outsideAi} className="scroll-mt-4">
              <OutsideAiConnectionsCard />
            </div>
            <AgentSyncCard />
            <McpConnectionsCard />
          </>
        )}
        {hidden.includes('focus_timer') ? null : <FocusTimerCard link={vm.focusTimer} />}
        <ErrorDigestCard digest={vm.errorDigest} />

        <AccountDataCard account={account} />
        <SessionCard />
      </div>
    </Page>
  );
}

