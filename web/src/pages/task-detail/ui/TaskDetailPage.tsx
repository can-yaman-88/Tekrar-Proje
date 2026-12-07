import { ConfidenceDialog, type TopicBriefing, useSaveBriefingAnswers, useTopicBriefing } from '@entities/topic';
import { AttachmentSection, MistakeFiles } from '@features/attachments';
import { NotesSection } from '@features/file-library';
import { MentioningNotes, StudyNoteCard } from '@widgets/study-notes';
import { MistakeEntry, type MistakeEntryModel } from '@features/mistake-book';
import { MixedSetCard, MixedSetDialog } from '@features/mixed-set';
import { TaskAssistantButton, TaskChatList, useTaskChats } from '@features/task-assistant';
import { paths, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Skeleton } from '@shared/ui';
import { ArrowLeft, Check, Compass, Flag, Lightbulb, MessageSquareWarning, Pin, RefreshCcw } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { useTaskDetailPage } from '../model/useTaskDetailPage';
import {
  TaskAllocationSection,
  TaskEditSection,
  TaskNotesSection,
  TaskPinSection,
  TaskPrioritySection,
  TaskSubtaskSection,
  TaskTimerSection,
} from './TaskDetailSections';

const mistakeFiles = (entry: MistakeEntryModel) => <MistakeFiles mistakeId={entry.id} topicId={entry.topicId} />;

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  // Came from the board or the week: go back there; opened directly: go to the board.
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.home))}
      className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Görevler'}
    </button>
  );
}

function LoadingState() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" aria-busy>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-4">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    </div>
  );
}

export function TaskDetailPage() {
  const { taskId = '' } = useParams<{ taskId: string }>();
  const vm = useTaskDetailPage(taskId);
  const chats = useTaskChats(taskId);
  const navigate = useNavigate();

  if (vm.error) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:px-10">
        <BackLink />
        <ErrorState
          title={vm.error.title}
          message={vm.error.message}
          action={vm.error.canRetry ? { label: 'Tekrar dene', onClick: vm.retry } : undefined}
        />
      </div>
    );
  }
  if (vm.isLoading || !vm.task || !vm.header || !vm.completion) return <LoadingState />;

  const { task, header, completion } = vm;
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <header className="mb-6 space-y-2">
        <p className="text-sm text-fg-muted">
          {header.course} ·{' '}
          <Link to={topicPath(task.topic.id)} className="font-medium text-fg hover:text-primary hover:underline">
            {header.topic}
          </Link>
        </p>

        <h1 className="text-2xl font-semibold tracking-tight text-fg">{task.title}</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          {header.isPinned ? (
            <Badge tone="primary">
              <Pin className="size-3" aria-hidden />
              Sabit
            </Badge>
          ) : null}
          {header.isUrgent ? (
            <Badge tone="danger">
              <Flag className="size-3" aria-hidden />
              Acil
            </Badge>
          ) : null}
          <Badge tone="primary">{header.typeLabel}</Badge>
          <Badge tone={header.status.tone}>{header.status.label}</Badge>
          <Badge tone={header.isOverdue ? 'warning' : 'neutral'}>{header.dueLabel}</Badge>
          {header.completedLabel ? <Badge>{header.completedLabel}</Badge> : null}
          {header.accuracyLabel ? <Badge tone="success">{header.accuracyLabel}</Badge> : null}
        </div>
        {vm.review ? (
          <p className={cn('flex items-center gap-1.5 text-[13px]', vm.review.isDue ? 'text-warning' : 'text-fg-muted')}>
            <RefreshCcw className="size-3.5" aria-hidden />
            {vm.review.label}
          </p>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-5">
          {task.planReason ? (
            <Card>
              <CardHeader icon={Lightbulb} title="Neden bu görev?" description={task.planReason} className="pb-5" />
            </Card>
          ) : null}
          {task.instructions ? (
            <Card>
              <div className="px-5 py-4">
                <p className="mb-1 text-xs font-medium text-fg-muted">Yönerge</p>
                <p className="text-sm whitespace-pre-line text-fg">{task.instructions}</p>
              </div>
            </Card>
          ) : null}
          {vm.mistakes.entries.length > 0 ? (
            <Card className="border-warning/30">
              <CardHeader
                icon={MessageSquareWarning}
                title="Geçen sefer takıldığın yerler"
                description="Hata defterindeki açık maddeler. Birine tıkla: tamamını görür, düzenler, sorunun fotoğrafını ya da çözümünü eklersin. Artık biliyorsan “Çözdüm” de."
              />
              <div className="border-t border-border px-5">
                {vm.mistakes.entries.map((entry) => (
                  <MistakeEntry key={entry.id} entry={entry} actions={vm.mistakes.actions} files={mistakeFiles} />
                ))}
              </div>
            </Card>
          ) : null}
          {task.type === 'feynman' || task.type === 'derivation' || task.type === 'learning' ? (
            <FeynmanPreQuestionsCard topicId={task.topic.id} />
          ) : null}
          <StudyNoteCard task={task} />
          {vm.isMixedSet ? <MixedSetCard task={task} controller={vm.mixedSet} /> : null}
          <TaskSubtaskSection task={task} toggleStatus={vm.toggleStatus} />
          {vm.showsAllocation ? <TaskAllocationSection task={task} /> : null}
          <TaskEditSection task={task} onDeleted={() => void navigate(paths.home, { replace: true })} />
          <TaskNotesSection taskId={task.id} />
        </div>

        <aside className="space-y-5" aria-label="Görev eylemleri">
          <div className="space-y-2.5">
            <Button
              fullWidth
              size="lg"
              variant={completion.isDone ? 'secondary' : 'primary'}
              icon={Check}
              loading={completion.isBusy}
              onClick={completion.onClick}
            >
              {completion.label}
            </Button>
            <TaskAssistantButton taskId={task.id} />
            <TaskPinSection task={task} />
            <TaskPrioritySection task={task} />
          </div>
          <TaskTimerSection task={task} />
          <AttachmentSection
            topicId={task.topic.id}
            taskId={task.id}
            extra={{ count: chats.threads.length, content: <TaskChatList chats={chats} /> }}
          />
          <NotesSection topicId={task.topic.id} taskId={task.id} taskTitle={task.title} courseId={task.course.id} />
          <MentioningNotes kind="task" id={task.id} />
        </aside>
      </div>

      <ConfidenceDialog {...vm.toggleStatus.rating} />
      <MixedSetDialog controller={vm.mixedSet} />
    </div>
  );
}

