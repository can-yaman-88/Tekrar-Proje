import {
  ASSISTANT_MEMORY_KIND_LABELS,
  type AssistantAddDirectiveResponse,
  AssistantMemoryInputSchema,
  type AssistantMemoryKind,
  AssistantMemoryKindSchema,
} from '@contracts/assistant.contract';
import {
  type AssistantMemory,
  useAddMemory,
  useAddStandingRule,
  useAssistantMemories,
  useDeleteMemory,
  useDeleteStandingRule,
  useStandingRules,
  useUpdateMemory,
} from '@entities/assistant';
import { confirmAction } from '@shared/lib/confirm';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Dialog, IconButton, SegmentedControl, Skeleton } from '@shared/ui';
import { Brain, Check, Pencil, Plus, ScrollText, Sparkles, Trash2, X } from 'lucide-react';
import { useState } from 'react';

export type MemoryTab = 'rules' | 'memories';

const KINDS = AssistantMemoryKindSchema.options;

function RulesTab() {
  const rules = useStandingRules();
  const add = useAddStandingRule();
  const remove = useDeleteStandingRule();
  const [text, setText] = useState('');
  const [understood, setUnderstood] = useState<AssistantAddDirectiveResponse | null>(null);

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        Haftalık planlayıcının <span className="font-medium text-fg">her hafta</span> uyduğu kurallar. Asistan sohbette "her hafta …" dediğinde de buraya ekler.
      </p>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();
          if (value.length < 3) return;
          add.mutate(value, {
            onSuccess: (response) => {
              setText('');
              setUnderstood(response);
            },
            onError: (error) => showToast(describeError(error).message, 'danger'),
          });
        }}
      >
        <label htmlFor="new-rule" className="text-xs font-medium text-fg-muted">
          Yeni kural
        </label>
        <div className="flex gap-2">
          <input
            id="new-rule"
            value={text}
            maxLength={500}
            onChange={(event) => setText(event.target.value)}
            placeholder="Örn. pazartesileri hafif tut, cumartesi çalışma yok"
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary"
          />
          <Button type="submit" icon={Plus} loading={add.isPending} disabled={text.trim().length < 3}>
            Ekle
          </Button>
        </div>
      </form>
      {understood ? (
        <Callout title={`"${understood.label}" eklendi`} actions={<IconButton icon={X} size="sm" label="Kapat" onClick={() => setUnderstood(null)} />}>
          <ul className="mt-1 space-y-0.5 text-[13px] text-fg-muted">
            {understood.lines.map((line) => (
              <li key={line}>• {line}</li>
            ))}
            {understood.warnings.map((line) => (
              <li key={line} className="text-warning">
                ⚠ {line}
              </li>
            ))}
          </ul>
        </Callout>
      ) : null}
      {rules.isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : (rules.data ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-fg-muted">Henüz kalıcı bir kural yok.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {(rules.data ?? []).map((rule) => (
            <li key={rule.id} className="flex items-start gap-3 px-3.5 py-2.5">
              <ScrollText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">{rule.label}</p>
                <p className="text-xs text-fg-subtle">
                  {formatShortDate(localDateOf(rule.createdAt))}
                  {rule.sourceMessageId ? ' · asistan ekledi' : ''}
                </p>
              </div>
              <IconButton
                icon={Trash2}
                size="sm"
                label={`"${rule.label}" kuralını sil`}
                onClick={async () => {
                  const ok = await confirmAction({
                    title: 'Kural silinsin mi?',
                    message: `"${rule.label}" artık planlarda uygulanmaz. Uygulanmış planlar değişmez.`,
                    confirmLabel: 'Sil',
                    tone: 'danger',
                  });
                  if (ok) remove.mutate(rule.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MemoryRow({ memory }: { memory: AssistantMemory }) {
  const update = useUpdateMemory();
  const remove = useDeleteMemory();
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<AssistantMemoryKind>(memory.kind);
  const [body, setBody] = useState(memory.body);

  if (editing) {
    return (
      <li className="space-y-2 px-3.5 py-2.5">
        <select value={kind} onChange={(event) => setKind(event.target.value as AssistantMemoryKind)} className="h-8 rounded-md border border-border bg-surface px-2 text-sm text-fg">
          {KINDS.map((value) => (
            <option key={value} value={value}>
              {ASSISTANT_MEMORY_KIND_LABELS[value]}
            </option>
          ))}
        </select>
        <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={2} maxLength={500} className="block w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-fg outline-none focus:border-primary" />
        <div className="flex gap-2">
          <Button
            size="sm"
            icon={Check}
            loading={update.isPending}
            onClick={() => {
              const parsed = AssistantMemoryInputSchema.safeParse({ kind, body });
              if (!parsed.success) {
                showToast('Not 2–500 karakter olmalı.', 'danger');
                return;
              }
              update.mutate({ id: memory.id, ...parsed.data }, { onSuccess: () => setEditing(false), onError: (error) => showToast(describeError(error).message, 'danger') });
            }}
          >
            Kaydet
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Vazgeç
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li className="group flex items-start gap-3 px-3.5 py-2.5">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-fg">{memory.body}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-subtle">
          <Badge className="h-5 px-1.5 text-[10px]">{ASSISTANT_MEMORY_KIND_LABELS[memory.kind]}</Badge>
          {memory.source === 'assistant' ? 'asistan öğrendi' : 'sen ekledin'} · {formatShortDate(localDateOf(memory.createdAt))}
        </p>
      </div>
      <div className="flex shrink-0 opacity-60 group-hover:opacity-100">
        <IconButton icon={Pencil} size="sm" label="Düzenle" onClick={() => setEditing(true)} />
        <IconButton
          icon={Trash2}
          size="sm"
          label="Sil"
          onClick={async () => {
            const ok = await confirmAction({ title: 'Not silinsin mi?', message: `"${memory.body}" asistanın hafızasından silinir.`, confirmLabel: 'Sil', tone: 'danger' });
            if (ok) remove.mutate(memory.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
          }}
        />
      </div>
    </li>
  );
}

function MemoriesTab() {
  const memories = useAssistantMemories();
  const add = useAddMemory();
  const [kind, setKind] = useState<AssistantMemoryKind>('preference');
  const [body, setBody] = useState('');

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">Asistanın senin hakkında öğrendikleri: çalışma tercihlerin, nasıl daha iyi öğrendiğin, hedeflerin. Hepsini görür, düzenler, silersin.</p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = AssistantMemoryInputSchema.safeParse({ kind, body });
          if (!parsed.success) {
            showToast('Not 2–500 karakter olmalı.', 'danger');
            return;
          }
          add.mutate(parsed.data, { onSuccess: () => setBody(''), onError: (error) => showToast(describeError(error).message, 'danger') });
        }}
      >
        <select value={kind} onChange={(event) => setKind(event.target.value as AssistantMemoryKind)} aria-label="Not türü" className="h-9 rounded-lg border border-border bg-surface px-2 text-sm text-fg">
          {KINDS.map((value) => (
            <option key={value} value={value}>
              {ASSISTANT_MEMORY_KIND_LABELS[value]}
            </option>
          ))}
        </select>
        <input
          value={body}
          maxLength={500}
          onChange={(event) => setBody(event.target.value)}
          placeholder="Örn. Örnekle daha iyi anlıyorum"
          aria-label="Not"
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary"
        />
        <Button type="submit" icon={Plus} loading={add.isPending} disabled={body.trim().length < 2}>
          Ekle
        </Button>
      </form>
      {memories.isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : (memories.data ?? []).length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-fg-muted">Asistan henüz bir şey not etmedi.</p>
      ) : (
        <div className="space-y-3">
          {KINDS.map((value) => {
            const rows = (memories.data ?? []).filter((memory) => memory.kind === value);
            if (rows.length === 0) return null;
            return (
              <section key={value}>
                <h3 className="mb-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">{ASSISTANT_MEMORY_KIND_LABELS[value]}</h3>
                <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
                  {rows.map((memory) => (
                    <MemoryRow key={memory.id} memory={memory} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** "Hafıza çekmecesi": the planner's standing rules and what the assistant knows about the student — all of it in view. */
export function MemoryDrawer({ open, tab, onTabChange, onClose }: { open: boolean; tab: MemoryTab; onTabChange: (tab: MemoryTab) => void; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Hafıza" description="Asistanın uyduğu kurallar ve senin hakkında bildikleri." placement="right">
      <div className="space-y-4">
        <SegmentedControl
          label="Hafıza sekmeleri"
          value={tab}
          onChange={onTabChange}
          options={[
            { value: 'rules', label: 'Kalıcı plan kuralları', icon: ScrollText },
            { value: 'memories', label: 'Öğrenme hafızası', icon: Brain },
          ]}
        />
        {tab === 'rules' ? <RulesTab /> : <MemoriesTab />}
      </div>
    </Dialog>
  );
}
