import { RECOMMENDED_STYLE, STUDY_STYLE, STUDY_STYLES, type StudyStyle } from '@domain/study-style';
import { cn } from '@shared/lib/cn';
import { Badge } from '@shared/ui';
import { useId } from 'react';

export interface StudyStylePickerProps {
  value: StudyStyle | undefined;
  onPick: (style: StudyStyle) => void;
  disabled?: boolean;
}

/** The styles one under the other: name, what a topic goes through, whom it suits. Real radio buttons underneath. */
export function StudyStylePicker({ value, onPick, disabled = false }: StudyStylePickerProps) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Çalışma düzeni" className="space-y-2">
      {STUDY_STYLES.map((style) => {
        const { name: title, summary, suits } = STUDY_STYLE[style];
        const checked = style === value;
        return (
          <label
            key={style}
            className={cn(
              'flex items-start gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
              checked ? 'border-primary bg-primary-muted' : 'border-border bg-surface',
              disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
              !checked && !disabled && 'hover:border-border-strong',
            )}
          >
            <input
              type="radio"
              name={name}
              value={style}
              checked={checked}
              disabled={disabled}
              onChange={() => onPick(style)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                {title}
                {style === RECOMMENDED_STYLE ? <Badge tone="neutral">Önerilen</Badge> : null}
              </span>
              <span className="block text-sm text-fg-muted">{summary}</span>
              <span className="block text-xs text-fg-muted">{suits}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
