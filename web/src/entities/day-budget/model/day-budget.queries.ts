import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { dayBudgetRepository } from '../data/day-budget.repository';

export const dayBudgetKeys = {
  all: ['day-budgets'] as const,
  range: (from: string, to: string) => [...dayBudgetKeys.all, from, to] as const,
};

/** date → minutes for the days in the range that have a budget of their own. */
export function useDayBudgets(from: string, to: string) {
  return useQuery({
    queryKey: dayBudgetKeys.range(from, to),
    queryFn: () => dayBudgetRepository.list(from, to),
    staleTime: 60_000,
  });
}

export function useSetDayBudget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...dayBudgetKeys.all, 'set'] as const,
    mutationFn: ({ day, minutes }: { day: string; minutes: number | null }) => dayBudgetRepository.set(day, minutes),
    onSettled: () => queryClient.invalidateQueries({ queryKey: dayBudgetKeys.all }),
  });
}
