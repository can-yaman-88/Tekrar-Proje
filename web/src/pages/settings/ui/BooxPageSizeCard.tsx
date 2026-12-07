import { type BooxPageSize, useProfile, useSetBooxPageSize } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Card } from '@shared/ui';
import { Tablet } from 'lucide-react';

const PAGE_SIZES: readonly { value: BooxPageSize; label: string; hint: string }[] = [
  { value: 'A4', label: 'A4', hint: '210 × 297 mm · varsayılan' },
  { value: 'A5', label: 'A5', hint: '148 × 210 mm · kompakt tablet' },
  { value: 'Letter', label: 'Letter', hint: '216 × 279 mm' },
];

/** BOOX e-mürekkep PDF sayfa boyutu seçicisi (varsayılan A4). */
export function BooxPageSizeCard() {
  const profile = useProfile();
  const setPageSize = useSetBooxPageSize();
  const value = profile.data?.booxPageSize;
  const current: BooxPageSize = value ?? 'A4';
  const missing = profile.isSuccess && value === undefined;

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3 px-5 py-4">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <Tablet className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p id="boox-page-size-label" className="text-[15px] font-semibold text-fg">
            BOOX PDF sayfa boyutu
          </p>
          <p className="text-[13px] text-fg-muted">
            {missing
              ? 'Bu ayar için veritabanı güncellemesi gerekiyor (supabase db push).'
              : 'BOOX düzeninde üretilen deneme ve çalışma kâğıtlarında (her soru ayrı sayfada, altında çözüm alanı) kullanılacak sayfa boyutu.'}
          </p>
        </div>
        <div
          role="radiogroup"
          aria-labelledby="boox-page-size-label"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-surface-muted p-1"
        >
          {PAGE_SIZES.map((option) => {
            const active = current === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                title={option.hint}
                disabled={profile.isPending || missing || setPageSize.isPending}
                onClick={() => {
                  if (active) return;
                  setPageSize.mutate(option.value, {
                    onError: (error) => showToast(`${describeError(error).message} Ayar geri alındı.`, 'danger'),
                  });
                }}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50',
                  active ? 'bg-surface text-fg shadow-xs' : 'text-fg-muted hover:text-fg',
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
