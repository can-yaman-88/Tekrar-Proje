import type { LmsCourse, LmsSource } from '@contracts/lms.contract';
import { useDisconnectLms, useLmsCourses } from '@entities/lms';
import { useHiddenModules } from '@entities/profile';
// The Moodle app's key (@features/lms-connect) is hidden for now: schools such as
// Özyeğin refuse it from outside servers. The calendar link works there.
import { LmsCalendarPanel } from '@features/lms-calendar-connect';
import { LmsCourseMap } from '@features/lms-course-map';
import { LmsAttendanceSwitch, LmsInboxList, useLmsInbox } from '@features/lms-inbox';
import { GmailRadarPanel, useGmailRadar } from '@features/mas-radar';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Menu, MenuItem, Page, Skeleton } from '@shared/ui';
import { CalendarDays, GraduationCap, MoreHorizontal, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { useState } from 'react';

const ago = (iso: string | null): string => {
  if (!iso) return 'henüz taranmadı';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes <= 1 ? 'az önce tarandı' : `${minutes} dk önce tarandı`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} sa önce tarandı`;
  return `${Math.round(hours / 24)} gün önce tarandı`;
};

/**
 * Radar — what comes in from outside, in one place: the school (Moodle's
 * deadlines and exam dates through its calendar link — or, through the app's
 * key, its assignments and announcements too — as suggestions for the plan)
 * and Gmail (mails that wait for a reply, read-only).
 */
export function RadarPage() {
  const hidden = useHiddenModules();
  if (hidden.includes('gmail_radar')) {
    return (
      <Page title="Radar" description="Okulundan gelenler. Hiçbir şey sen onaylamadan planına girmez." width="narrow">
        <SchoolRadar />
      </Page>
    );
  }
  return (
    <Page title="Radar" description="Okulundan ve Gmail'inden gelenler tek yerde. Hiçbir şey sen onaylamadan planına girmez." width="wide">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SchoolRadar />
        <div className="min-w-0">
          <GmailRadar />
        </div>
      </div>
    </Page>
  );
}

function GmailRadar() {
  return <GmailRadarPanel radar={useGmailRadar()} />;
}

/** Ders eşleştirme, open until the first course is matched. */
function CourseMapSection({ lmsCourses, source }: { lmsCourses: LmsCourse[]; source: LmsSource }) {
  const courses = useLmsCourses();
  const [open, setOpen] = useState<boolean | null>(null);
  const matched = (courses.data ?? []).filter((course) => course.lmsCourseId !== null).length;
  return (
    <details
      className="rounded-xl border border-border px-3.5 py-2.5"
      open={open ?? (courses.isSuccess && matched === 0)}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-medium text-fg">
        Ders eşleştirme {courses.isSuccess ? <span className="font-normal text-fg-subtle">· {matched} ders</span> : null}
      </summary>
      <div className="mt-3 space-y-2">
        <LmsCourseMap lmsCourses={lmsCourses} source={source} />
        {matched === 0 ? <p className="text-[13px] text-fg-subtle">Eşleştirmeyi bitirince yukarıdan "Tara"ya bas.</p> : null}
      </div>
    </details>
  );
}

function SchoolRadar() {
  const inbox = useLmsInbox();
  const disconnect = useDisconnectLms();
  const [reconnecting, setReconnecting] = useState(false);
  const link = inbox.link;
  const calendar = link?.source !== 'app';

  const header = (
    <header className="flex flex-wrap items-center gap-2.5 border-b border-border px-4 py-3">
      <GraduationCap className="size-[18px] text-primary" aria-hidden />
      <h2 id="school-radar-title" className="text-sm font-semibold text-fg">
        Okul radarı <span className="font-normal text-fg-subtle">· {calendar ? 'Moodle takvimi' : 'Moodle'}</span>
      </h2>
      {inbox.connected && inbox.inbox.length > 0 ? <Badge tone="primary">{inbox.inbox.length} bekliyor</Badge> : null}
      {inbox.connected ? (
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="secondary" icon={RefreshCw} loading={inbox.syncing} onClick={inbox.runSync}>
            Tara
          </Button>
          <Menu
            label="Moodle bağlantısı"
            trigger={(props) => (
              <button {...props} aria-label="Moodle bağlantısı" className="grid size-8 place-items-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg">
                <MoreHorizontal className="size-4" aria-hidden />
              </button>
            )}
          >
            <MenuItem icon={CalendarDays} onSelect={() => setReconnecting(true)}>
              {calendar ? 'Takvim bağlantısını yenile' : 'Takvimle bağlan'}
            </MenuItem>
            <MenuItem
              icon={Unplug}
              onSelect={async () => {
                const ok = await confirmAction({
                  title: 'Moodle bağlantısı kesilsin mi?',
                  message: `${calendar ? 'Takvim bağlantısı' : 'Anahtar'} kasadan silinir. Yeni güncellemeler gelmez; ders eşleştirmeleri kalır, yeniden bağlanınca kaldığın yerden devam eder.`,
                  confirmLabel: 'Bağlantıyı kes',
                  tone: 'danger',
                });
                if (!ok) return;
                disconnect.mutate(false, {
                  onSuccess: () => showToast(`Moodle bağlantısı kesildi; ${calendar ? 'takvim bağlantısı' : 'anahtar'} silindi.`, 'info'),
                  onError: (error) => showToast(describeError(error).message, 'danger'),
                });
              }}
            >
              Bağlantıyı kes
            </MenuItem>
          </Menu>
        </div>
      ) : null}
    </header>
  );

  let body;
  if (inbox.linkLoading) {
    body = <Skeleton className="h-32 w-full" />;
  } else if (inbox.linkError) {
    body = <Callout tone="danger" title="Okul radarı açılamadı">{describeError(inbox.linkError).message}</Callout>;
  } else if (!inbox.connected || reconnecting) {
    body = (
      <div className="space-y-4">
        {!inbox.connected ? (
          <div className="flex items-start gap-3">
            <CalendarDays className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <p className="text-sm text-fg-muted">
              Okulunun Moodle takvimini bağla: <strong className="text-fg">ödev teslim tarihleri</strong> ve{' '}
              <strong className="text-fg">sınavlar</strong> buraya ve Bugün ekranına öneri olarak düşer; onayladığında planına işlenir. Moodle'ın
              Google ya da Outlook takvimine verdiği bağlantıyı kullanır: şifre ya da uygulama anahtarı gerekmez.
            </p>
          </div>
        ) : null}
        {link?.lastSyncError && !inbox.connected ? <Callout tone="warning">{link.lastSyncError}</Callout> : null}
        <LmsCalendarPanel initialSite={link?.siteUrl ?? null} onConnected={() => setReconnecting(false)} />
        {reconnecting ? (
          <Button variant="ghost" size="sm" onClick={() => setReconnecting(false)}>
            Vazgeç
          </Button>
        ) : null}
      </div>
    );
  } else {
    body = (
      <div className="space-y-5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-subtle">
          <ShieldCheck className="size-3.5 text-success" aria-hidden />
          <span>
            {link?.siteName ?? link?.siteUrl}
            {link?.fullname ? ` · ${link.fullname}` : ''}
          </span>
          {calendar ? (
            <>
              <span aria-hidden>·</span>
              <span>takvim bağlantısı</span>
            </>
          ) : null}
          <span aria-hidden>·</span>
          <span>{ago(link?.lastSyncAt ?? null)}</span>
        </p>
        {link?.lastSyncError ? <Callout tone="warning">{link.lastSyncError}</Callout> : null}
        <CourseMapSection lmsCourses={link?.courses ?? []} source={link?.source ?? 'calendar'} />
        <LmsAttendanceSwitch inbox={inbox} />
        <LmsInboxList inbox={inbox} />
      </div>
    );
  }

  return (
    <section aria-labelledby="school-radar-title" className="neon-panel flex min-w-0 flex-col">
      {header}
      <div className="flex-1 p-4">{body}</div>
    </section>
  );
}
