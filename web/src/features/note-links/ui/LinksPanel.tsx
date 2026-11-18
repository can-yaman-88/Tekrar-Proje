import { linkMention, type OutlineItem, ROW_KIND_WORD, type TextRange, unlinkedMentions, type WikiLink } from '@domain/note-links';
import { type Backlink, type LinkContext, type Mention, type Note, NoteTypeBadge, noteDisplayTitle, useUpdateNotes } from '@entities/note';
import { notePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Card, CardHeader } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, Link2, ListTree, PenLine, Unlink } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import type { Outgoing } from '../model/connections';
import { useCreateLinkedNote } from '../model/useNoteLinkWorld';

const kindWord = (kind: WikiLink['kind']): string => (kind === 'note' || kind === 'heading' ? 'not' : ROW_KIND_WORD[kind]);

function Context({ context }: { context: LinkContext }) {
  return (
    <p className="line-clamp-2 text-xs leading-relaxed text-fg-muted">
      {context.before}
      <mark className="rounded bg-primary-muted px-0.5 text-fg">{context.match}</mark>
      {context.after}
    </p>
  );
}

function Section({ icon: Icon, title, count, empty, children, open: startOpen = true }: { icon: typeof Link2; title: string; count: number; empty: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <section className="border-t border-border first:border-t-0">
      <button type="button" onClick={() => setOpen((was) => !was)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-medium text-fg hover:bg-surface-hover">
        <Icon className="size-4 text-fg-muted" aria-hidden />
        <span className="flex-1">{title}</span>
        <span className="rounded-md bg-surface-muted px-1.5 text-xs text-fg-muted tabular-nums">{count}</span>
        <ChevronDown className={cn('size-4 text-fg-subtle transition-transform', !open && '-rotate-90')} aria-hidden />
      </button>
      {open ? <div className="px-4 pb-3">{count === 0 ? <p className="text-xs text-fg-subtle">{empty}</p> : <ul className="space-y-2.5">{children}</ul>}</div> : null}
    </section>
  );
}

function NoteRowLink({ note }: { note: Note }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Link to={notePath(note.id)} className="min-w-0 truncate text-[13px] font-medium text-fg hover:text-primary hover:underline">
        {noteDisplayTitle(note)}
      </Link>
      <NoteTypeBadge kind={note.kind} className="h-4 shrink-0 px-1.5 text-[10px]" />
    </span>
  );
}

export interface LinksPanelProps {
  note: Note;
  backlinks: readonly Backlink[];
  mentions: readonly Mention[];
  outgoing: readonly Outgoing[];
}

/**
 * Obsidian's link panes in one card: the notes that link here (with the
 * line each link stands on), the notes that write this title without a link
 * (one click links them), and what this note links to.
 */
