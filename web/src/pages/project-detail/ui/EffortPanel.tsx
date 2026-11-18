import { formatMinutes } from '@shared/lib/date';
import { Clock } from 'lucide-react';
import type { ProjectDetailModel } from '../model/useProjectDetailPage';

/** Harcanan efor: this week and all time — measured by the MAS clock, or estimated where nothing was measured. */
export function EffortPanel({ vm }: { vm: ProjectDetailModel }) {
  const stats = vm.stats;
  const accuracy = vm.accuracy;
  return (
    <section aria-labelledby="effort-title" className="neon-panel space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Clock className="size-[18px] text-primary" aria-hidden />
        <h2 id="effort-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Harcanan efor
        </h2>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-border bg-background/50 p-3">
          <dt className="font-mono text-[11px] tracking-wider text-fg-subtle uppercase">Bu hafta</dt>
          <dd className="font-mono text-xl text-fg tabular-nums">{formatMinutes(vm.weekEffort.total)}</dd>
          {vm.weekEffort.estimated > 0 ? <dd className="text-[11px] text-fg-subtle">{formatMinutes(vm.weekEffort.estimated)} tahmini</dd> : null}
        </div>
        <div className="rounded-xl border border-border bg-background/50 p-3">
          <dt className="font-mono text-[11px] tracking-wider text-fg-subtle uppercase">Toplam</dt>
          <dd className="font-mono text-xl text-fg tabular-nums">{formatMinutes(vm.totalMinutes)}</dd>
          {stats && stats.measuredMinutes > 0 ? <dd className="text-[11px] text-fg-subtle">{formatMinutes(stats.measuredMinutes)} sayaçla ölçüldü</dd> : null}
        </div>
      </dl>
      <p className="font-mono text-xs text-fg-muted tabular-nums">
        {stats ? `${stats.openCount} açık · ${stats.poolCount} havuzda · ${stats.doneCount} bitti` : '—'}
      </p>
      <p className="text-xs text-fg-muted">
        {accuracy
          ? accuracy.ratio > 1.15
            ? `Sayaçla ölçülen işler tahmininden %${Math.round((accuracy.ratio - 1) * 100)} uzun sürdü (${formatMinutes(accuracy.estimate)} tahmin, ${formatMinutes(accuracy.actual)} gerçek).`
            : accuracy.ratio < 0.85
              ? `Sayaçla ölçülen işler tahmininden %${Math.round((1 - accuracy.ratio) * 100)} kısa sürdü (${formatMinutes(accuracy.estimate)} tahmin, ${formatMinutes(accuracy.actual)} gerçek).`
              : `Tahminlerin tutuyor: ${formatMinutes(accuracy.estimate)} tahmin, ${formatMinutes(accuracy.actual)} gerçek.`
          : 'Görevlerde ▶ ile sayacı başlatırsan tahminin gerçek süreyle kıyaslanır.'}
      </p>
    </section>
  );
}
