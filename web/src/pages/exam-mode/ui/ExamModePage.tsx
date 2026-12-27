import { useCapacityBudget } from '@features/capacity';
import { useExamModeScreen, type ExamModeController, type ReadinessRow } from '@features/exam-mode';
import { ExamTopicsCard } from '@features/exam-topics';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath, cardReviewPath, coursePath, examAnalysisPath, filesPath, paths, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Skeleton,
  TextArea,
  ToggleChip,
  type BadgeTone,
  buttonStyles,
} from '@shared/ui';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileQuestion,
  FolderOpen,
  GraduationCap,
  Layers,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

const MASTERY_BADGE: Record<ReadinessRow['mastery'], BadgeTone> = {
  weak: 'danger',
  fair: 'warning',
  solid: 'success',
};

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.home))}
      className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Görevler'}
    </button>
  );
}

function LoadingState() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" aria-busy>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

export function ExamModePage() {
  const { examId = '' } = useParams<{ examId: string }>();
  const { budgetByWeekday } = useCapacityBudget();
  const vm = useExamModeScreen(examId, { capacityByWeekday: budgetByWeekday });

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

  if (vm.isLoading || !vm.header) return <LoadingState />;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <header className="mb-6 space-y-2">
        <p className="text-sm text-fg-muted">
          {vm.courseId ? (
            <Link to={coursePath(vm.courseId)} className="hover:text-primary hover:underline">
              {vm.header.course}
            </Link>
          ) : (
            vm.header.course
          )}{' '}
          · {vm.header.kindLabel}
        </p>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{vm.header.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={vm.header.isUrgent ? 'danger' : 'primary'}>{vm.header.countdown}</Badge>
            <span className="text-sm text-fg-muted">{vm.header.dateLabel}</span>
            <Link to={filesPath(`exam:${examId}`)} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
              <FolderOpen className="size-4" aria-hidden />
              Sınavın dosyaları
            </Link>
            {!vm.isPast ? (
              <Link to={cardReviewPath({ exam: examId })} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
                <Layers className="size-4" aria-hidden />
                Sınavın kartları
              </Link>
            ) : null}
            {vm.courseId ? (
              <Link to={examAnalysisPath({ course: vm.courseId })} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
                <FileQuestion className="size-4" aria-hidden />
                Çıkmış sorular
              </Link>
            ) : null}
            <Link
              to={assistantAskPath(`${vm.header.title} için sınava kadar bir çalışma planı çıkar; kapsam eksikse önce sor.`, { kind: 'exam', id: examId })}
              className={buttonStyles({ variant: 'secondary', size: 'sm' })}
            >
              <Sparkles className="size-4" aria-hidden />
              Asistanla planla
            </Link>
            <OutsideAiButton
              text={`${vm.header.title} için sınava kadar bir çalışma planı çıkar; kapsam eksikse önce sor.`}
              refs={{ kind: 'exam', id: examId }}
              needs="write"
              size="sm"
            />
          </div>
        </div>
      </header>

      <div className="space-y-3">
        {vm.courseId ? <ExamTopicsCard examId={examId} courseId={vm.courseId} /> : null}
        {vm.readiness.length > 0 ? <ReadinessCard readiness={vm.readiness} /> : null}
        {vm.isPast ? <RetroCard vm={vm} /> : <SprintPlanCard vm={vm} />}
      </div>
    </div>
  );
}

