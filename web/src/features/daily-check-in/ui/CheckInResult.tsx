import type { DailyCheckinResponse } from '@contracts/daily-checkin.contract';
import { APP_SLUG } from '@domain/app-name';
import { formatRelativeDay, formatShortDate, todayLocal } from '@shared/lib/date';
import { Button, Card, CardHeader } from '@shared/ui';
import { BellRing, CalendarPlus, RefreshCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildReminderCalendar, reminderInstant } from '../domain/calendar';
import { splitChanges } from '../domain/result';
import { ChangeList, CheckInNotes } from './CheckInCards';
import { CheckInStruggles } from './CheckInStruggles';

function downloadCalendar(result: DailyCheckinResponse, reminders: DailyCheckinResponse['reminders']) {
  const ics = buildReminderCalendar(
    reminders.map((reminder, index) => ({ ...reminder, uid: `${result.dailyLogId}-${index}@tekrar` })),
  );
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${APP_SLUG}-hatirlatmalar.ics`;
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
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-3">
        <Card>
          <div className="space-y-1 px-4 py-4">
            <p className="text-xs font-medium text-fg-muted">Günün özeti</p>
            <p className="text-lg leading-snug font-medium text-fg">{result.summary}</p>
            {result.coveredDates.length > 1 ? (
              <p className="text-xs text-fg-muted">
                Kapsadığı günler: {result.coveredDates.map((date) => formatShortDate(date)).join(', ')}
              </p>
            ) : null}
          </div>
        </Card>

        <ChangeList
          title="Ne anladım"
          description="Yanlış anladıysam Geçmiş → Değerlendirmeler’den geri alabilirsin."
          changes={lines.done}
        />

        <CheckInStruggles struggles={result.struggles ?? []} />

        <CheckInNotes
          warnings={lines.warnings}
          answers={result.answers}
          files={lines.files}
          attachmentNotes={result.attachmentNotes}
          unmatchedMentions={result.unmatchedMentions}
          filesDescription="Raporla gönderdiğin dosyalar ait oldukları yere kopyalandı."
        />
      </div>

      <aside className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          {stats.map((stat) => (
            <Card key={stat.label} className="px-2 py-3 text-center">
              <p className="text-2xl font-semibold text-fg tabular-nums">{stat.value}</p>
              <p className="text-xs leading-tight text-fg-muted">{stat.label}</p>
            </Card>
          ))}
        </div>

        {result.scheduledReviews.length > 0 ? (
          <Card>
            <CardHeader icon={RefreshCcw} title="Tekrar takvimine yazıldı" />
            <ul className="space-y-2 border-t border-border px-4 py-4">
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
            <div className="space-y-3 border-t border-border px-4 py-4">
              <ul className="space-y-2">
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
          <p className="rounded-xl bg-warning-muted px-4 py-3 text-xs text-fg">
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
