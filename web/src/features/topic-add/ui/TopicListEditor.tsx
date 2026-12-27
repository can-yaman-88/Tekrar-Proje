import { cn } from '@shared/lib/cn';
import { CheckField, TextArea } from '@shared/ui';
import { MAX_TOPIC_LINES, type SkipReason } from '../domain/parse-topic-list';
import { type TopicListDraft, weekFromInput } from '../model/useTopicListDraft';

const SKIP_LABEL: Record<SkipReason, string> = {
  event: 'Sınav ya da tatil gibi',
  intro: 'Ders tanıtımı gibi',
  duplicate: 'Zaten var',
};

const EXAMPLE = 'Hafta 1: Vektörler\nHafta 2: Kuvvet sistemleri\nHafta 3: Denge';

/** The pasted list on top, what was read out of it below; nothing is written from here. */
export function TopicListEditor({ draft, disabled = false }: { draft: TopicListDraft; disabled?: boolean }) {
  return (
    <div className="space-y-4">
      <TextArea
        label="Konu listesi"
        rows={6}
        value={draft.text}
        disabled={disabled}
        onChange={(event) => draft.onText(event.target.value)}
        placeholder={EXAMPLE}
        hint="Her satıra bir konu. İzlencedeki haftalık tabloyu olduğu gibi yapıştırabilirsin; haftaları kendisi bulur."
        data-autofocus
      />

      {draft.numbers ? (
        <CheckField
          label="Satır başındaki sayılar hafta numarası"
          description="Kapatırsan sayılar yalnız sıra sayılır."
          checked={draft.numbers.on}
          onChange={draft.numbers.onChange}
          disabled={disabled}
        />
      ) : null}
      {draft.spreading ? (
        <div>
          <CheckField
            label="Haftalara sırayla dağıt"
            description="Listede hafta yazmıyor. Dağıtılmayan konular baştan işlenmiş sayılır."
            checked={draft.spreading.on}
            onChange={draft.spreading.onChange}
            disabled={disabled}
          />
          {draft.spreading.on ? (
            <label className="flex items-center gap-2 pl-8 text-[15px] text-fg-muted">
              Haftada
              <input
                type="number"
                min={1}
                max={10}
                value={draft.spreading.perWeek}
                disabled={disabled}
                onChange={(event) => draft.spreading?.onPerWeek(Number(event.target.value) || 1)}
                className="h-9 w-16 rounded-lg border border-border bg-surface px-2 text-center text-[15px] text-fg tabular-nums"
              />
              konu
            </label>
          ) : null}
        </div>
      ) : null}

      {draft.rows.length > 0 ? (
        <div className="space-y-2">
          <p className="text-[13px] font-medium text-fg" aria-live="polite">
            {draft.topics.length} konu eklenecek
            {draft.rows.length > draft.topics.length ? <span className="font-normal text-fg-muted">, {draft.rows.length - draft.topics.length} satır atlandı</span> : null}
          </p>
          {draft.truncated ? <p className="text-[13px] text-warning">Liste çok uzun: ilk {MAX_TOPIC_LINES} satır alındı.</p> : null}
          <ul className="divide-y divide-border rounded-xl border border-border">
            {draft.rows.map((row) => (
              <li key={row.key} className={cn('flex items-center gap-2 px-3 py-2', !row.include && 'bg-surface-muted/50')}>
                <input
                  type="checkbox"
                  checked={row.include}
                  disabled={disabled}
                  onChange={(event) => draft.onEdit(row.key, { include: event.target.checked })}
                  aria-label={`${row.title} eklensin`}
                  className="size-5 shrink-0 accent-primary"
                />
                <div className="min-w-0 flex-1">
                  <input
                    value={row.title}
                    disabled={disabled || !row.include}
                    onChange={(event) => draft.onEdit(row.key, { title: event.target.value })}
                    aria-label="Konunun adı"
                    maxLength={200}
                    className="h-9 w-full rounded-md border border-transparent bg-transparent px-1.5 text-[15px] text-fg hover:border-border focus-visible:border-primary focus-visible:outline-none disabled:text-fg-muted"
                  />
                  {row.skip && !row.include ? <p className="px-1.5 text-[13px] text-fg-muted">{SKIP_LABEL[row.skip]}</p> : null}
                </div>
                <label className="flex shrink-0 items-center gap-1 text-[13px] text-fg-muted">
                  <input
                    inputMode="numeric"
                    value={row.weekNumber ?? ''}
                    disabled={disabled || !row.include}
                    onChange={(event) => {
                      const week = weekFromInput(event.target.value);
                      if (week !== undefined) draft.onEdit(row.key, { weekNumber: week });
                    }}
                    aria-label={`${row.title} haftası`}
                    placeholder="–"
                    className="h-9 w-11 rounded-md border border-border bg-surface text-center text-[15px] text-fg tabular-nums disabled:opacity-50"
                  />
                  hafta
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
