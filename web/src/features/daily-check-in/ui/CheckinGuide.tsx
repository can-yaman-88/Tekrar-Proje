import { Dialog } from '@shared/ui';
import { CornerDownLeft } from 'lucide-react';
import { useStudyStyle } from '@entities/profile';
import { examplesOf } from '../domain/examples';

export interface CheckinGuideProps {
  open: boolean;
  onClose: () => void;
  /** Puts an example into the report. */
  onUse: (line: string) => void;
}

/**
 * "Neler yazabilirim?" — everything the report understands, grouped by the
 * kind of day it comes from. Any line can be clicked into the report.
 */
export function CheckinGuide({ open, onClose, onUse }: CheckinGuideProps) {
  const examples = examplesOf(useStudyStyle());
  return (
    <Dialog
      open={open}
      onClose={onClose}
      placement="right"
      title="Neler yazabilirim?"
      description="Bir arkadaşına anlatır gibi yaz; aşağıdakilerin hepsi anlaşılır. Bir satıra tıklayınca raporuna eklenir."
    >
      <div className="space-y-3">
        {examples.map((group) => (
          <section key={group.title} className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">{group.title}</h3>
            <ul className="space-y-1">
              {group.lines.map((line) => (
                <li key={line}>
                  <button
                    type="button"
                    onClick={() => onUse(line)}
                    className="group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-fg hover:bg-surface-hover"
                  >
                    <span className="min-w-0 flex-1">“{line}”</span>
                    <CornerDownLeft
                      className="size-3.5 shrink-0 text-fg-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                      aria-hidden
                    />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
