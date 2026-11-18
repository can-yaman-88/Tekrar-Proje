import type { CheckinChangeKind, DailyCheckinResponse } from '@contracts/daily-checkin.contract';
import { cn } from '@shared/lib/cn';
import { formatRelativeDay, formatShortDate, todayLocal } from '@shared/lib/date';
import { Button, Card, CardHeader } from '@shared/ui';
import {
  ArrowRightCircle,
  BellRing,
  CalendarDays,
  CalendarPlus,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CirclePlus,
  FileCheck2,
  MessageCircleQuestion,
  Pencil,
  RefreshCcw,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildReminderCalendar, reminderInstant } from '../domain/calendar';
import { splitChanges } from '../domain/result';
import { CheckInStruggles } from './CheckInStruggles';

const KIND_ICON: Record<CheckinChangeKind, { icon: LucideIcon; tone: string }> = {
  done: { icon: CircleCheck, tone: 'text-success' },
  progress: { icon: TrendingUp, tone: 'text-primary' },
  struggle: { icon: CircleAlert, tone: 'text-warning' },
  added: { icon: CirclePlus, tone: 'text-primary' },
  removed: { icon: CircleMinus, tone: 'text-danger' },
  moved: { icon: ArrowRightCircle, tone: 'text-primary' },
  edited: { icon: Pencil, tone: 'text-fg-muted' },
  calendar: { icon: CalendarDays, tone: 'text-primary' },
  warning: { icon: TriangleAlert, tone: 'text-warning' },
};

