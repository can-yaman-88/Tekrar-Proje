import type {
  ChangeSetCard,
  FilesFiledCard,
  MasChangeSetCard,
  MemoryUpdatesCard,
  QuickRepliesCard,
  ResearchCard,
  WeakSpotReason,
  WeakSpotsCard,
  WebSourcesCard,
  WorkloadGapCard,
} from '@contracts/assistant.contract';
import type { CheckinChangeKind } from '@contracts/daily-checkin.contract';
import { formatProposalAge } from '@domain/card-rebase';
import { useRevertMasChangeSet } from '@entities/mas';
import { paths, taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort, formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, type BadgeTone, Button, Spinner } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import {
  ArrowRightCircle,
  BookMarked,
  CalendarDays,
  Check,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CirclePlus,
  CircleX,
  FileCheck2,
  Globe,
  type LucideIcon,
  MessageSquareReply,
  Microscope,
  NotebookPen,
  Pencil,
  RotateCcw,
  Scale,
  ScrollText,
  Sparkles,
  TrendingUp,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import { cardOpKey, useChatActions } from '../../model/chatActions';
import { CardShell } from '../CardShell';

const CHANGE_ICON: Record<CheckinChangeKind, { icon: LucideIcon; tone: string }> = {
  done: { icon: CircleCheck, tone: 'text-success' },
  progress: { icon: TrendingUp, tone: 'text-primary' },
  struggle: { icon: CircleAlert, tone: 'text-warning' },
  added: { icon: CirclePlus, tone: 'text-success' },
  removed: { icon: CircleMinus, tone: 'text-danger' },
  moved: { icon: ArrowRightCircle, tone: 'text-warning' },
  edited: { icon: Pencil, tone: 'text-fg-muted' },
  calendar: { icon: CalendarDays, tone: 'text-primary' },
  warning: { icon: TriangleAlert, tone: 'text-warning' },
};

const CHANGE_STATUS: Record<ChangeSetCard['status'], { label: string; tone: BadgeTone }> = {
  proposed: { label: 'Öneri', tone: 'primary' },
  applied: { label: 'Uygulandı', tone: 'success' },
  reverted: { label: 'Geri alındı', tone: 'neutral' },
  failed: { label: 'Uygulanamadı', tone: 'danger' },
  dismissed: { label: 'Vazgeçildi', tone: 'neutral' },
};

/** Task changes: proposed until "Uygula", applied as a "/" report that "Geri al" takes back. */
export function ChangeSetCardView({ messageId, card, createdAt }: { messageId: string; card: ChangeSetCard; createdAt?: string }) {
  const actions = useChatActions();
  const pending = (op: 'apply' | 'undo' | 'dismiss') => actions.pendingCardOp === cardOpKey(messageId, card.id, op);
  const anyPending = actions.pendingCardOp?.startsWith(`${messageId}:${card.id}:`) ?? false;
  return (
    <CardShell
      icon={Scale}
      accent={card.status === 'applied' ? 'success' : card.status === 'failed' ? 'danger' : 'primary'}
      title={card.label}
      subtitle={
        card.status === 'proposed'
          ? 'Uygulayana kadar hiçbir şey değişmez.'
          : card.status === 'applied'
            ? card.dailyLogId
              ? 'Geçmiş → Değerlendirmeler\'de "/asistan" kaydı olarak duruyor.'
              : card.undoBatchId
                ? 'Geçmiş ekranından da geri alınabilir.'
                : 'Uygulandı.'
            : undefined
      }
      badge={<Badge tone={CHANGE_STATUS[card.status].tone}>{CHANGE_STATUS[card.status].label}</Badge>}
      footer={
        card.status === 'proposed' ? (
          <>
            <Button size="sm" icon={Check} loading={pending('apply')} disabled={anyPending || actions.busy} onClick={() => actions.cardAction(messageId, card.id, 'apply')}>
              Uygula
            </Button>
            <Button size="sm" variant="ghost" icon={X} loading={pending('dismiss')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'dismiss')}>
              Vazgeç
            </Button>
            <span className="ml-auto text-xs text-fg-muted">{formatProposalAge(createdAt)}</span>
          </>
        ) : card.status === 'applied' && (card.dailyLogId || card.undoBatchId) ? (
          <>
            <Button size="sm" variant="secondary" icon={RotateCcw} loading={pending('undo')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'undo')}>
              Geri al
            </Button>
            <Link to={paths.history} className="text-xs text-fg-muted hover:text-primary hover:underline">
              Geçmişte gör
            </Link>
          </>
        ) : card.error ? (
          <span className="text-xs text-danger">{card.error}</span>
        ) : undefined
      }
    >
      <ul className="space-y-1">
        {card.lines.map((line, index) => {
          const { icon: Icon, tone } = CHANGE_ICON[line.kind];
          return (
            <li key={index} className={cn('flex items-start gap-2 text-sm', card.status === 'reverted' && 'opacity-60')}>
              <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-hidden />
              <span className="text-fg">{line.text}</span>
            </li>
          );
        })}
        {card.lines.length === 0 ? <li className="text-sm text-fg-muted">Planlayıcı bu istekte değiştirecek bir şey bulmadı.</li> : null}
      </ul>
    </CardShell>
  );
}