function ReadinessCard({ readiness }: { readiness: readonly ReadinessRow[] }) {
  return (
    <Card>
      <CardHeader icon={ClipboardCheck} title="Konu hazırlığı" />
      <CardBody className="border-t border-border pt-3">
        <ul className="divide-y divide-border">
          {readiness.map((row) => (
            <li key={row.id} className="py-3 first:pt-1 last:pb-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link
                  to={topicPath(row.id)}
                  className="min-w-0 flex-1 truncate text-sm font-medium text-fg hover:text-primary hover:underline"
                >
                  {row.title}
                </Link>
                <div className="flex shrink-0 items-center gap-3">
                  <Badge tone={MASTERY_BADGE[row.mastery]}>{row.masteryLabel}</Badge>
                  <span className="w-36 text-right text-xs text-fg-muted">{row.detail}</span>
                </div>
              </div>
              {row.mistakes.length > 0 ? (
                <ul className="mt-2 space-y-1 pl-3">
                  {row.mistakes.map((mistake) => (
                    <li key={mistake} className="text-xs text-fg-muted">
                      ↳ {mistake}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function SprintPlanCard({ vm }: { vm: ExamModeController }) {
  if (!vm.hasTopics) {
    return (
      <Card>
        <CardHeader icon={CalendarClock} title="Kalan günlerin planı" />
        <CardBody>
          <p className="text-sm text-fg-muted">
            Plan sınavın konularından çıkar. Yukarıdan kapsadığı konuları seçtiğinde hangi gün ne çalışacağın burada
            görünür.
          </p>
        </CardBody>
      </Card>
    );
  }

  if (vm.outOfWindow) {
    return (
      <Card>
        <CardHeader icon={GraduationCap} title="Sınav modu" />
        <CardBody>
          <p className="text-sm text-fg-muted">
            Sınava {vm.windowDays} günden fazla var. Şimdilik haftalık plan yeterli; sınav yaklaşınca buradaki sprint
            planı devreye girer.
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        icon={CalendarClock}
        title="Kalan günlerin planı"
        description={
          vm.planDays.some((day) => day.sets.length > 0)
            ? 'Karışık tekrar setinde konular sırayla değil karışık gelir: sınavdaki gibi her soruda önce hangi konu olduğunu ve hangi yöntemi kullanacağını bulursun. Bitince her konu için kaç doğru yaptığını işaretlersin; zorlandığın konu tekrar takviminde öne gelir.'
            : undefined
        }
      />
      <CardBody className="space-y-4 border-t border-border pt-4">
        {vm.planDays.length === 0 ? (
          <p className="text-sm text-fg-muted">Planlanacak adım kalmadı; konuların hazır görünüyor.</p>
        ) : (
          <div className="space-y-3">
            {vm.planDays.map((day) => (
              <div key={day.date} className="rounded-xl border border-border bg-surface-muted/30 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-fg first-letter:uppercase">{day.label}</p>
                  <Badge tone="neutral">{day.minutes} dk</Badge>
                </div>
                {day.items.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {day.items.map((item) => (
                      <li key={item.key} className="text-xs text-fg-muted">
                        · {item.title} ({item.minutes} dk)
                      </li>
                    ))}
                  </ul>
                ) : null}
                {day.sets.map((set) => (
                  <div
                    key={set.key}
                    className="mt-3 space-y-1 rounded-lg border-l-2 border-primary bg-surface p-3 shadow-soft"
                  >
                    <p className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <Shuffle className="size-3.5 text-fg-muted" aria-hidden />
                      {set.title} ({set.minutes} dk)
                    </p>
                    <p className="text-xs text-fg-muted">{set.legend}</p>
                    <p className="font-mono text-xs text-primary">Sıra: {set.sequence}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {vm.notes.map((note) => (
          <p key={note} className="text-xs text-fg-muted">
            {note}
          </p>
        ))}

        {vm.cramTasks.total > 0 ? (
          <p className="text-xs text-fg-muted">
            Bu sınav için {vm.cramTasks.total} görev oluşturulmuş, {vm.cramTasks.open} tanesi açık.
          </p>
        ) : null}

        {vm.planDays.length > 0 ? (
          <div>
            <Button variant="secondary" icon={Sparkles} loading={vm.isCreating} onClick={vm.onCreateTasks}>
              {vm.cramTasks.open > 0 ? 'Planı güncelle' : 'Planı görevlere ekle'}
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

function RetroCard({ vm }: { vm: ExamModeController }) {
  const { retro } = vm;

  if (vm.isReviewed) {
    return (
      <Card>
        <CardHeader icon={CheckCircle2} title="Sınav değerlendirildi" />
        <CardBody>
          <p className="text-sm text-fg-muted">
            Sonucu kaydettin; bu sınavın konuları tekrar takvimine buna göre yerleşti.
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader
        icon={GraduationCap}
        title="Sınav nasıl geçti?"
        description="Cevabın konuların tekrar aralıklarını belirler. Özellikle zorlandığın konuları işaretlersen sınav iyi geçse bile onlar tekrara döner."
      />
      <CardBody className="space-y-4 border-t border-border pt-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-muted">Genel sonuç</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Sınav sonucu">
            {retro.options.map((option) => {
              const selected = retro.outcome === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => retro.setOutcome(option.value)}
                  className={cn(
                    'inline-flex h-9 items-center rounded-full border px-4 text-xs font-medium transition-colors',
                    selected
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-border bg-surface-muted text-fg hover:border-border-strong',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {retro.topics.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted">Zorlandığın konular (işaretlersen tekrara döner):</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Zorlandığın konular">
              {retro.topics.map((topic) => (
                <ToggleChip
                  key={topic.id}
                  selected={retro.flagged.includes(topic.id)}
                  onClick={() => retro.onToggleFlag(topic.id)}
                >
                  {topic.title}
                </ToggleChip>
              ))}
            </div>
          </div>
        ) : null}

        <TextArea
          label="Not (isteğe bağlı)"
          value={retro.note}
          onChange={(event) => retro.setNote(event.target.value)}
          maxLength={500}
          rows={2}
          placeholder="Hangi soru tipinde zorlandın?"
        />

        <div>
          <Button variant="secondary" loading={retro.isSaving} disabled={!retro.canSubmit} onClick={retro.onSubmit}>
            Sonucu kaydet
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}


