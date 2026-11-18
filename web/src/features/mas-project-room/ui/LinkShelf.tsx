import type { MasLinkKind } from '@contracts/mas.contract';
import { MAS_LINK_LABEL_MAX, MAS_LINKS_PER_PROJECT } from '@contracts/mas.contract';
import {
  guessLinkKind,
  LINK_KIND_LABEL,
  linkLabelOf,
  normaliseLinkUrl,
  useCreateMasLink,
  useDeleteMasLink,
  useUpdateMasLink,
  type MasProjectLink,
} from '@entities/mas';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, SegmentedControl, TextField } from '@shared/ui';
import { BookOpen, Code2, ExternalLink, Globe, Link2, Palette, Pencil, Plus, Rocket, Trash2, type LucideIcon } from 'lucide-react';
import { useState } from 'react';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

export const LINK_KIND_ICON: Record<MasLinkKind, LucideIcon> = {
  repo: Code2,
  design: Palette,
  live: Rocket,
  docs: BookOpen,
  other: Globe,
};

const KIND_OPTIONS = (['repo', 'design', 'live', 'docs', 'other'] as const).map((value) => ({ value, label: LINK_KIND_LABEL[value] }));

type Editing = { open: false } | { open: true; link: MasProjectLink | null };

/** Hızlı fırlatma rafı: the project's links as one-click badges, and "+ Bağlantı ekle". */
export function LinkShelf({ projectId, links }: { projectId: string; links: readonly MasProjectLink[] }) {
  const [editing, setEditing] = useState<Editing>({ open: false });
  return (
    <section aria-label="Hızlı bağlantılar" className="flex flex-wrap items-center gap-2">
      {links.map((link) => {
        const Icon = LINK_KIND_ICON[link.kind];
        return (
          <span key={link.id} className="group inline-flex h-9 max-w-full items-center rounded-full border border-border bg-surface shadow-soft hover:border-primary/60">
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              title={link.url}
              className="inline-flex min-w-0 items-center gap-1.5 pr-1 pl-3 text-[13px] font-medium text-fg hover:text-primary"
            >
              <Icon className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="truncate">{link.label}</span>
              <ExternalLink className="size-3 shrink-0 text-fg-subtle" aria-hidden />
            </a>
            <button
              type="button"
              onClick={() => setEditing({ open: true, link })}
              aria-label={`${link.label} bağlantısını düzenle`}
              className="mr-1 grid size-7 place-items-center rounded-full text-fg-subtle opacity-60 group-hover:opacity-100 hover:bg-surface-hover hover:text-fg"
            >
              <Pencil className="size-3" aria-hidden />
            </button>
          </span>
        );
      })}
      {links.length < MAS_LINKS_PER_PROJECT ? (
        <button
          type="button"
          onClick={() => setEditing({ open: true, link: null })}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-3 text-[13px] text-fg-muted hover:border-primary hover:text-primary"
        >
          <Plus className="size-4" aria-hidden /> Bağlantı ekle
        </button>
      ) : null}
      <Dialog
        open={editing.open}
        onClose={() => setEditing({ open: false })}
        title={editing.open && editing.link ? 'Bağlantıyı düzenle' : 'Yeni bağlantı'}
        size="sm"
      >
        {editing.open ? (
          <LinkForm
            key={editing.link?.id ?? 'new'}
            projectId={projectId}
            link={editing.link}
            position={links.length}
            onClose={() => setEditing({ open: false })}
          />
        ) : null}
      </Dialog>
    </section>
  );
}

function LinkForm({ projectId, link, position, onClose }: { projectId: string; link: MasProjectLink | null; position: number; onClose: () => void }) {
  const [url, setUrl] = useState(link?.url ?? '');
  const [label, setLabel] = useState(link?.label ?? '');
  const [kind, setKind] = useState<MasLinkKind>(link?.kind ?? 'other');
  const [kindTouched, setKindTouched] = useState(link !== null);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateMasLink();
  const update = useUpdateMasLink();
  const remove = useDeleteMasLink();

  const onUrl = (value: string) => {
    setUrl(value);
    setError(null);
    const clean = normaliseLinkUrl(value);
    if (clean && !kindTouched) setKind(guessLinkKind(clean));
  };

  const save = () => {
    const clean = normaliseLinkUrl(url);
    if (!clean) {
      setError('Geçerli bir adres yaz (ör. github.com/kullanici/proje).');
      return;
    }
    const name = label.trim() || (kind === 'other' ? linkLabelOf(clean) : LINK_KIND_LABEL[kind]);
    if (link) update.mutate({ id: link.id, changes: { url: clean, label: name, kind } }, { onError });
    else create.mutate({ id: crypto.randomUUID(), projectId, url: clean, label: name, kind, position }, { onError });
    onClose();
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      noValidate
    >
      <TextField label="Adres" value={url} onChange={(event) => onUrl(event.target.value)} placeholder="https://github.com/…" error={error} data-autofocus inputMode="url" />
      <TextField
        label="Ad (isteğe bağlı)"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        maxLength={MAS_LINK_LABEL_MAX}
        placeholder={kind === 'other' ? 'Boş kalırsa adresten' : LINK_KIND_LABEL[kind]}
      />
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-fg">Tür</p>
        <SegmentedControl
          label="Bağlantının türü"
          options={KIND_OPTIONS}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setKindTouched(true);
          }}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {link ? (
          <Button
            variant="danger-soft"
            icon={Trash2}
            onClick={async () => {
              const ok = await confirmAction({ title: 'Bağlantı silinsin mi?', message: `"${link.label}" raftan kalkar.`, confirmLabel: 'Sil', tone: 'danger' });
              if (ok) {
                remove.mutate(link.id, { onError });
                onClose();
              }
            }}
          >
            Sil
          </Button>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-fg-subtle">
            <Link2 className="size-3.5" aria-hidden /> GitHub, Figma, Notion… türü kendiliğinden seçilir.
          </span>
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button type="submit">{link ? 'Kaydet' : 'Ekle'}</Button>
        </div>
      </div>
    </form>
  );
}
