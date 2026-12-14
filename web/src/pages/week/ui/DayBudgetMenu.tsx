import type { IsoDate } from '@contracts/enums.contract';
import { formatMinutes } from '@shared/lib/date';
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from '@shared/ui';
import { Ban, Gauge, RotateCcw } from 'lucide-react';

/** The minutes a day's budget can be set to from its header. */
const CHOICES = [30, 60, 90, 120, 180, 240] as const;

export interface DayBudgetMenuProps {
  date: IsoDate;
  dayLabel: string;
  /** The day's own budget, or null while the weekday's usual number holds. */
  ownBudget: number | null;
  disabled?: boolean;
  onSetBudget: (date: IsoDate, minutes: number | null) => void;
}

/**
 * A day's own study budget (H6): "Perşembe sadece 60 dk". Saved for that date,
 * it replaces the weekday's usual number in every planner, the assistant's
 * day list, the statistics and this board, until it is set back.
 */
export function DayBudgetMenu({ date, dayLabel, ownBudget, disabled, onSetBudget }: DayBudgetMenuProps) {
  const label = `${dayLabel} için çalışma bütçesi`;
  return (
    <Menu
      label={label}
      align="end"
      trigger={(props) => (
        <IconButton {...props} icon={Gauge} size="sm" label={label} active={ownBudget !== null} disabled={disabled} />
      )}
    >
      <MenuLabel>
        {ownBudget === null ? 'Haftanın o gününün olağan bütçesi geçerli' : `Güne özel bütçe: ${ownBudget === 0 ? 'çalışma yok' : formatMinutes(ownBudget)}`}
      </MenuLabel>
      {CHOICES.map((minutes) => (
        <MenuItem key={minutes} icon={Gauge} disabled={ownBudget === minutes} onSelect={() => onSetBudget(date, minutes)}>
          {formatMinutes(minutes)}
        </MenuItem>
      ))}
      <MenuItem icon={Ban} disabled={ownBudget === 0} onSelect={() => onSetBudget(date, 0)}>
        Bu gün çalışma yok
      </MenuItem>
      {ownBudget !== null ? (
        <>
          <MenuSeparator />
          <MenuItem icon={RotateCcw} onSelect={() => onSetBudget(date, null)}>
            Olağan bütçeye dön
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}