/** 7.2 MAS undo card: reverts mas_change_tasks / mas_plan_goals / mas_manage_routines via MAS RPC. */
export function MasChangeSetCardView({ card }: { card: MasChangeSetCard }) {
  const revert = useRevertMasChangeSet();
  const [localReverted, setLocalReverted] = useState(false);
  const status = localReverted ? 'reverted' : card.status;

  return (
    <CardShell
      icon={Scale}
      accent={status === 'applied' ? 'success' : 'primary'}
      title={card.label}
      subtitle={status === 'applied' ? 'MAS değişikliği uygulandı; tek dokunuşla geri alınabilir.' : 'MAS değişikliği geri alındı.'}
      badge={<Badge tone={status === 'applied' ? 'success' : 'neutral'}>{status === 'applied' ? 'Uygulandı' : 'Geri alındı'}</Badge>}
      footer={
        status === 'applied' ? (
          <Button
            size="sm"
            variant="secondary"
            icon={RotateCcw}
            loading={revert.isPending}
            onClick={() =>
              revert.mutate(card.batchId, {
                onSuccess: () => {
                  setLocalReverted(true);
                  showToast('MAS değişikliği geri alındı.', 'success');
                },
                onError: (error) => showToast(describeError(error).message, 'danger'),
              })
            }
          >
            Geri al
          </Button>
        ) : card.error ? (
          <span className="text-xs text-danger">{card.error}</span>
        ) : undefined
      }
    >
      <ul className="space-y-1">
        {card.lines.map((line, index) => (
          <li key={index} className={cn('text-sm text-fg', status === 'reverted' && 'opacity-60')}>
            • {line}
          </li>
        ))}
      </ul>
    </CardShell>
  );
}

export function QuickRepliesView({ card }: { card: QuickRepliesCard }) {
  const actions = useChatActions();
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Hızlı cevaplar">
      {card.replies.map((reply) => (
        <button
          key={reply.label}
          type="button"
          disabled={actions.busy}
          title={reply.message}
          onClick={() => actions.ask({ text: reply.message, send: true })}
          className="inline-flex h-8 items-center gap-2 rounded-full border border-primary/30 bg-primary-muted/50 px-3 text-xs font-medium text-primary transition-colors hover:border-primary hover:bg-primary-muted disabled:opacity-50"
        >
          <MessageSquareReply className="size-3.5" aria-hidden />
          {reply.label}
        </button>
      ))}
    </div>
  );
}

const REASON_LABEL: Record<WeakSpotReason, { label: string; tone: BadgeTone }> = {
  open_mistakes: { label: 'Açık hata', tone: 'danger' },
  low_accuracy: { label: '%60 altı isabet', tone: 'danger' },
  ease_drop: { label: 'Kolaylık düştü', tone: 'warning' },
  review_overdue: { label: 'Tekrarı gecikti', tone: 'warning' },
  fading: { label: 'Zayıflıyor', tone: 'neutral' },
};