function FeynmanPreQuestionsCard({ topicId }: { topicId: string }) {
  const briefing = useTopicBriefing(topicId);
  if (!briefing.data || briefing.data.preQuestions.length === 0) return null;
  return <FeynmanPreQuestionsForm key={briefing.data.updatedAt} briefing={briefing.data} />;
}

function FeynmanPreQuestionsForm({ briefing }: { briefing: TopicBriefing }) {
  const save = useSaveBriefingAnswers();
  const [answers, setAnswers] = useState<string[]>(() =>
    [0, 1, 2].map((idx) => briefing.answers[idx] ?? ''),
  );
  const dirty = [0, 1, 2].some((idx) => (answers[idx] ?? '').trim() !== (briefing.answers[idx] ?? '').trim());

  const handleSave = () => {
    save.mutate(
      { topicId: briefing.topicId, answers },
      {
        onSuccess: () => showToast('Ön soru cevapların kaydedildi.', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <Card>
      <CardHeader
        icon={Compass}
        title="Brifing · 3 ön soru"
        description="İsteğe bağlı: anlatımından önce kendi cevabını kısaca yazabilirsin; Feynman kontrolünde birlikte değerlendirilir."
      />
      <CardBody className="space-y-3 border-t border-border pt-4">
        {briefing.preQuestions.map((question, idx) => (
          <div key={idx} className="space-y-1.5">
            <label htmlFor={`pre-q-${idx}`} className="block text-sm font-medium text-fg">
              {idx + 1}. {question}
            </label>
            <textarea
              id={`pre-q-${idx}`}
              rows={2}
              value={answers[idx] ?? ''}
              onChange={(event) => {
                const next = [...answers];
                next[idx] = event.target.value;
                setAnswers(next);
              }}
              placeholder="İsteğe bağlı kısa cevabın…"
              className="block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-primary"
            />
          </div>
        ))}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button size="sm" variant="secondary" loading={save.isPending} disabled={!dirty} onClick={handleSave}>
            Cevapları kaydet
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
