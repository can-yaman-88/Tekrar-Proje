import { Switch } from '@shared/ui';
import { useId } from 'react';
import type { LmsInboxController } from '../model/useLmsInbox';

/** "Yoklamaları göster": the lessons' attendance sessions in the radar, or not (the default). */
export function LmsAttendanceSwitch({ inbox }: { inbox: LmsInboxController }) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <p id={labelId} className="text-sm font-medium text-fg">
          Yoklamaları göster
        </p>
        <p id={hintId} className="text-[13px] text-fg-muted">
          {inbox.showAttendance
            ? 'Moodle her ders oturumu için bir yoklama kaydı açar; açıkken bunlar da radara düşer.'
            : 'Kapalı: derslerin yoklama kayıtları radara düşmez.'}
          {!inbox.showAttendance && inbox.hiddenAttendance > 0 ? ` (${inbox.hiddenAttendance} yoklama gizlendi.)` : ''}
        </p>
      </div>
      <Switch
        checked={inbox.showAttendance}
        onChange={inbox.setShowAttendance}
        labelledBy={labelId}
        disabled={inbox.savingAttendance}
        className="mt-0.5"
      />
    </div>
  );
}
