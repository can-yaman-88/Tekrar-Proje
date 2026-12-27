import { Button, type ButtonProps } from '@shared/ui';
import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';
import { WeekPlanDialog } from './WeekPlanDialog';

export interface PlanWeekButtonProps {
  week?: 'this' | 'next';
  label?: string;
  variant?: ButtonProps['variant'];
}

/** The one button that fills a week: opens the plan's preview. Works without any AI. */
export function PlanWeekButton({ week, label = 'Haftayı planla', variant = 'primary' }: PlanWeekButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} icon={CalendarCheck} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open ? <WeekPlanDialog week={week} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
