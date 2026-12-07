import { DEFAULT_DAY_WINDOW_END, DEFAULT_DAY_WINDOW_START } from '@domain/schedule';
import {
  useClassSchedule,
  useClassSessionExceptions,
  type ClassSessionException,
} from '@entities/class-session';
import { useProfile, useSetDayWindow } from '@entities/profile';
import { ClassSessionRow, useScheduleDays, type ScheduleEditorController } from '@features/class-schedule';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Card, CardHeader, EmptyState, Skeleton, TextField } from '@shared/ui';
import { CalendarDays, Clock } from 'lucide-react';
import { useMemo, useState } from 'react';

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface ClassScheduleCardProps {
  editor: ScheduleEditorController;
}

/** The week's timetable (with kind, attend, validity, exceptions) plus active day window setting. */
export function ClassScheduleCard({ editor }: ClassScheduleCardProps) {
  const today = useToday();
  const schedule = useClassSchedule();
  const exceptions = useClassSessionExceptions(today);
  const days = useScheduleDays(schedule.data);
  const profile = useProfile();
  const setDayWindow = useSetDayWindow();

  const [draftStart, setDraftStart] = useState<string | null>(null);
  const [draftEnd, setDraftEnd] = useState<string | null>(null);
  const windowStart = draftStart ?? profile.data?.dayWindowStart ?? DEFAULT_DAY_WINDOW_START;
  const windowEnd = draftEnd ?? profile.data?.dayWindowEnd ?? DEFAULT_DAY_WINDOW_END;
  const windowMissing = profile.isSuccess && profile.data.dayWindowStart === undefined;

  const exceptionsBySession = useMemo(() => {
    const map = new Map<string, ClassSessionException[]>();
    for (const ex of exceptions.data ?? []) {
      if (!ex.cancelled) continue;
      const list = map.get(ex.sessionId) ?? [];
      list.push(ex);
      map.set(ex.sessionId, list);
    }
    return map;
  }, [exceptions.data]);

  const saveWindow = () => {
    if (!HHMM_RE.test(windowStart) || !HHMM_RE.test(windowEnd)) {
      showToast('Saatler 24 saatlik SS:DD biçiminde olmalı (örn. 08:00 ve 02:30).', 'danger');
      return;
    }
    setDayWindow.mutate(
      { start: windowStart, end: windowEnd },
      {
        onSuccess: () => {
          setDraftStart(null);
          setDraftEnd(null);
          showToast(`Gün penceresi güncellendi: ${windowStart}–${windowEnd}.`, 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <Card>
      <CardHeader
        icon={CalendarDays}
        title="Sabit program ve gün penceresi"
        description="Katıldığın bloklar günlük kapasiteden ve boş aralıklardan düşer; katılmadığın bloklar ya da tek günlük iptal istisnaları günü meşgul saymaz."
      />
      <div className="space-y-5 px-5 pb-5">
        <div className="space-y-2.5 rounded-xl border border-border bg-surface-muted/50 p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-fg">
            <Clock className="size-3.5 text-primary" aria-hidden />
            Aktif gün penceresi (boş aralık hesabı)
          </div>
          <p className="text-xs text-fg-muted">
            {windowMissing
              ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
              : 'Varsayılan 08:00–22:00. Gece yarısını aşan bitiş saatleri (ör. 02:30) ertesi geceye taşarak desteklenir.'}
          </p>
          <div className="flex flex-wrap items-end gap-2.5">
            <TextField
              label="Başlangıç"
              placeholder="08:00"
              value={windowStart}
              disabled={profile.isPending || windowMissing || setDayWindow.isPending}
              onChange={(event) => setDraftStart(event.target.value)}
              className="w-28"
            />
            <TextField
              label="Bitiş"
              placeholder="22:00"
              value={windowEnd}
              disabled={profile.isPending || windowMissing || setDayWindow.isPending}
              onChange={(event) => setDraftEnd(event.target.value)}
              className="w-28"
            />
            <Button
              size="sm"
              type="button"
              disabled={profile.isPending || windowMissing}
              loading={setDayWindow.isPending}
              onClick={saveWindow}
            >
              Pencereyi kaydet
            </Button>
          </div>
        </div>

        {schedule.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : days.every((day) => day.sessions.length === 0) ? (
          <EmptyState icon={CalendarDays} title="Program boş" message="Yukarıdan ilk dersini ya da sabit bloğunu ekle." className="py-6" />
        ) : (
          days
            .filter((day) => day.sessions.length > 0)
            .map((day) => (
              <section key={day.weekday} aria-label={day.label} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-sm font-semibold text-fg">{day.label}</h3>
                  {day.totalLabel ? <p className="text-[13px] text-fg-muted">{day.totalLabel}</p> : null}
                </div>
                <ul className="space-y-1.5">
                  {day.sessions.map((session) => (
                    <ClassSessionRow
                      key={session.id}
                      session={session}
                      exceptions={exceptionsBySession.get(session.id) ?? []}
                      onToggleAttend={editor.onToggleAttend}
                      onAddException={editor.onAddException}
                      onRemoveException={editor.onRemoveException}
                      onRemove={editor.onRemove}
                      removeDisabled={editor.isRemoving}
                      busy={editor.isTogglingAttend || editor.isUpdatingException}
                    />
                  ))}
                </ul>
              </section>
            ))
        )}
      </div>
    </Card>
  );
}
