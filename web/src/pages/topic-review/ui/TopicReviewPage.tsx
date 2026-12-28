import type { StudyStyle } from '@domain/study-style';
import { useStudyStyle } from '@entities/profile';
import { ConfidenceDialog, type ReviewTone, useTopicBriefing } from '@entities/topic';
import { AttachmentSection, MistakeFiles } from '@features/attachments';
import { NotesSection } from '@features/file-library';
import { OutsideAiButton } from '@entities/outside-ai';
import { MentioningNotes } from '@widgets/study-notes';
import { MistakeComposer, MistakeEntry, type MistakeEntryModel } from '@features/mistake-book';
import { assistantAskPath, coursePath, filesPath, paths, taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  CardRow,
  ErrorState,
  ProgressBar,
  Skeleton,
  type BadgeTone,
} from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Compass,
  FolderOpen,
  History,
  ListChecks,
  MessageSquareWarning,
  RefreshCcw,
  Repeat,
  Sparkles,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useTopicReviewPage, type TopicReviewController, type TopicTaskRow } from '../model/useTopicReviewPage';
import { TopicCardsCard } from './TopicCardsCard';

const MASTERY_BADGE: Record<string, BadgeTone> = {
  new: 'neutral',
  weak: 'danger',
  learning: 'warning',
  solid: 'success',
};

const MEMORY_BADGE: Record<string, BadgeTone> = {
  new: 'neutral',
  fresh: 'success',
  fading: 'warning',
  due: 'warning',
  overdue: 'danger',
};

const MEMORY_BAR = {
  new: 'primary',
  fresh: 'success',
  fading: 'warning',
  due: 'warning',
  overdue: 'warning',
} as const;

const VERDICT_TONE: Record<ReviewTone, string> = {
  danger: 'text-danger',
  warning: 'text-warning',
  success: 'text-success',
  primary: 'text-primary',
};

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.notebook))}
      className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Defter'}
    </button>
  );
}

function LoadingState() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" aria-busy>
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-4">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    </div>
  );
}

export function TopicReviewPage() {
  const { topicId = '' } = useParams<{ topicId: string }>();
  const vm = useTopicReviewPage(topicId);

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

  if (vm.isLoading || !vm.header || !vm.status) return <LoadingState />;

  const { status } = vm;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <header className="mb-6 space-y-2">
        <p className="text-sm text-fg-muted">
          <Link to={coursePath(vm.header.courseId)} className="hover:text-primary hover:underline">
            {vm.header.courseName}
          </Link>
          {vm.header.weekLabel ? ` · ${vm.header.weekLabel}` : ''}
        </p>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{vm.header.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={filesPath(`topic:${topicId}`)} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
              <FolderOpen className="size-4" aria-hidden />
              Konunun dosyaları
            </Link>
            <Link
              to={assistantAskPath(`${vm.header.title} konusunda nereden başlamalıyım? Takıldığım yerlere göre anlat.`, { kind: 'topic', id: topicId })}
              className={buttonStyles({ variant: 'secondary', size: 'sm' })}
            >
              <Sparkles className="size-4" aria-hidden />
              Asistana sor
            </Link>
            <OutsideAiButton
              text={`${vm.header.title} konusunda nereden başlamalıyım? Takıldığım yerlere göre anlat.`}
              refs={{ kind: 'topic', id: topicId }}
              size="sm"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={MASTERY_BADGE[status.mastery] ?? 'neutral'}>{status.masteryLabel}</Badge>
          {vm.review.open ? <Badge tone={MEMORY_BADGE[status.memory] ?? 'neutral'}>{status.memoryLabel}</Badge> : null}
          {vm.advanced.hasAdvancedMaterial ? (
            <Badge tone="primary">
              <Sparkles className="size-3" aria-hidden />
              Zor soru açık
            </Badge>
          ) : null}
          {!vm.cycle.inStudyCycle ? <Badge tone="neutral">Döngü dışı</Badge> : null}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-3">
          <TopicBriefingCard topicId={topicId} />
          {vm.cycle.inStudyCycle ? <ReviewStatusCard vm={vm} /> : null}
          {vm.review.open ? <ReviewHistoryCard vm={vm} /> : null}
          {vm.mistakes.open ? <MistakesCard topicId={topicId} vm={vm} /> : null}
          <TasksCard vm={vm} />
        </div>

        <aside className="space-y-3" aria-label="Konu ayarları ve ekler">
          {vm.cycle.inStudyCycle && vm.review.open && vm.review.loopFinished ? (
            <Card className="p-4">
              <Button
                fullWidth
                size="lg"
                icon={CheckCircle2}
                loading={vm.review.isSaving}
                onClick={vm.review.onStart}
              >
                Bugün tekrar ettim
              </Button>
              <p className="mt-2 text-xs text-fg-muted">
                {vm.review.openTaskTitle
                  ? `Bugünkü "${vm.review.openTaskTitle}" görevin de bununla birlikte kapanır.`
                  : 'Görev olmadan çalıştıysan buradan kaydet; 1–5 arası ne kadar hatırladığını sorar.'}
              </p>
            </Card>
          ) : null}

          {vm.cardsOpen ? <TopicCardsCard topicId={topicId} /> : null}
          <TopicSwitchesCard vm={vm} />
          <AttachmentSection topicId={topicId} title="Konunun ekleri" />
          <NotesSection topicId={topicId} courseId={vm.header.courseId} title="Konunun notları" />
          <MentioningNotes kind="topic" id={topicId} />
        </aside>
      </div>

      <ConfidenceDialog {...vm.review.dialog} />
    </div>
  );
}

