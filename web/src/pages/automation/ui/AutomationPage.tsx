import { FilePreviewDialog } from '@entities/attachment';
import {
  type AutomationJob,
  type AutomationJobKind,
  isActive,
  type NoteJob,
  type PromptJob,
  rememberedExamEnabled,
  sourceKey,
  useExamDraft,
  useSaveAutomationSettings,
  workerModel,
} from '@entities/automation';
import { AskMenuButton } from '@features/file-library';
import type { AutomationTab } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, ErrorState, Page, Switch } from '@shared/ui';
import { NotebookPen, ScrollText, SquareTerminal, WandSparkles, type LucideIcon } from 'lucide-react';
import { type KeyboardEvent, useCallback, useId, useMemo, useState } from 'react';
import { useAutomationPage } from '../model/useAutomationPage';
import { usePromptEditor } from '../model/usePromptEditor';
import { ExamTab } from './ExamTab';
import { LogsTab } from './LogsTab';
import { NotesTab } from './NotesTab';
import { PromptDiffDialog, PromptTab } from './PromptTab';
import { WorkerPanel } from './WorkerPanel';

interface TabSpec {
  value: AutomationTab;
  label: string;
  icon: LucideIcon;
  /** Jobs waiting or running behind the tab. */
  busy?: number;
  /** Something unsaved behind the tab. */
  dot?: boolean;
}

