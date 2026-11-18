import type { CardOp, PlanDiffCard } from '@contracts/assistant.contract';
import { taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort, formatMinutes } from '@shared/lib/date';
import { Badge, type BadgeTone, Button } from '@shared/ui';
import { ArrowRight, CalendarRange, Check, Layers, Minus, PanelRightOpen, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { cardOpKey, useChatActions } from '../../model/chatActions';
import { CardShell } from '../CardShell';

const KIND_LABEL: Record<PlanDiffCard['kind'], string> = {
  week: 'Haftalık plan',
  day: 'Gün planı',
  exam_sprint: 'Sınav planı',
  recovery: 'Telafi planı',
};

const STATUS: Record<PlanDiffCard['status'], { label: string; tone: BadgeTone }> = {
  preview: { label: 'Önizleme', tone: 'primary' },
  applied: { label: 'Uygulandı', tone: 'success' },
  reverted: { label: 'Geri alındı', tone: 'neutral' },
  dismissed: { label: 'Vazgeçildi', tone: 'neutral' },
  failed: { label: 'Uygulanamadı', tone: 'danger' },
};

/** Minutes until the preview expires, ticking while it is on screen. */
function useMinutesLeft(expiresAt: string, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return Math.floor((Date.parse(expiresAt) - now) / 60_000);
}

/**
 * A plan preview: green "+" what it adds and why, yellow "→" what it moves to
 * make room, red "−" untouched old work it replaces. Nothing is written until
 * "Uygula"; an applied plan is taken back with "Geri al".
 */
export function PlanDiffCardView({ messageId, card, compact = false }: { messageId: string; card: PlanDiffCard; compact?: boolean }) {
  const actions = useChatActions();
  const [showAll, setShowAll] = useState(false);
  const minutesLeft = useMinutesLeft(card.expiresAt, card.status === 'preview');
  const expired = card.status === 'preview' && card.source === 'weekly_run' && minutesLeft < 0;
  const pending = (op: CardOp) => actions.pendingCardOp === cardOpKey(messageId, card.id, op);
  const anyPending = actions.pendingCardOp?.startsWith(`${messageId}:${card.id}:`) ?? false;

  const byDay = useMemo(() => {
    const groups = new Map<string, PlanDiffCard['added']>();
    for (const row of card.added.filter((item) => item.parentKey === null)) groups.set(row.dueDate, [...(groups.get(row.dueDate) ?? []), row]);
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [card.added]);
  const stepsOf = (key: string) => card.added.filter((row) => row.parentKey === key);
  const totalMinutes = card.added.filter((row) => row.parentKey === null).reduce((sum, row) => sum + (row.minutes ?? 0), 0);
  const limit = compact || showAll ? Number.POSITIVE_INFINITY : 4;

  return (
    <CardShell
      icon={CalendarRange}
      accent={card.status === 'applied' ? 'success' : card.status === 'failed' ? 'danger' : 'primary'}
      title={card.title}
      subtitle={`${KIND_LABEL[card.kind]} · ${formatDayShort(card.from)}${card.to !== card.from ? ` – ${formatDayShort(card.to)}` : ''}${card.mode === 'add' ? ' · üstüne ekler' : ''}`}
      badge={<Badge tone={STATUS[card.status].tone}>{STATUS[card.status].label}</Badge>}
      footer={
        card.status === 'preview' ? (
          <>
            <Button size="sm" icon={Check} loading={pending('apply')} disabled={anyPending || expired || actions.busy} onClick={() => actions.cardAction(messageId, card.id, 'apply')}>
              Uygula
            </Button>
            {card.source === 'weekly_run' && card.mode === 'replace' ? (
              <Button
                size="sm"
                variant="secondary"
                icon={Layers}
                loading={pending('add_on_top')}
                disabled={anyPending || actions.busy}
                title="Mevcut görevlere dokunmadan yalnızca boş kapasiteye ekleyen yeni bir önizleme"
                onClick={() => actions.cardAction(messageId, card.id, 'add_on_top')}
              >
                Üstüne ekle
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" icon={X} loading={pending('dismiss')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'dismiss')}>
              Vazgeç
            </Button>
            {!compact ? (
              <Button size="sm" variant="ghost" icon={PanelRightOpen} className="ml-auto" onClick={() => actions.openCanvas(messageId, 'plan')}>
                Tuvalde aç
              </Button>
            ) : null}
            <span className={cn('w-full text-xs sm:w-auto', expired ? 'text-danger' : 'text-fg-subtle', compact ? '' : 'sm:order-last')}>
              {expired
                ? 'Önizlemenin süresi doldu; planı yeniden iste.'
                : card.source === 'weekly_run'
                  ? `Önizleme ${Math.max(0, minutesLeft)} dk daha geçerli.`
                  : 'Yalnızca bugün uygulanabilir.'}
            </span>
          </>
        ) : card.status === 'applied' ? (
          <>
            <Button size="sm" variant="secondary" icon={RotateCcw} loading={pending('undo')} disabled={anyPending} onClick={() => actions.cardAction(messageId, card.id, 'undo')}>
              Geri al
            </Button>
            <span className="text-xs text-fg-subtle">Görevlere yazıldı; geri alırsan plan önceki haline döner.</span>
          </>
        ) : card.error ? (
          <span className="text-xs text-danger">{card.error}</span>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-success-muted px-2 py-0.5 font-medium text-success">
            <Plus className="size-3" aria-hidden /> {card.added.filter((row) => row.parentKey === null).length} yeni
            {totalMinutes > 0 ? ` · ${formatMinutes(totalMinutes)}` : ''}
          </span>
          {card.moved.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning-muted px-2 py-0.5 font-medium text-warning">
              <ArrowRight className="size-3" aria-hidden /> {card.moved.length} kayar
            </span>
          ) : null}
          {card.removed.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-danger-muted px-2 py-0.5 font-medium text-danger">
              <Minus className="size-3" aria-hidden /> {card.removed.length} kalkar
            </span>
          ) : null}
          {card.keptCount > 0 ? <span className="rounded-full bg-surface-muted px-2 py-0.5 text-fg-muted">{card.keptCount} görev yerinde kalır</span> : null}
          {card.courseMinutes.map((row) => (
            <span key={row.courseLabel} className="rounded-full bg-surface-muted px-2 py-0.5 text-fg-muted">
              {row.courseLabel} · {formatMinutes(row.minutes)}
            </span>
          ))}
        </div>

        {card.interpretation.lines.length > 0 || card.interpretation.warnings.length > 0 ? (
          <ul className="space-y-0.5 text-xs text-fg-muted">
            {card.interpretation.lines.map((line) => (
              <li key={line}>• {line}</li>
            ))}
            {card.interpretation.warnings.map((line) => (
              <li key={line} className="text-warning">
                ⚠ {line}
              </li>
            ))}
          </ul>
        ) : null}

        {byDay.slice(0, limit).map(([day, rows]) => (
          <div key={day}>
            <p className="mb-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">{formatDayShort(day)}</p>
            <ul className="space-y-1">
              {rows.map((row) => (
                <li key={row.key} className="rounded-lg border-l-[3px] border-success bg-success-muted/40 px-2.5 py-1.5">
                  <div className="flex items-start gap-2 text-sm">
                    <Plus className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-fg">
                        {row.title}
                        {row.minutes ? <span className="ml-1.5 text-xs font-normal text-fg-muted">~{formatMinutes(row.minutes)}</span> : null}
                      </p>
                      <p className="text-xs text-fg-muted">
                        {row.courseLabel} ›{' '}
                        {row.topicId ? (
                          <Link to={topicPath(row.topicId)} className="hover:text-primary hover:underline">
                            {row.topicTitle}
                          </Link>
                        ) : (
                          row.topicTitle
                        )}
                      </p>
                      {row.reason ? <p className="mt-0.5 text-xs text-fg-subtle italic">Neden: {row.reason}</p> : null}
                      {stepsOf(row.key).length > 0 ? (
                        <p className="mt-0.5 text-xs text-fg-muted">Adımlar: {stepsOf(row.key).map((step) => step.title).join(' · ')}</p>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {byDay.length > limit ? (
          <button type="button" onClick={() => setShowAll(true)} className="text-xs font-medium text-primary hover:underline">
            {byDay.length - limit} gün daha göster
          </button>
        ) : null}

        {card.moved.length > 0 ? (
          <ul className="space-y-1">
            {card.moved.map((row) => (
              <li key={row.taskId} className="flex items-start gap-2 rounded-lg border-l-[3px] border-warning bg-warning-muted/40 px-2.5 py-1.5 text-sm">
                <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0">
                  <Link to={taskPath(row.taskId)} className="font-medium text-fg hover:text-primary">
                    {row.title}
                  </Link>
                  <p className="text-xs text-fg-muted">
                    {formatDayShort(row.fromDate)} → {formatDayShort(row.toDate)} · {row.reason}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        {card.removed.length > 0 ? (
          <ul className="space-y-1">
            {card.removed.map((row, index) => (
              <li key={row.taskId ?? index} className="flex items-start gap-2 rounded-lg border-l-[3px] border-danger bg-danger-muted/40 px-2.5 py-1.5 text-sm">
                <Minus className="mt-0.5 size-3.5 shrink-0 text-danger" aria-hidden />
                <div className="min-w-0">
                  <p className="font-medium text-fg line-through decoration-danger/50">{row.title}</p>
                  <p className="text-xs text-fg-muted">
                    {row.courseLabel} · {formatDayShort(row.dueDate)} · dokunulmamış eski plan görevi
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        {card.notes.length > 0 ? (
          <ul className="space-y-0.5 text-xs text-fg-muted">
            {card.notes.map((note) => (
              <li key={note}>· {note}</li>
            ))}
          </ul>
        ) : null}
        {card.added.length === 0 && card.moved.length === 0 && card.removed.length === 0 ? (
          <p className="text-sm text-fg-muted">Bu aralıkta eklenecek bir şey çıkmadı.</p>
        ) : null}
      </div>
    </CardShell>
  );
}