/** When reviews start and what they are, in each study style. */
const REVIEW_WORDS: Record<StudyStyle, { task: string; start: string }> = {
  standard: {
    task: '5 soruluk tekrar görevi',
    start:
      'Tekrarlar konu bitince başlar. Konuyu çalışıp 10 soruyu çözünce ilk tekrar 3 gün sonraya kurulur; soruların %60’ından azını doğru yaptıysan ertesi güne.',
  },
  feynman: {
    task: '5 soruluk tekrar görevi',
    start:
      'Tekrarlar döngü bitince başlar. Feynman sayfası ve 10 soruluk sınav bitince ilk tekrar 6 gün sonraya kurulur; sınavda soruların %60’ından azını doğru yaptıysan ertesi güne.',
  },
  simple: {
    task: 'aklında kalanı yazacağın kısa bir tekrar görevi',
    start: 'Tekrarlar konu bitince başlar. Çalışma oturumunu bitirince ilk tekrar 2 gün sonraya kurulur.',
  },
};

const briefingWords = (style: StudyStyle) =>
  style === 'feynman'
    ? { before: 'Konsept çalışmasından önce', badge: 'Konsept öncesi' }
    : { before: 'Konuyu çalışmadan önce', badge: 'Çalışma öncesi' };

function TopicBriefingCard({ topicId }: { topicId: string }) {
  const words = briefingWords(useStudyStyle());
  const briefing = useTopicBriefing(topicId);
  if (!briefing.data) return null;
  const { markdown, preQuestions } = briefing.data;
  return (
    <Card>
      <CardHeader
        icon={Compass}
        title="Brifing"
        description={`${words.before} kapsam, temel sorular ve dikkat edilecek noktalar.`}
        actions={<Badge tone="primary">{words.badge}</Badge>}
      />
      <CardBody className="space-y-4 border-t border-border pt-4">
        <Markdown>{markdown}</Markdown>
        {preQuestions.length > 0 ? (
          <div className="rounded-xl border border-primary/20 bg-primary-muted/25 p-4">
            <p className="mb-2 text-xs font-semibold tracking-wide text-primary uppercase">3 ön soru</p>
            <ol className="list-decimal space-y-2 pl-4 text-sm text-fg">
              {preQuestions.map((question, idx) => (
                <li key={idx}>{question}</li>
              ))}
            </ol>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

function ReviewStatusCard({ vm }: { vm: TopicReviewController }) {
  const reviewWords = REVIEW_WORDS[vm.review.studyStyle];
  const { status } = vm;
  if (!status) return null;
  return (
    <Card>
      <CardHeader icon={RefreshCcw} title={vm.review.open ? 'Tekrar durumu' : 'Çalışma durumu'} />
      <dl className="border-t border-border">
        {vm.review.open ? (
          <>
            <CardRow label="Sıradaki tekrar">
              <span className={cn(status.isDue && 'font-medium text-warning')}>{status.nextLabel}</span>
            </CardRow>
            <CardRow label="Aralık ilerlemesi">
              <div className="flex items-center gap-3">
                <ProgressBar
                  value={status.elapsed}
                  tone={MEMORY_BAR[status.memory]}
                  label={`Tekrar aralığının yüzde ${status.elapsedPercent}'i geçti`}
                  className="h-2 flex-1"
                />
                <span className="shrink-0 text-xs font-medium text-fg-muted tabular-nums">%{status.elapsedPercent}</span>
              </div>
            </CardRow>
          </>
        ) : null}
        <CardRow label="Son çalışma">{status.lastLabel}</CardRow>
        <CardRow label="Son güven puanı">{status.confidenceLabel}</CardRow>
        <CardRow label="Son isabet">{status.accuracyLabel}</CardRow>
        <CardRow label="Çalışma süresi">{vm.studyLabel}</CardRow>
      </dl>

      {vm.review.open ? (
        <dl className="grid grid-cols-3 gap-3 border-t border-border bg-surface-muted/30 px-4 py-4">
          {status.stats.map((stat) => (
            <div key={stat.label} className="text-center">
              <dt className="text-xs text-fg-muted">{stat.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold text-fg tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <p className="border-t border-border px-4 py-3 text-xs text-fg-muted">
        {!vm.review.open
          ? 'Aralıklı tekrar kapalı, bu konu için tekrar görevi çıkmaz. Ayarlar’daki “Kullandığın bölümler”den açınca takvim kaldığı yerden sürer.'
          : vm.review.loopFinished
            ? `Tekrar günü geldiğinde ${reviewWords.task} Bugün’e kendiliğinden düşer. Vaktinden önce çalışırsan aralık uzamaz, saat yeniden başlar; takılırsan konu ertesi güne döner.`
            : reviewWords.start}
      </p>
    </Card>
  );
}

function TopicSwitchesCard({ vm }: { vm: TopicReviewController }) {
  const handleToggleCycle = async () => {
    const next = !vm.cycle.inStudyCycle;
    if (next) {
      vm.cycle.onChange(true);
      return;
    }
    const confirmed = await confirmAction({
      title: 'Döngü dışı bırak',
      message:
        'Bu konu için plan, tekrar ve sınav hazırlığı görevi çıkmayacak. Dokunulmamış plan görevleri silinir; kendin eklediğin ya da başladığın görevler kalır.',
      confirmLabel: 'Döngü dışı bırak',
      tone: 'danger',
    });
    if (confirmed) vm.cycle.onChange(false);
  };

  return (
    <Card className="divide-y divide-border">
      {vm.cycle.inStudyCycle ? (
        <div className="flex items-start gap-3 px-4 py-4">
          <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
            <Sparkles className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p id="advanced-switch-label" className="text-sm font-semibold text-fg">
              Elimde zor sorular var
            </p>
            <p className="text-xs text-fg-muted">
              {vm.review.studyStyle === 'feynman'
                ? 'Açıksa temel çalışma döngüsü bitince 4. adım olarak ileri seviye sınav görevi planlanır.'
                : 'Açıksa konu bitince bir de zor sorular için görev planlanır.'}
            </p>
          </div>
          <SwitchButton
            checked={vm.advanced.hasAdvancedMaterial}
            disabled={vm.advanced.isSaving}
            labelledBy="advanced-switch-label"
            onToggle={() => vm.advanced.onChange(!vm.advanced.hasAdvancedMaterial)}
          />
        </div>
      ) : null}

      <div className="flex items-start gap-3 px-4 py-4">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
          <Repeat className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p id="cycle-switch-label" className="text-sm font-semibold text-fg">
            Çalışma döngüsünde
          </p>
          <p className="text-xs text-fg-muted">
            {vm.cycle.inStudyCycle
              ? 'Haftalık plan, tekrarlar ve sınav hazırlığı bu konuyu hesaba katar. Dersin tanıtımı gibi işlenecek bir şey içermiyorsa kapat.'
              : 'Döngü dışı: plan, tekrar ve sınav hazırlığı görevi çıkmaz, ilerlemeye sayılmaz. Geçmişi ve notları duruyor.'}
          </p>
        </div>
        <SwitchButton
          checked={vm.cycle.inStudyCycle}
          disabled={vm.cycle.isSaving}
          labelledBy="cycle-switch-label"
          onToggle={() => void handleToggleCycle()}
        />
      </div>
    </Card>
  );
}

function SwitchButton({
  checked,
  disabled,
  labelledBy,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  labelledBy: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60',
        checked ? 'bg-primary' : 'bg-border-strong',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'inline-block size-5 rounded-full bg-surface shadow-soft transition-transform',
          checked ? 'translate-x-5.5' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

function ReviewHistoryCard({ vm }: { vm: TopicReviewController }) {
  return (
    <Card>
      <CardHeader icon={History} title="Tekrar geçmişi" />
      <CardBody className="border-t border-border pt-3">
        {vm.history.length === 0 ? (
          <p className="py-2 text-sm text-fg-muted">
            Henüz sayılmış bir tekrar yok. Bu konunun bir görevini bitirdiğinde ya da değerlendirmede bahsettiğinde
            burada görünür.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {vm.history.map((row) => (
              <li key={row.id} className="flex items-start gap-4 py-3 first:pt-1 last:pb-1">
                <div className="w-24 shrink-0">
                  <p className="text-sm font-medium text-fg">{row.dateLabel}</p>
                  <p className="text-xs text-fg-muted">{row.sourceLabel}</p>
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className={cn('text-sm font-semibold', VERDICT_TONE[row.tone])}>{row.verdict}</p>
                  {row.detail ? <p className="text-xs text-fg-muted">{row.detail}</p> : null}
                  <p className="text-xs text-fg-muted">{row.change}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

const mistakeFiles = (entry: MistakeEntryModel) => <MistakeFiles mistakeId={entry.id} topicId={entry.topicId} />;

function MistakesCard({ topicId, vm }: { topicId: string; vm: TopicReviewController }) {
  return (
    <Card>
      <CardHeader
        icon={MessageSquareWarning}
        title="Takıldığın yerler"
        actions={<Badge tone={vm.mistakes.openCount > 0 ? 'warning' : 'neutral'}>{vm.mistakes.openCount} açık</Badge>}
      />
      <CardBody className="space-y-3 border-t border-border pt-3">
        {vm.mistakes.entries.length === 0 && !vm.mistakes.isAdding ? (
          <p className="text-sm text-fg-muted">Bu konuda kayıtlı takılma yok.</p>
        ) : (
          <div>
            {vm.mistakes.entries.map((entry) => (
              <MistakeEntry key={entry.id} entry={entry} actions={vm.mistakes.actions} files={mistakeFiles} />
            ))}
          </div>
        )}

        {vm.mistakes.isAdding ? (
          <MistakeComposer
            topicId={topicId}
            actions={vm.mistakes.actions}
            onDone={vm.mistakes.onStopAdding}
          />
        ) : (
          <button
            type="button"
            onClick={vm.mistakes.onStartAdding}
            className="inline-flex items-center gap-1 text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
          >
            + Madde ekle
          </button>
        )}
      </CardBody>
    </Card>
  );
}

function TasksCard({ vm }: { vm: TopicReviewController }) {
  return (
    <Card>
      <CardHeader icon={ListChecks} title="Görevler" />
      <CardBody className="border-t border-border pt-3">
        {vm.openTasks.length === 0 && vm.doneTasks.length === 0 ? (
          <p className="py-2 text-sm text-fg-muted">Bu konuya bağlı görev yok.</p>
        ) : (
          <div className="space-y-4">
            {vm.openTasks.length > 0 ? (
              <ul className="divide-y divide-border">
                {vm.openTasks.map((task) => (
                  <li key={task.id}>
                    <TaskLine task={task} />
                  </li>
                ))}
              </ul>
            ) : null}

            {vm.doneTasks.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Son bitenler</p>
                <ul className="divide-y divide-border">
                  {vm.doneTasks.map((task) => (
                    <li key={task.id}>
                      <TaskLine task={task} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function TaskLine({ task }: { task: TopicTaskRow }) {
  return (
    <Link
      to={taskPath(task.id)}
      className="flex items-center justify-between gap-3 py-3 transition-colors hover:text-primary"
    >
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-sm font-medium text-fg', task.isDone && 'line-through opacity-70')}>
          {task.title}
        </p>
        <p className={cn('text-xs', task.isLate ? 'font-medium text-warning' : 'text-fg-muted')}>{task.meta}</p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
    </Link>
  );
}



