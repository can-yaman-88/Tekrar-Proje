import {
  SCHEDULE_KIND_LABELS,
  sessionMinutes,
  sessionTitle,
  type ClassSession,
  type ClassSessionException,
} from '@entities/class-session';
import { courseAccent } from '@entities/course';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Badge, Button } from '@shared/ui';
import { CalendarOff, Eye, EyeOff, FlaskConical, Trash2, X } from 'lucide-react';
import { useState } from 'react';

export interface ClassSessionRowProps {
  session: ClassSession;
  exceptions?: readonly ClassSessionException[];
  onToggleAttend?: (session: ClassSession) => void;
  onAddException?: (sessionId: string, exceptionDate: string, note?: string | null) => void;
  onRemoveException?: (exceptionId: string) => void;
  onRemove: (sessionId: string) => void;
  removeDisabled?: boolean;
  busy?: boolean;
}

/** One timetable row: title/course, hours, kind, attend toggle, validity, exceptions, remove. */
export function ClassSessionRow({
  session,
  exceptions = [],
  onToggleAttend,
  onAddException,
  onRemoveException,
  onRemove,
  removeDisabled = false,
  busy = false,
}: ClassSessionRowProps) {
  const [showExcForm, setShowExcForm] = useState(false);
  const [excDate, setExcDate] = useState('');
  const [excNote, setExcNote] = useState('');

  const label = sessionTitle(session);
  const kindLabel = SCHEDULE_KIND_LABELS[session.kind];
  const validityText =
    session.validFrom || session.validUntil
      ? `${session.validFrom ?? '…'} – ${session.validUntil ?? '…'}`
      : null;

  return (
    <li
      className={cn(
        'space-y-2 rounded-lg border border-border bg-surface px-3 py-2.5',
        !session.attend && 'opacity-70',
      )}
      style={
        session.course
          ? { borderInlineStartColor: courseAccent(session.course), borderInlineStartWidth: 3 }
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">
            {label}
            {session.isLab ? (
              <span className="ml-2 inline-flex items-center gap-1 align-middle text-[12px] font-normal text-fg-muted">
                <FlaskConical className="size-3" aria-hidden /> Lab
              </span>
            ) : null}
          </p>
          <p className="text-[13px] text-fg-muted">
            {session.startTime}–{session.endTime} · {formatMinutes(sessionMinutes(session))}
            {session.location ? ` · ${session.location}` : ''}
            {validityText ? ` · ${validityText}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={session.kind === 'lab' ? 'warning' : 'neutral'}>{kindLabel}</Badge>
          {!session.attend ? <Badge tone="neutral">Katılmıyorum</Badge> : null}
          {onToggleAttend ? (
            <Button
              variant="ghost"
              size="sm"
              icon={session.attend ? EyeOff : Eye}
              disabled={busy}
              onClick={() => onToggleAttend(session)}
              title={session.attend ? 'Katılmıyorum yap (kapasiteden düşmesin)' : 'Katılıyorum yap'}
            >
              {session.attend ? 'Atla' : 'Katıl'}
            </Button>
          ) : null}
          {onAddException ? (
            <Button
              variant="ghost"
              size="sm"
              icon={CalendarOff}
              disabled={busy}
              onClick={() => setShowExcForm((open) => !open)}
            >
              İstisna
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon={Trash2}
            aria-label={`${label} ${session.startTime} bloğunu sil`}
            disabled={removeDisabled}
            onClick={() => onRemove(session.id)}
          >
            Sil
          </Button>
        </div>
      </div>

      {exceptions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] font-medium text-fg-subtle">İptal günleri:</span>
          {exceptions.map((ex) => (
            <span
              key={ex.id}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-muted px-2 py-0.5 text-[11px] text-fg-muted"
            >
              {ex.exceptionDate}
              {ex.note ? ` (${ex.note})` : ''}
              {onRemoveException ? (
                <button
                  type="button"
                  aria-label={`${ex.exceptionDate} istisnasını kaldır`}
                  disabled={busy}
                  onClick={() => onRemoveException(ex.id)}
                  className="text-fg-subtle hover:text-danger"
                >
                  <X className="size-3" aria-hidden />
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {showExcForm && onAddException ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted/70 p-2.5">
          <input
            type="date"
            aria-label="İptal tarihi"
            value={excDate}
            onChange={(event) => setExcDate(event.target.value)}
            className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-fg"
          />
          <input
            type="text"
            aria-label="İstisna notu"
            placeholder="Not (örn. Resmi tatil)"
            maxLength={200}
            value={excNote}
            onChange={(event) => setExcNote(event.target.value)}
            className="h-8 min-w-[140px] flex-1 rounded-md border border-border bg-surface px-2 text-xs text-fg"
          />
          <Button
            size="sm"
            disabled={!excDate || busy}
            onClick={() => {
              if (!excDate) return;
              onAddException(session.id, excDate, excNote.trim() || null);
              setExcDate('');
              setExcNote('');
              setShowExcForm(false);
            }}
          >
            Bu günü iptal et
          </Button>
        </div>
      ) : null}
    </li>
  );
}
