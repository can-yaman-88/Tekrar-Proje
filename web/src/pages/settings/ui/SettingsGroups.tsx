import { useCourses } from '@entities/course';
import { useHiddenModules } from '@entities/profile';
import { type SyllabusUpload, useRecentUploads, useRemoveUpload } from '@entities/syllabus-upload';
import { AccountDataCard, useAccountData } from '@features/account-data';
import { AgentSyncCard } from '@features/agent-sync';
import { McpConnectionsCard } from '@features/assistant-mcp';
import { CapacityCard, useLearnedCapacity } from '@features/capacity';
import { SessionForm, useScheduleEditor } from '@features/class-schedule';
import { ErrorDigestCard, useErrorDigestScreen } from '@features/error-digest';
import { FocusTimerCard, useFocusTimerLink } from '@features/focus-timer';
import { GoogleCalendarCard } from '@features/google-calendar';
import { LlmApiKeyCard, useLlmApiKey } from '@features/llm-key';
import { LlmModelCard, useLlmModelSettings } from '@features/llm-model';
import { ModuleSwitchesCard } from '@features/module-switches';
import { OutsideAiConnectionsCard } from '@features/outside-ai-connections';
import { StudyStyleCard, useStudyStyleChoice } from '@features/study-style';
import { SyllabusFindingsCallout } from '@features/syllabus-review';
import { SyllabusUploadCard, useSyllabusUpload } from '@features/syllabus-upload';
import { TermWeekCard, useTermWeek } from '@features/term-week';
import { TimezoneCard } from '@features/timezone';
import { AutoPlanCard } from '@features/weekly-plan';
import { SETTINGS_SECTIONS } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import type { ComponentType } from 'react';
import type { SettingsGroupId } from '../model/groups';
import { AccountCard } from './AccountCard';
import { AppearanceCard } from './AppearanceCard';
import { AutoSaveExamsCard } from './AutoSaveExamsCard';
import { BooxPageSizeCard } from './BooxPageSizeCard';
import { ClassScheduleCard } from './ClassScheduleCard';
import { CoursesCard } from './CoursesCard';
import { QuizSettingsCard } from './QuizSettingsCard';
import { SessionCard } from './SessionCard';

function AccountGroup() {
  return (
    <>
      <AccountCard />
      <SessionCard />
      <AccountDataCard account={useAccountData()} />
    </>
  );
}

function TermGroup() {
  const today = useToday();
  const courses = useCourses(today);
  const editor = useScheduleEditor(courses.data?.[0]?.id ?? null);
  const syllabus = useSyllabusUpload();
  const uploads = useRecentUploads();
  const removeUpload = useRemoveUpload();
  const onRemove = (upload: SyllabusUpload) =>
    removeUpload.mutate(upload, { onError: (error) => showToast(describeError(error).message, 'danger') });

  return (
    <>
      <CoursesCard courses={courses.data} isLoading={courses.isPending} today={today} />
      <div id={SETTINGS_SECTIONS.syllabus} className="scroll-mt-4 space-y-3">
        <SyllabusUploadCard
          upload={syllabus}
          uploads={uploads.data ?? []}
          isLoadingUploads={uploads.isPending}
          onRemove={onRemove}
          removingId={removeUpload.isPending ? (removeUpload.variables?.id ?? null) : null}
        />
        {/* Just read: its hand-ins and exams open right here. */}
        <SyllabusFindingsCallout openFor={syllabus.findingsUploadId} />
      </div>
      <div id={SETTINGS_SECTIONS.termWeek} className="scroll-mt-4">
        <TermWeekCard term={useTermWeek()} />
      </div>
      <SessionForm form={editor} courses={courses.data ?? []} />
      <div id={SETTINGS_SECTIONS.classSchedule} className="scroll-mt-4">
        <ClassScheduleCard editor={editor} />
      </div>
    </>
  );
}

function PlanningGroup() {
  return (
    <>
      <div id={SETTINGS_SECTIONS.studyStyle} className="scroll-mt-4">
        <StudyStyleCard choice={useStudyStyleChoice()} />
      </div>
      <div id={SETTINGS_SECTIONS.capacity} className="scroll-mt-4">
        <CapacityCard capacity={useLearnedCapacity()} />
      </div>
      <AutoPlanCard />
      <TimezoneCard />
    </>
  );
}

function LookGroup() {
  return (
    <>
      <AppearanceCard />
      <ModuleSwitchesCard />
      <GoogleCalendarCard />
    </>
  );
}

function AdvancedGroup() {
  const hidden = useHiddenModules();
  const focusTimer = useFocusTimerLink();
  return (
    <>
      <div id={SETTINGS_SECTIONS.aiKey} className="scroll-mt-4">
        <LlmApiKeyCard apiKey={useLlmApiKey()} />
      </div>
      <LlmModelCard settings={useLlmModelSettings()} />
      <AutoSaveExamsCard />
      <QuizSettingsCard />
      <BooxPageSizeCard />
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
      {hidden.includes('focus_timer') ? null : <FocusTimerCard link={focusTimer} />}
      <ErrorDigestCard digest={useErrorDigestScreen()} />
    </>
  );
}

/** Each group reads only what its own cards show. */
export const GROUP_CARDS: Record<SettingsGroupId, ComponentType> = {
  hesap: AccountGroup,
  dersler: TermGroup,
  planlama: PlanningGroup,
  gorunum: LookGroup,
  gelismis: AdvancedGroup,
};
