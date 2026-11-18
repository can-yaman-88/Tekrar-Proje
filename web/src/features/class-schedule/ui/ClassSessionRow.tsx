import { sessionMinutes, type ClassSession } from '@entities/class-session';
import { courseAccent } from '@entities/course';
import { Badge, Button } from '@shared/ui';
import { formatMinutes } from '@shared/lib/date';
import { FlaskConical, Trash2 } from 'lucide-react';

export interface ClassSessionRowProps {
  session: ClassSession;
  onRemove: (sessionId: string) => void;
  removeDisabled?: boolean;
}

/** One timetable row: course, hours, lab mark, place, remove. */
export function ClassSessionRow({ session, onRemove, removeDisabled = false }: ClassSessionRowProps) {
  return (
    <li
      className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5"
      style={{ borderInlineStartColor: courseAccent(session.course), borderInlineStartWidth: 3 }}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">
          {session.course.code ?? session.course.name}
          {session.isLab ? (
            <span className="ml-2 inline-flex items-center gap-1 align-middle text-[12px] font-normal text-fg-muted">
              <FlaskConical className="size-3" aria-hidden /> Lab
            </span>
          ) : null}
        </p>
        <p className="text-[13px] text-fg-muted">
          {session.startTime}–{session.endTime} · {formatMinutes(sessionMinutes(session))}
          {session.location ? ` · ${session.location}` : ''}
        </p>
      </div>
      <Badge tone={session.isLab ? 'warning' : 'neutral'}>{session.isLab ? 'Lab' : 'Ders'}</Badge>
      <Button
        variant="ghost"
        size="sm"
        icon={Trash2}
        aria-label={`${session.course.name} ${session.startTime} dersini sil`}
        disabled={removeDisabled}
        onClick={() => onRemove(session.id)}
      >
        Sil
      </Button>
    </li>
  );
}
