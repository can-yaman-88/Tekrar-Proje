import { blockById } from '@domain/note-blocks';
import { filePageOf, headingSection, type WikiLink } from '@domain/note-links';
import { noteDisplayTitle, type Note } from '@entities/note';
import { notePath } from '@shared/config';
import { EmbedPlacement, Markdown } from '@shared/ui/markdown';
import { Repeat2, SquareArrowOutUpRight } from 'lucide-react';
import { createContext, type ReactNode, type Ref, useCallback, useContext, useRef } from 'react';
import { Link } from 'react-router';
import { scrollToHeading } from '../model/scroll';
import { useCreateLinkedNote } from '../model/useNoteLinkWorld';
import type { LinkWorld } from '../model/world';
import { resolveLink } from '../model/world';
import { FileEmbed } from './FileEmbed';
import { WikiLinkView } from './WikiLinkView';

export interface NoteReaderProps {
  body: string;
  world: LinkWorld;
  /** The note being read: a link to a note not written yet makes it here. */
  source?: Pick<Note, 'kind' | 'courseId' | 'topicId'> & { id?: string } | null;
  compact?: boolean;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

/** How deep embeds go inside embeds: a note in a note in a note, no further. */
const MAX_EMBED_DEPTH = 3;

/** The notes already open around an embed — to stop a note that embeds itself, at any depth. */
const EmbedChain = createContext<readonly string[]>([]);

/** What an embed shows: the note whole, one heading's section, or one block (`#^abc`). */
function embeddedText(note: Note, heading: string | null): { text: string | null; part: string | null } {
  if (!heading) return { text: note.body, part: null };
  if (heading.startsWith('^')) return { text: blockById(note.body, heading), part: 'blok' };
  return { text: headingSection(note.body, heading), part: heading };
}

/**
 * ![[Not]], ![[Not#Başlık]], ![[Not#^abc]] alone on a line: the note (or its
 * part) drawn live inside this one, its own links working; a note already
 * open around it, or past three levels, stays a link.
 */
function NoteEmbed({ note, link, world, label }: { note: Note; link: WikiLink; world: LinkWorld; label: ReactNode }) {
  const chain = useContext(EmbedChain);
  const { text, part } = embeddedText(note, link.heading);
  const looped = chain.includes(note.id);
  const deep = chain.length >= MAX_EMBED_DEPTH;
  return (
    <div className="note-embed" data-embed={note.id}>
      <div className="note-embed-head">
        <Link to={notePath(note.id, { heading: link.heading && !link.heading.startsWith('^') ? link.heading : null })} className="inline-flex min-w-0 items-center gap-1 hover:text-primary">
          <SquareArrowOutUpRight className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {noteDisplayTitle(note)}
            {part ? ` › ${part === 'blok' ? 'blok' : part}` : ''}
          </span>
        </Link>
      </div>
      {looped || deep ? (
        <p className="flex items-center gap-1.5 text-[13px] text-fg-muted">
          <Repeat2 className="size-3.5" aria-hidden />
          {looped ? 'Bu not kendini gömüyor; döngü burada durdu.' : 'Gömme çok derin; açmak için başlığa tıkla.'} ({label})
        </p>
      ) : text === null ? (
        <p className="text-[13px] text-fg-muted italic">{link.heading?.startsWith('^') ? `Bu notta ^${link.heading.slice(1)} kimlikli bir blok yok.` : `Bu notta “${link.heading}” başlığı yok.`}</p>
      ) : text.trim() ? (
        <EmbedChain.Provider value={[...chain, note.id]}>
          <Body body={text} world={world} source={note} compact />
        </EmbedChain.Provider>
      ) : (
        <p className="text-[13px] text-fg-subtle italic">Boş not.</p>
      )}
    </div>
  );
}

/** A [[link]], or — an ![[embed]] alone on its line — the note it shows. */
function LinkOrEmbed({ link, label, world, source, box }: { link: WikiLink; label: ReactNode; world: LinkWorld; source: NoteReaderProps['source']; box: { current: HTMLDivElement | null } }) {
  const createLinked = useCreateLinkedNote();
  const placement = useContext(EmbedPlacement);
  let resolved = resolveLink(world, link);
  if (link.embed && placement === 'block' && resolved.kind === 'note') return <NoteEmbed note={resolved.note} link={link} world={world} label={label} />;
  // A file embed reads the library itself: a picture just drawn is there before the link lists catch up.
  if (link.embed && placement === 'block' && link.kind === 'file') return <FileEmbed fileId={link.target} label={link.alias ?? (resolved.kind === 'row' ? resolved.row.label : 'Dosya')} />;
  // A quote's page ([[file:<id>#s=12]]) opens the PDF beside this note, at that page.
  const page = resolved.kind === 'row' && resolved.row.kind === 'file' ? filePageOf(link.heading) : null;
  if (resolved.kind === 'row' && page !== null && source?.id) resolved = { ...resolved, row: { ...resolved.row, path: notePath(source.id, { pdf: resolved.row.id, page }) } };
  return (
    <WikiLinkView
      resolved={resolved}
      label={label}
      aliased={link.alias !== null}
      onCreate={(title) => void createLinked(title, source ?? null)}
      onHeading={(heading) => scrollToHeading(box.current, heading)}
    />
  );
}

function Body({ body, world, source, compact, className }: Omit<NoteReaderProps, 'ref'> & { box?: { current: HTMLDivElement | null } }) {
  const box = useRef<HTMLDivElement | null>(null);
  const renderLink = useCallback(
    (link: WikiLink, label: ReactNode) => <LinkOrEmbed link={link} label={label} world={world} source={source} box={box} />,
    [source, world],
  );
  return (
    <div ref={box}>
      <Markdown note compact={compact} renderWikiLink={renderLink} className={className}>
        {body}
      </Markdown>
    </div>
  );
}

/**
 * A note as it reads: Markdown with formulas, Obsidian's callouts, headings
 * that fold, blanks to test oneself with, [[links]] — to notes (a preview on
 * hover), to notes not written yet, to the student's topics, tasks, exams and
 * files — and ![[embeds]] of other notes drawn live inside it.
 */
export function NoteReader({ body, world, source = null, compact = false, className, ref }: NoteReaderProps) {
  const chain = useContext(EmbedChain);
  const setBox = useCallback(
    (element: HTMLDivElement | null) => {
      if (typeof ref === 'function') ref(element);
      else if (ref) ref.current = element;
    },
    [ref],
  );
  return (
    <div ref={setBox}>
      <EmbedChain.Provider value={source?.id && !chain.includes(source.id) ? [...chain, source.id] : chain}>
        <Body body={body} world={world} source={source} compact={compact} className={className} />
      </EmbedChain.Provider>
    </div>
  );
}
