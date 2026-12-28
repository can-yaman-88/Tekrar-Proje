import type { CheckinAnswer, CheckinChange, CheckinChangeKind } from '@contracts/daily-checkin.contract';
import { cn } from '@shared/lib/cn';
import { Card, CardHeader } from '@shared/ui';
import {
  ArrowRightCircle,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CirclePlus,
  FileCheck2,
  MessageCircleQuestion,
  Pencil,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';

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

/** What the report was read as, one line per change; nothing when it changed nothing. */
export function ChangeList({ title, description, changes }: { title: string; description: string; changes: readonly CheckinChange[] }) {
  if (changes.length === 0) return null;
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <ul className="space-y-2 border-t border-border px-4 py-4">
        {changes.map((change, index) => {
          const { icon: Icon, tone } = KIND_ICON[change.kind];
          return (
            <li key={`${index}-${change.text}`} className="flex items-start gap-3 text-sm text-fg">
              <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-hidden />
              <span className="min-w-0 break-words">{change.text}</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export interface CheckInNotesProps {
  warnings: readonly CheckinChange[];
  answers: readonly CheckinAnswer[];
  files: readonly CheckinChange[];
  attachmentNotes: readonly string[];
  unmatchedMentions: readonly string[];
  /** What happened, or will happen, to the report's files. */
  filesDescription: string;
}

/** Beside the changes: what could not be done, the answers to the report's questions, and where its files go. */
export function CheckInNotes({ warnings, answers, files, attachmentNotes, unmatchedMentions, filesDescription }: CheckInNotesProps) {
  return (
    <>
      {warnings.length > 0 ? (
        <Card className="border-warning/40">
          <CardHeader icon={TriangleAlert} title="İstediğin gibi yapamadıklarım" />
          <ul className="space-y-2 border-t border-border px-4 py-4">
            {warnings.map((change, index) => (
              <li key={`${index}-${change.text}`} className="text-sm text-fg-muted">
                • {change.text}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {answers.map((answer) => (
        <Card key={answer.question}>
          <CardHeader icon={MessageCircleQuestion} title={answer.question} />
          <ul className="space-y-1 border-t border-border px-4 py-4">
            {answer.lines.map((line, index) => (
              <li key={`${index}-${line}`} className={cn('text-sm', index === 0 ? 'text-fg' : 'text-fg-muted')}>
                {line}
              </li>
            ))}
          </ul>
        </Card>
      ))}

      {files.length > 0 || attachmentNotes.length > 0 ? (
        <Card>
          <CardHeader icon={FileCheck2} title="Dosyalar" description={filesDescription} />
          <ul className="space-y-2 border-t border-border px-4 py-4">
            {files.map((change, index) => (
              <li key={`${index}-${change.text}`} className="text-sm text-fg">
                {change.text}
              </li>
            ))}
            {attachmentNotes.map((note) => (
              <li key={note} className="text-sm text-warning">
                • {note}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {unmatchedMentions.length > 0 ? (
        <Card>
          <CardHeader title="Bunları bir göreve bağlayamadım" />
          <ul className="space-y-1 border-t border-border px-4 py-4">
            {unmatchedMentions.map((mention) => (
              <li key={mention} className="text-sm text-fg-muted">
                • {mention}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
