import type { IsoDate } from '@contracts/enums.contract';
import { useEffect, useState } from 'react';
import { todayLocal } from './localDate';

const msUntilNextMidnight = (now: Date): number => {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
};

/**
 * The local date, rolling over at midnight while the tab stays open and when
 * a tab left in the background comes back on a new day.
 */
export function useToday(): IsoDate {
  const [today, setToday] = useState(todayLocal);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      // A second past midnight, so the new date is certainly the new day.
      timer = setTimeout(() => {
        setToday(todayLocal());
        schedule();
      }, msUntilNextMidnight(new Date()) + 1_000);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setToday(todayLocal());
      clearTimeout(timer);
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return today;
}
