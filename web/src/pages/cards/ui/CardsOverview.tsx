import { cardReviewPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort, formatShortDate } from '@shared/lib/date';
import { Button, buttonStyles, Callout, Card, CardHeader, IconButton, Skeleton, Switch } from '@shared/ui';
import { percent } from '@entities/card';
import { CalendarClock, Flame, Gauge, Layers, Minus, Play, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import type { CardsPageModel } from '../model/useCardsPage';

/** Today's queue, the streak and recall, the new-card allowance. */
export function CardsOverview({ vm }: { vm: CardsPageModel }) {
  const { queue, stats } = vm;
  const total = queue?.items.length ?? 0;
  const maxDay = Math.max(1, ...stats.days.map((day) => day.tally.answers));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Card className="flex flex-col justify-between gap-5 p-5">
        {queue === null ? (
          <div className="space-y-3">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-11 w-40" />
          </div>
        ) : (
          <>
            <div>
              <p className="text-sm font-medium text-fg-muted">Bugün</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight text-fg tabular-nums">
                {total === 0 ? 'Bitti' : `${total} kart`}
                {total > 0 ? <span className="ml-2 text-lg font-normal text-fg-muted">~{vm.minutes} dk</span> : null}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <Count tone="text-success" value={queue.counts.review} label="tekrar" />
                <Count tone="text-danger" value={queue.counts.learning} label="öğreniliyor" />
                <Count tone="text-primary" value={queue.counts.new} label="yeni" />
                {queue.counts.exam > 0 ? <Count tone="text-warning" value={queue.counts.exam} label="sınav öncesi" /> : null}
              </div>
              <p className="mt-3 text-[13px] text-fg-muted">
                Kartlar günlük kapasitenden düşülmez; görev değildirler.{' '}
                {queue.newWaiting > 0 ? `${queue.newWaiting} yeni kart sırada bekliyor (günde ${vm.newPerDay}).` : null}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link to={cardReviewPath()} className={cn(buttonStyles({ size: 'lg' }), total === 0 && 'pointer-events-none opacity-50')} aria-disabled={total === 0}>
                <Play className="size-4" aria-hidden />
                {total === 0 ? 'Bugünlük kart kalmadı' : 'Çalışmaya başla'}
              </Link>
            </div>
          </>
        )}
      </Card>

      <Card>
        <CardHeader icon={Gauge} title="Gidişat" description="Son 30 gün; öğrenilmiş kartlarda “Tekrar” dışındaki her cevap hatırlamadır." />
        <div className="space-y-4 px-5 pb-5">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat icon={Flame} value={`${stats.streak}`} label="gün üst üste" />
            <Stat icon={Gauge} value={stats.recall === null ? '—' : percent(Math.round(stats.recall * 100), 100)} label="hatırlama" />
            <Stat icon={Layers} value={`${stats.todayAnswers}`} label="bugün cevap" />
          </div>
          <div>
            <div className="flex h-16 items-end gap-1" role="img" aria-label="Son 14 günde gün gün cevap sayısı">
              {stats.days.map((day) => (
                <div
                  key={day.day}
                  title={`${formatDayShort(day.day)}: ${day.tally.answers} cevap`}
                  className={cn('flex-1 rounded-t-sm', day.tally.answers > 0 ? 'bg-primary/70' : 'bg-border')}
                  style={{ height: `${Math.max(4, (day.tally.answers / maxDay) * 100)}%` }}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-fg-subtle">
              <span>{formatShortDate(stats.days[0]?.day ?? vm.today)}</span>
              <span>bugün</span>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-border pt-3">
            <p className="min-w-0 flex-1 text-[13px] text-fg-muted">Günde en çok yeni kart</p>
            <IconButton icon={Minus} size="sm" label="5 azalt" disabled={vm.newPerDay <= 0} onClick={() => vm.setNewPerDay(Math.max(0, vm.newPerDay - 5))} />
            <span className="w-8 text-center text-sm font-semibold tabular-nums">{vm.newPerDay}</span>
            <IconButton icon={Plus} size="sm" label="5 artır" disabled={vm.newPerDay >= 200} onClick={() => vm.setNewPerDay(Math.min(200, vm.newPerDay + 5))} />
          </div>
          <MistakeCardsSetting vm={vm} />
        </div>
      </Card>

      {vm.boosts.map((boost) => (
        <Callout
          key={boost.examId}
          tone="warning"
          className="lg:col-span-2"
          title={`${boost.title} · ${formatShortDate(boost.examDate)}`}
          actions={
            <Link to={cardReviewPath({ exam: boost.examId })} className={buttonStyles({ size: 'sm', variant: 'secondary' })}>
              <CalendarClock className="size-4" aria-hidden />
              Bu sınavın kartları
            </Link>
          }
        >
          Sınava bir haftadan az kaldı: konularının kartlarından o güne kadar unutulacak olanlar bugünün sırasına alındı.
        </Callout>
      ))}
    </div>
  );
}

/** "Otomatik kart": on or off, and the cards the mistake book made so far, deletable at once. */
function MistakeCardsSetting({ vm }: { vm: CardsPageModel }) {
  const { mistakes } = vm;
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p id="mistake-cards-label" className="text-[13px] text-fg">
            Otomatik kart
          </p>
          <p className="text-xs text-fg-subtle">
            {mistakes.enabled
              ? 'Açık: hata defterinde “Doğrusu” yazılmış somut maddeler yapay zekâyla tuzak ya da sınır koşulu kartına dönüşür (“integralde zorlandım” gibi belirsiz maddeler kart olmaz); mini sınavda yanlış yaptığın her soru, sayıları değişmiş şıksız ikiz soru olur.'
              : 'Kapalı: kartlar yalnızca sen istediğinde oluşur — elle, hata defterinde “Karta çevir” ile, sınav sonundaki “Yanlışları karta çevir” ile ya da asistandan isteyerek.'}
          </p>
        </div>
        <Switch
          checked={mistakes.enabled ?? false}
          onChange={mistakes.setEnabled}
          labelledBy="mistake-cards-label"
          disabled={mistakes.enabled === null || mistakes.saving}
        />
      </div>
      {mistakes.count > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted px-3 py-2">
          <p className="min-w-0 flex-1 text-xs text-fg-muted">
            Hata defterinden gelmiş <span className="font-semibold text-fg tabular-nums">{mistakes.count}</span> kart var.
          </p>
          <Button size="sm" variant="danger-soft" icon={Trash2} loading={mistakes.removing} onClick={() => void mistakes.removeAll()}>
            Hepsini sil
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Count({ tone, value, label }: { tone: string; value: number; label: string }) {
  return (
    <span className="text-fg-muted">
      <span className={cn('font-semibold tabular-nums', tone)}>{value}</span> {label}
    </span>
  );
}

function Stat({ icon: Icon, value, label }: { icon: typeof Flame; value: string; label: string }) {
  return (
    <div className="rounded-lg bg-surface-muted px-2 py-2.5">
      <Icon className="mx-auto mb-1 size-4 text-fg-muted" aria-hidden />
      <p className="text-lg font-semibold text-fg tabular-nums">{value}</p>
      <p className="text-[11px] text-fg-muted">{label}</p>
    </div>
  );
}