export function WeakSpotsCardView({ card }: { card: WeakSpotsCard }) {
  return (
    <CardShell icon={TriangleAlert} accent="danger" title="Zayıf konular" subtitle={`${card.topics.length} konu: hata defteri, isabet, SM-2 ve tekrar radarı`}>
      <ul className="divide-y divide-border">
        {card.topics.map((topic) => (
          <li key={topic.topicId} className="py-2 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link to={topicPath(topic.topicId)} className="text-sm font-medium text-fg hover:text-primary">
                <span className="mr-1 text-xs text-fg-muted">{topic.handle}</span>
                {topic.title}
              </Link>
              <span className="text-xs text-fg-muted">
                {topic.courseName}
                {topic.accuracy !== null ? ` · isabet %${Math.round(topic.accuracy * 100)}` : ''} · kolaylık {topic.easeFactor.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                {topic.overdueDays ? ` · ${topic.overdueDays} gün gecikmiş` : ''}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {topic.reasons.map((reason) => (
                <Badge key={reason} tone={REASON_LABEL[reason].tone} className="h-5 px-2 text-xs">
                  {REASON_LABEL[reason].label}
                </Badge>
              ))}
            </div>
            {topic.mistakes.length > 0 ? (
              <ul className="mt-2 space-y-0.5">
                {topic.mistakes.slice(0, 3).map((mistake) => (
                  <li key={mistake.id} className="text-xs text-fg-muted">
                    <span className="font-medium text-danger">{mistake.handle}</span> <MathText>{mistake.body}</MathText>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </CardShell>
  );
}

export function WorkloadGapCardView({ card }: { card: WorkloadGapCard }) {
  const tight = card.gapMinutes > 0;
  return (
    <CardShell icon={Scale} accent={tight ? 'warning' : 'success'} title={card.title} subtitle={`${formatDayShort(card.until)} tarihine kadar`}>
      <div className="mb-3 grid grid-cols-3 gap-2 text-center">
        {[
          { label: 'İş', value: card.workMinutes, tone: 'text-fg' },
          { label: 'Boş kapasite', value: card.freeMinutes, tone: 'text-fg' },
          { label: tight ? 'Açık' : 'Fazla', value: Math.abs(card.gapMinutes), tone: tight ? 'text-danger' : 'text-success' },
        ].map((item) => (
          <div key={item.label} className="rounded-lg bg-surface-muted/70 px-2 py-2">
            <p className={cn('text-lg font-semibold tabular-nums', item.tone)}>{formatMinutes(item.value)}</p>
            <p className="text-xs text-fg-muted">{item.label}</p>
          </div>
        ))}
      </div>
      <ul className="space-y-1">
        {card.items.slice(0, 12).map((item) => (
          <li key={item.taskId} className="flex items-center justify-between gap-2 text-sm">
            <Link to={taskPath(item.taskId)} className="min-w-0 truncate text-fg hover:text-primary">
              <span className="mr-1 text-xs text-fg-muted">{item.handle}</span>
              {item.title}
            </Link>
            <span className={cn('shrink-0 text-xs tabular-nums', item.daysLate > 0 ? 'text-danger' : 'text-fg-muted')}>
              {formatMinutes(item.minutes)} · {item.daysLate > 0 ? `${item.daysLate} gün gecikmiş` : formatDayShort(item.dueDate)}
            </span>
          </li>
        ))}
        {card.items.length > 12 ? <li className="text-xs text-fg-muted">… {card.items.length - 12} görev daha</li> : null}
      </ul>
    </CardShell>
  );
}

const PHASE_LABEL: Record<ResearchCard['phases'][number]['phase'], string> = {
  plan: 'Araştırma planı',
  search: 'Web & akademik kaynak taraması',
  match: 'Hata defteri & izlence eşleştirmesi',
  synthesis: 'Sentez',
};

export function ResearchCardView({ messageId, card, hasReport }: { messageId: string; card: ResearchCard; hasReport: boolean }) {
  const actions = useChatActions();
  return (
    <CardShell
      icon={Microscope}
      title="Derin araştırma"
      subtitle={card.question}
      footer={
        hasReport ? (
          <Button size="sm" variant="secondary" icon={ScrollText} onClick={() => actions.openCanvas(messageId, 'files')}>
            Raporu tuvalde aç
          </Button>
        ) : undefined
      }
    >
      <ol className="relative space-y-3 border-l border-border pl-5">
        {card.phases.map((phase) => (
          <li key={phase.phase} className="relative">
            <span
              className={cn(
                'absolute top-0.5 -left-[27px] inline-flex size-4 items-center justify-center rounded-full ring-4 ring-surface',
                phase.status === 'done' ? 'bg-success text-on-primary' : phase.status === 'failed' ? 'bg-danger text-on-primary' : phase.status === 'running' ? 'bg-primary-muted' : 'bg-surface-muted',
              )}
            >
              {phase.status === 'done' ? <Check className="size-2.5" aria-hidden /> : phase.status === 'failed' ? <CircleX className="size-2.5" aria-hidden /> : phase.status === 'running' ? <Spinner className="size-2.5" /> : null}
            </span>
            <p className={cn('text-sm font-medium', phase.status === 'pending' ? 'text-fg-muted' : 'text-fg')}>{PHASE_LABEL[phase.phase]}</p>
            {phase.detail ? <p className="text-xs text-fg-muted">{phase.detail}</p> : null}
          </li>
        ))}
      </ol>
      {card.sources.length > 0 ? <SourceList sources={card.sources} /> : null}
    </CardShell>
  );
}

function SourceList({ sources }: { sources: WebSourcesCard['sources'] }) {
  return (
    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
      {sources.map((source) => (
        <li key={source.ref}>
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={source.snippet}
            className="flex h-full items-start gap-2 rounded-lg border border-border px-3 py-2 transition-colors hover:border-primary/40 hover:bg-primary-muted/30"
          >
            <span className="mt-0.5 rounded bg-primary-muted px-1 text-xs font-semibold text-primary">{source.ref}</span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium text-fg">{source.title}</span>
              <span className="block truncate text-xs text-fg-muted">{source.site}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function WebSourcesCardView({ card }: { card: WebSourcesCard }) {
  return (
    <CardShell
      icon={Globe}
      title="Web kaynakları"
      subtitle={card.queries.length ? card.queries.map((query) => `"${query}"`).join(' · ') : 'Okunan sayfalar'}
      badge={<Badge>{card.sources.length} kaynak</Badge>}
    >
      {card.sources.length > 0 ? <SourceList sources={card.sources} /> : null}
      {card.notes.length > 0 ? (
        <ul className="mt-2 space-y-0.5 text-xs text-fg-muted">
          {card.notes.map((note) => (
            <li key={note}>⚠ {note}</li>
          ))}
        </ul>
      ) : null}
    </CardShell>
  );
}

export function FilesFiledCardView({ card }: { card: FilesFiledCard }) {
  return (
    <CardShell icon={FileCheck2} accent="success" title="Dosyalar yerlerine kaydedildi">
      <ul className="space-y-1">
        {card.files.map((file) => (
          <li key={file.fileId} className="flex items-start gap-2 text-sm">
            {file.status === 'filed' ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleMinus className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />}
            <span className="min-w-0">
              <span className="font-medium text-fg">{file.name}</span>{' '}
              {file.status === 'filed' ? (
                <>
                  →{' '}
                  {file.taskId ? (
                    <Link to={taskPath(file.taskId)} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                      {file.targetTitle}
                    </Link>
                  ) : file.topicId ? (
                    <Link to={topicPath(file.topicId)} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                      {file.targetTitle}
                    </Link>
                  ) : (
                    file.targetTitle
                  )}
                </>
              ) : (
                <span className="text-fg-muted">— {file.note}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </CardShell>
  );
}

const MEMORY_KIND: Record<MemoryUpdatesCard['items'][number]['kind'], { icon: LucideIcon; label: string; tab: 'rules' | 'memories' | null }> = {
  memory: { icon: Sparkles, label: 'Hafıza', tab: 'memories' },
  directive: { icon: ScrollText, label: 'Kalıcı kural', tab: 'rules' },
  mistake: { icon: BookMarked, label: 'Hata defteri', tab: null },
};
const MEMORY_ACTION: Record<MemoryUpdatesCard['items'][number]['action'], string> = { added: 'eklendi', removed: 'silindi', resolved: 'çözüldü' };

export function MemoryUpdatesCardView({ card }: { card: MemoryUpdatesCard }) {
  const actions = useChatActions();
  return (
    <div className="rounded-xl border border-dashed border-border bg-surface-muted/40 px-4 py-3">
      <p className="mb-1 flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
        <NotebookPen className="size-3.5" aria-hidden /> Not alındı
      </p>
      <ul className="space-y-1">
        {card.items.map((item, index) => {
          const kind = MEMORY_KIND[item.kind];
          const Icon = kind.icon;
          const tab = kind.tab;
          return (
            <li key={item.id ?? index} className="flex items-start gap-2 text-sm">
              <Icon className={cn('mt-0.5 size-3.5 shrink-0', item.note ? 'text-fg-muted' : 'text-primary')} aria-hidden />
              <span className="min-w-0 text-fg">
                <span className="text-fg-muted">
                  {kind.label} {item.note ? 'yazılamadı' : MEMORY_ACTION[item.action]}:
                </span>{' '}
                {item.label}
                {item.note ? <span className="text-xs text-fg-muted"> ({item.note})</span> : null}
                {tab && !item.note ? (
                  <button type="button" onClick={() => actions.openMemory(tab)} className="ml-2 text-xs text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    düzenle
                  </button>
                ) : null}
                {item.kind === 'mistake' && !item.note ? (
                  <Link to={`${paths.notebook}?tab=mistakes`} className="ml-2 text-xs text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    deftere git
                  </Link>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