function downloadCalendar(result: DailyCheckinResponse, reminders: DailyCheckinResponse['reminders']) {
  const ics = buildReminderCalendar(
    reminders.map((reminder, index) => ({ ...reminder, uid: `${result.dailyLogId}-${index}@tekrar` })),
  );
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'tekrar-hatirlatmalar.ics';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export interface CheckInResultProps {
  result: DailyCheckinResponse;
  onDone: () => void;
  onWriteAnother: () => void;
  onOpenHistory: () => void;
}

/**
 * "Ne anladım": every change the report was read as, one line each — counts
 * cannot show a misread, the list can — then what could not be done, the
 * answers to its questions, and where its files went.
 */
export function CheckInResult({ result, onDone, onWriteAnother, onOpenHistory }: CheckInResultProps) {
  const lines = useMemo(() => splitChanges(result.changes), [result.changes]);
  const today = todayLocal();
  // Read once, when the answer arrives: which reminders are still ahead.
  const [shownAt] = useState(() => Date.now());
  const upcoming = result.reminders.filter((reminder) => reminderInstant(reminder).getTime() > shownAt);
  const past = result.reminders.length - upcoming.length;
  // A day being emptied is the loudest of the three, then a removal, then reviews.
  const stats = [
    { label: 'görev güncellendi', value: result.updatedTaskIds.length },
    { label: 'görev eklendi', value: result.createdTaskIds.length },
    ...(result.movedTaskIds.length > 0
      ? [{ label: 'görev başka güne alındı', value: result.movedTaskIds.length }]
      : result.removedTaskIds.length > 0
        ? [{ label: 'görev kaldırıldı', value: result.removedTaskIds.length }]
        : [{ label: 'konu tekrarı', value: result.reviewedTopicIds.length }]),
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-5">
        <Card>
          <div className="space-y-1 px-5 py-4">
            <p className="text-xs font-medium text-fg-muted">Günün özeti</p>
            <p className="text-[17px] leading-snug font-medium text-fg">{result.summary}</p>
            {result.coveredDates.length > 1 ? (
              <p className="text-[13px] text-fg-muted">
                Kapsadığı günler: {result.coveredDates.map((date) => formatShortDate(date)).join(', ')}
              </p>
            ) : null}
          </div>
        </Card>

        {lines.done.length > 0 ? (
          <Card>
            <CardHeader
              title="Ne anladım"
              description="Yanlış anladıysam Geçmiş → Değerlendirmeler’den geri alabilirsin."
            />
            <ul className="space-y-2 border-t border-border px-5 py-4">
              {lines.done.map((change, index) => {
                const { icon: Icon, tone } = KIND_ICON[change.kind];
                return (
                  <li key={`${index}-${change.text}`} className="flex items-start gap-2.5 text-sm text-fg">
                    <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-hidden />
                    <span>{change.text}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}

        <CheckInStruggles struggles={result.struggles ?? []} />

        {lines.warnings.length > 0 ? (
          <Card className="border-warning/40">
            <CardHeader icon={TriangleAlert} title="İstediğin gibi yapamadıklarım" />
            <ul className="space-y-1.5 border-t border-border px-5 py-4">
              {lines.warnings.map((change, index) => (
                <li key={`${index}-${change.text}`} className="text-sm text-fg-muted">
                  • {change.text}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {result.answers.map((answer) => (
          <Card key={answer.question}>
            <CardHeader icon={MessageCircleQuestion} title={answer.question} />
            <ul className="space-y-1 border-t border-border px-5 py-4">
              {answer.lines.map((line, index) => (
                <li key={`${index}-${line}`} className={cn('text-sm', index === 0 ? 'text-fg' : 'text-fg-muted')}>
                  {line}
                </li>
              ))}
            </ul>
          </Card>
        ))}

        {lines.files.length > 0 || result.attachmentNotes.length > 0 ? (
          <Card>
            <CardHeader icon={FileCheck2} title="Dosyalar" description="Raporla gönderdiğin dosyalar ait oldukları yere kopyalandı." />
            <ul className="space-y-1.5 border-t border-border px-5 py-4">
              {lines.files.map((change, index) => (
                <li key={`${index}-${change.text}`} className="text-sm text-fg">
                  {change.text}
                </li>
              ))}
              {result.attachmentNotes.map((note) => (
                <li key={note} className="text-sm text-warning">
                  • {note}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {result.unmatchedMentions.length > 0 ? (
          <Card>
            <CardHeader title="Bunları bir göreve bağlayamadım" />
            <ul className="space-y-1 border-t border-border px-5 py-4">
              {result.unmatchedMentions.map((mention) => (
                <li key={mention} className="text-sm text-fg-muted">
                  • {mention}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>

      <aside className="space-y-5">
        <div className="grid grid-cols-3 gap-2">
          {stats.map((stat) => (
            <Card key={stat.label} className="px-2 py-3 text-center">
              <p className="text-2xl font-semibold text-fg tabular-nums">{stat.value}</p>
              <p className="text-[11px] leading-tight text-fg-muted">{stat.label}</p>
            </Card>
          ))}
        </div>

        {result.scheduledReviews.length > 0 ? (
          <Card>
            <CardHeader icon={RefreshCcw} title="Tekrar takvimine yazıldı" />
            <ul className="space-y-2 border-t border-border px-5 py-4">
              {result.scheduledReviews.map((review) => (
                <li key={review.topicId} className="text-sm">
                  <p className="text-fg">{review.topicTitle || 'Konu'}</p>
                  <p className="text-xs text-fg-muted">
                    {formatShortDate(review.nextReviewOn)} · {formatRelativeDay(review.nextReviewOn, today)}
                    {review.early ? ' (erken tekrar: aralık korunur)' : ` (${review.intervalDays} gün)`}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {result.reminders.length > 0 ? (
          <Card>
            <CardHeader
              icon={BellRing}
              title="Hatırlatmalar"
              description="Tarayıcı kapalıyken çalamaz; takvimine ekle, zamanı gelince takvimin hatırlatsın."
            />
            <div className="space-y-3 border-t border-border px-5 py-4">
              <ul className="space-y-1.5">
                {result.reminders.map((reminder) => (
                  <li key={`${reminder.date}-${reminder.time}-${reminder.text}`} className="text-sm">
                    <span className="font-medium text-fg">
                      {formatShortDate(reminder.date)} {reminder.time}
                    </span>{' '}
                    <span className="text-fg-muted">— {reminder.text}</span>
                  </li>
                ))}
              </ul>
              {upcoming.length > 0 ? (
                <Button size="sm" variant="secondary" icon={CalendarPlus} onClick={() => downloadCalendar(result, upcoming)}>
                  Takvime ekle (.ics)
                </Button>
              ) : null}
              {past > 0 ? <p className="text-xs text-fg-muted">{past} hatırlatmanın saati geçmiş.</p> : null}
            </div>
          </Card>
        ) : null}

        {result.mistakesRecorded > 0 ? (
          <p className="rounded-xl bg-warning-muted px-4 py-3 text-[13px] text-fg">
            {result.mistakesRecorded} madde hata defterine eklendi; o konunun görevini açtığında karşına çıkacak.
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <Button onClick={onDone}>Görevlere dön</Button>
          <Button variant="secondary" onClick={onWriteAnother}>
            Bir şey daha yaz
          </Button>
          <Button variant="ghost" onClick={onOpenHistory}>
            Değerlendirme geçmişi
          </Button>
        </div>
      </aside>
    </div>
  );
}