export function LinksPanel({ note, backlinks, mentions, outgoing }: LinksPanelProps) {
  const update = useUpdateNotes();
  const createLinked = useCreateLinkedNote();
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');

  const linkOne = (other: Note, range: TextRange) =>
    update.mutate({ ids: [other.id], changes: { body: linkMention(other.body, range, note.title) } }, { onError, onSuccess: () => showToast(`“${noteDisplayTitle(other)}” bu nota bağlandı.`, 'success') });
  const linkAll = (other: Note) => {
    let body = other.body;
    for (const range of unlinkedMentions(other.body, note.title).reverse()) body = linkMention(body, range, note.title);
    update.mutate({ ids: [other.id], changes: { body } }, { onError, onSuccess: () => showToast(`“${noteDisplayTitle(other)}” içindeki bahsetmeler bağlandı.`, 'success') });
  };

  const notesOut = outgoing.filter((item) => item.resolved.kind === 'note' || item.resolved.kind === 'ghost');
  const rowsOut = outgoing.filter((item) => item.resolved.kind === 'row' || item.resolved.kind === 'missing');

  return (
    <Card>
      <CardHeader icon={Link2} title="Bağlantılar" description="[[ yazarak başka bir nota, konuya ya da göreve bağla." />
      <div className="pb-1">
        <Section icon={ArrowDownLeft} title="Geri bağlantılar" count={backlinks.length} empty="Henüz hiçbir not buraya bağlanmıyor.">
          {backlinks.map((backlink) => (
            <li key={backlink.note.id} className="space-y-1">
              <NoteRowLink note={backlink.note} />
              {backlink.contexts.map((context) => (
                <Context key={`${context.range.from}`} context={context} />
              ))}
            </li>
          ))}
        </Section>
        <Section icon={Unlink} title="Bağlantısız bahsetmeler" count={mentions.length} empty="Bu notun adı başka notlarda bağlantısız geçmiyor." open={mentions.length > 0}>
          {mentions.map((mention) => (
            <li key={mention.note.id} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <NoteRowLink note={mention.note} />
                {mention.count > 1 ? (
                  <Button size="sm" variant="ghost" className="ml-auto h-6 shrink-0 px-2 text-xs" loading={update.isPending} onClick={() => linkAll(mention.note)}>
                    Tümünü bağla ({mention.count})
                  </Button>
                ) : null}
              </div>
              {mention.contexts.map((context) => (
                <div key={`${context.range.from}`} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <Context context={context} />
                  </div>
                  <Button size="sm" variant="secondary" className="h-6 shrink-0 px-2 text-xs" disabled={update.isPending} onClick={() => linkOne(mention.note, context.range)}>
                    Bağla
                  </Button>
                </div>
              ))}
            </li>
          ))}
        </Section>
        <Section icon={ArrowUpRight} title="Giden bağlantılar" count={outgoing.length} empty="Bu not henüz hiçbir yere bağlanmıyor." open={outgoing.length > 0}>
          {notesOut.map(({ link, resolved }) => (
            <li key={`${link.kind}:${link.key ?? link.target}`} className="flex items-center gap-2">
              {resolved.kind === 'note' ? (
                <NoteRowLink note={resolved.note} />
              ) : (
                <>
                  <span className="min-w-0 truncate text-[13px] text-fg-muted underline decoration-dashed underline-offset-2">{link.target}</span>
                  <Button size="sm" variant="ghost" icon={PenLine} className="ml-auto h-6 shrink-0 px-2 text-xs" onClick={() => void createLinked(link.target, note)}>
                    Yaz
                  </Button>
                </>
              )}
            </li>
          ))}
          {rowsOut.map(({ link, resolved }) => (
            <li key={`${link.kind}:${link.target}`} className="flex min-w-0 items-center gap-1.5 text-[13px]">
              <span className="shrink-0 text-xs text-fg-subtle">{kindWord(link.kind)}</span>
              {resolved.kind === 'row' ? (
                <Link to={resolved.row.path} className="min-w-0 truncate font-medium text-fg hover:text-primary hover:underline">
                  {resolved.row.label}
                </Link>
              ) : (
                <span className="min-w-0 truncate text-fg-muted line-through">{link.alias ?? 'artık yok'}</span>
              )}
            </li>
          ))}
        </Section>
      </div>
    </Card>
  );
}

/** The note's headings; a click goes there (in the text being written, or in the reading view). */
export function OutlinePanel({ items, onJump }: { items: readonly OutlineItem[]; onJump: (item: OutlineItem, index: number) => void }) {
  if (items.length === 0) return null;
  const top = Math.min(...items.map((item) => item.level));
  return (
    <Card>
      <CardHeader icon={ListTree} title="Ana hatlar" />
      <nav aria-label="Notun başlıkları" className="max-h-80 overflow-y-auto px-2 pb-3">
        <ul>
          {items.map((item, index) => (
            <li key={`${item.line}`}>
              <button
                type="button"
                onClick={() => onJump(item, index)}
                style={{ paddingLeft: `${(item.level - top) * 14 + 8}px` }}
                className={cn('block w-full truncate rounded-md py-1 pr-2 text-left text-[13px] hover:bg-surface-hover hover:text-fg', item.level === top ? 'font-medium text-fg' : 'text-fg-muted')}
              >
                <MathText>{item.text}</MathText>
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </Card>
  );
}