function TabBar({
  tabs,
  value,
  onChange,
  panelId,
}: {
  tabs: readonly TabSpec[];
  value: AutomationTab;
  onChange: (tab: AutomationTab) => void;
  panelId: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.value === value);
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    if (next) {
      onChange(next.value);
      document.getElementById(`automation-tab-${next.value}`)?.focus();
    }
  };
  return (
    <div
      role="tablist"
      aria-label="Not otomasyonu"
      onKeyDown={onKeyDown}
      className="-mx-1 flex gap-1 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:none]"
    >
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            id={`automation-tab-${tab.value}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.value)}
            className={cn(
              'relative inline-flex h-11 shrink-0 items-center gap-2 rounded-t-lg px-3.5 text-sm font-medium transition-colors',
              selected ? 'text-fg' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
            )}
          >
            <tab.icon className={cn('size-4', selected ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
            {tab.label}
            {tab.busy ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-full bg-primary-muted px-1.5 text-[11px] font-semibold text-primary tabular-nums">
                <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
                {tab.busy}
              </span>
            ) : null}
            {tab.dot ? <span className="size-2 rounded-full bg-warning" aria-label="kaydedilmemiş değişiklik" /> : null}
            {selected ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** "Sınav oluşturucu": the exam maker on or off — off, the page is for cleaning notes only. */
function ExamSwitch({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  const id = useId();
  return (
    <div
      className="flex items-center gap-2.5 py-2"
      title="Kapalıyken yalnızca not temizleme görünür. Prompt, seçenekler ve eski sınavlar silinmez; açınca geri gelir."
    >
      <NotebookPen className={cn('size-4', enabled ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
      <span id={id} className="text-[13px] font-medium text-fg">
        Sınav oluşturucu
      </span>
      <Switch checked={enabled} onChange={onChange} labelledBy={id} />
    </div>
  );
}

/**
 * Not otomasyonu: the student's note-cleaning and exam machine, on the site.
 * Handwritten PDFs go in on "Temize çek" and come back as clean LaTeX notes;
 * "Sınav" writes an exam with its answer key from them; "Sistem promptu"
 * steers the exams; "Loglar" shows what the three scripts are doing, live.
 * The work itself runs on the student's machine (sync.py).
 */
export function AutomationPage() {
  const [diffJob, setDiffJob] = useState<PromptJob | null>(null);
  const showDiff = useCallback((job: PromptJob) => {
    if (!job.result || !job.input) return;
    if (job.result.prompt.trim() === job.input.current.trim()) {
      showToast('AI promptta bir değişiklik önermedi.');
      return;
    }
    setDiffJob(job);
  }, []);
  const vm = useAutomationPage({ onPromptDone: showDiff });
  const editor = usePromptEditor(vm.settings.data, vm.overview.data?.defaults);
  const saveSettings = useSaveAutomationSettings();
  // Until the settings arrive: what this browser saw last, so switched-off tabs do not flash in.
  const [remembered] = useState(rememberedExamEnabled);
  const examEnabled = vm.settings.data?.examEnabled ?? remembered;
  const panelId = useId();
  const addSources = useExamDraft((state) => state.add);

  const placeOf = useCallback(
    (job: AutomationJob): string => {
      const course = job.courseId ? vm.places?.courses.find((item) => item.id === job.courseId)?.name : undefined;
      const topic = job.topicId ? vm.places?.topics.find((item) => item.id === job.topicId)?.title : undefined;
      return [course, topic].filter(Boolean).join(' › ') || 'Genel';
    },
    [vm.places],
  );
  const cleanNotes = useMemo(() => vm.noteJobs.filter((job): job is NoteJob => job.status === 'done' && job.outputTexPath !== null), [vm.noteJobs]);

  const { setTab, clearHandoff } = vm;
  const makeExam = useCallback(
    (job: AutomationJob) => {
      const added = addSources([{ key: sourceKey({ type: 'job', id: job.id, name: job.title }), type: 'job', id: job.id, name: job.title }]);
      setTab('exam');
      showToast(added ? `“${job.title}” sınav kaynaklarına eklendi.` : `“${job.title}” zaten kaynaklarda.`);
    },
    [addSources, setTab],
  );
  const showLogs = useCallback((jobId: string) => setTab('logs', { job: jobId }), [setTab]);
  const switchExams = (enabled: boolean) => {
    if (!enabled && (vm.tab === 'exam' || vm.tab === 'prompt')) setTab('notes');
    saveSettings.mutate(
      { examEnabled: enabled },
      {
        onSuccess: () => showToast(enabled ? 'Sınav oluşturucu açıldı.' : 'Sınav oluşturucu kapatıldı: yalnızca not temizleme görünüyor.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };
  const cleanTaken = useCallback(() => clearHandoff('clean'), [clearHandoff]);
  const sourceTaken = useCallback(() => clearHandoff('source'), [clearHandoff]);

  const tabs: TabSpec[] = [
    { value: 'notes', label: 'Temize çek', icon: WandSparkles, busy: vm.noteJobs.filter(isActive).length },
    ...(examEnabled
      ? ([
          { value: 'exam', label: 'Sınav', icon: NotebookPen, busy: vm.examJobs.filter(isActive).length },
          { value: 'prompt', label: 'Sistem promptu', icon: ScrollText, busy: vm.promptJobs.filter(isActive).length, dot: editor.dirty },
        ] satisfies TabSpec[])
      : []),
    { value: 'logs', label: 'Loglar', icon: SquareTerminal },
  ];
  const kinds: AutomationJobKind[] = examEnabled ? ['note', 'exam', 'prompt'] : ['note'];
  const examTabClosed = !examEnabled && (vm.tab === 'exam' || vm.tab === 'prompt');

  const preview = vm.libraryActions.preview;
  if (vm.error && vm.jobs.length === 0 && !vm.overview.data) {
    return (
      <Page title="Not otomasyonu" width="wide">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  return (
    <Page
      title="Not otomasyonu"
      description={
        examEnabled
          ? 'El yazısı notlarını temize çek, onlardan cevap anahtarlı sınav hazırla. İşi kendi makinende çalışan otomasyon yapar; sonuçlar Dosyalar’a düşer.'
          : 'El yazısı notlarını temize çek. İşi kendi makinende çalışan otomasyon yapar; temiz notlar Dosyalar’a düşer.'
      }
      width="wide"
    >
      <div className="space-y-5">
        <WorkerPanel
          workers={vm.workers}
          kinds={kinds}
          loading={vm.overview.isPending}
          queued={vm.overview.data?.queued ?? 0}
          running={vm.overview.data?.running ?? 0}
        />

        <div className="flex flex-wrap items-end justify-between gap-x-4 border-b border-border">
          <div className="w-full min-w-0 sm:w-auto sm:flex-1">
            <TabBar tabs={tabs} value={vm.tab} onChange={(tab) => vm.setTab(tab)} panelId={panelId} />
          </div>
          <div className="order-first flex w-full justify-end sm:order-none sm:w-auto">
            <ExamSwitch enabled={examEnabled} onChange={switchExams} />
          </div>
        </div>

        <div id={panelId} role="tabpanel" aria-labelledby={`automation-tab-${vm.tab}`} className="animate-fade-in">
          {examTabClosed ? (
            <Callout
              tone="info"
              title="Sınav oluşturucu kapalı"
              actions={
                <Button size="sm" icon={NotebookPen} loading={saveSettings.isPending} onClick={() => switchExams(true)}>
                  Aç
                </Button>
              }
            >
              Şu an yalnızca not temizleme açık. Sınav hazırlamak ya da sistem promptunu düzenlemek için sınav oluşturucuyu aç; promptun, seçeneklerin
              ve eski sınavların yerinde duruyor.
            </Callout>
          ) : vm.tab === 'notes' ? (
            <NotesTab
              jobs={vm.noteJobs}
              loading={vm.jobsLoading}
              places={vm.places}
              libraryFiles={vm.libraryFiles}
              savedOptions={vm.settings.data?.noteOptions}
              defaultModel={workerModel(vm.workers, 'note')}
              waitReason={vm.waitReason('note')}
              placeOf={placeOf}
              handoff={vm.handoff.clean}
              onHandoffTaken={cleanTaken}
              onPreview={vm.openFile}
              onMakeExam={examEnabled ? makeExam : undefined}
              onShowLogs={showLogs}
            />
          ) : vm.tab === 'exam' ? (
            <ExamTab
              jobs={vm.examJobs}
              loading={vm.jobsLoading}
              places={vm.places}
              libraryFiles={vm.libraryFiles}
              fileById={vm.fileById}
              cleanNotes={cleanNotes}
              savedOptions={vm.settings.data?.examOptions}
              defaultModel={workerModel(vm.workers, 'exam')}
              waitReason={vm.waitReason('exam')}
              prompt={{ custom: editor.custom, dirty: editor.dirty, save: editor.save }}
              placeOf={placeOf}
              handoff={vm.handoff.source}
              onHandoffTaken={sourceTaken}
              onOpenPrompt={() => vm.setTab('prompt')}
              onPreview={vm.openFile}
              onShowLogs={showLogs}
            />
          ) : vm.tab === 'prompt' ? (
            <PromptTab editor={editor} jobs={vm.promptJobs} waitReason={vm.waitReason('prompt')} onShowDiff={showDiff} />
          ) : (
            <LogsTab jobs={vm.jobs} jobTitles={vm.jobTitles} initialJob={vm.handoff.job} />
          )}
        </div>
      </div>

      <FilePreviewDialog
        file={preview?.file ?? null}
        url={preview?.url ?? null}
        onClose={vm.libraryActions.closePreview}
        onDownload={() => preview && vm.libraryActions.download(preview.file)}
        actions={preview ? <AskMenuButton files={[preview.file]} actions={vm.libraryActions} side="top" /> : null}
      />
      <PromptDiffDialog
        open={diffJob !== null}
        before={diffJob?.input?.current ?? ''}
        after={diffJob?.result?.prompt ?? ''}
        applying={editor.saving}
        onClose={() => setDiffJob(null)}
        onApply={() => {
          const revised = diffJob?.result?.prompt;
          if (!revised) return;
          void editor.saveText(revised).then((saved) => {
            if (saved) {
              setDiffJob(null);
              showToast('AI önerisi uygulandı ve kaydedildi.', 'success');
            }
          });
        }}
      />
    </Page>
  );
}
