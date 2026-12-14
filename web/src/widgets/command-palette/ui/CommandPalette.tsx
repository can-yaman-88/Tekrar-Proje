import { EMPTY_CANVAS, type EverythingHit, type EverythingKind, foldNoteText, NOTE_KIND_ICON, noteDisplayTitle, useEverythingSearch, useNotes } from '@entities/note';
import { useNoteActions } from '@features/file-library';
import { useHiddenModules } from '@entities/profile';
import { coursePath, examPath, filePath, isHiddenPath, notePath, paths, taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { usePaletteStore } from '@shared/lib/palette';
import { Spinner } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { ArrowRight, BookOpen, CalendarClock, CheckSquare, CornerDownLeft, FileText, GraduationCap, type LucideIcon, Search, Zap } from 'lucide-react';
import { createElement, type KeyboardEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { matchCommands, type PaletteCommand } from '../model/commands';

interface Row {
  key: string;
  group: string;
  label: string;
  detail: string | null;
  snippet: string | null;
  icon: LucideIcon;
  run: () => void;
}

const HIT_GROUP: Record<EverythingKind, string> = { note: 'Notlar', task: 'Görevler', topic: 'Konular', course: 'Dersler', exam: 'Sınavlar', file: 'Dosyalar' };
const HIT_ICON: Record<Exclude<EverythingKind, 'note'>, LucideIcon> = { task: CheckSquare, topic: BookOpen, course: GraduationCap, exam: CalendarClock, file: FileText };
const HIT_PATH: Record<EverythingKind, (id: string) => string> = { note: (id) => notePath(id), task: taskPath, topic: topicPath, course: coursePath, exam: examPath, file: filePath };
const GROUP_ORDER = ['Yap', 'Notlar', 'Son notlar', 'Konular', 'Görevler', 'Dersler', 'Sınavlar', 'Dosyalar', 'Git'];

/**
 * Ctrl/⌘+K on every screen: one box that opens any page, starts a note, and
 * searches everything — notes (their text too), tasks, topics, courses,
 * exams and the library's files with their text — Turkish letters and case
 * aside. The note titles answer at once; the server's search follows.
 */
export function CommandPalette() {
  const open = usePaletteStore((state) => state.open);
  const setOpen = usePaletteStore((state) => state.setOpen);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      // The note editor keeps Ctrl+K for a link; it says so by handling the key first.
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(!usePaletteStore.getState().open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  if (!open) return null;
  return createPortal(<PaletteBox onClose={() => setOpen(false)} />, document.body);
}

function PaletteBox({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const actions = useNoteActions();
  const notes = useNotes();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const search = useEverythingSearch(deferred);
  const hidden = useHiddenModules();
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement | null>(null);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  const runCommand = (command: PaletteCommand) => {
    onClose();
    if (command.to) navigate(command.to);
    else if (command.action === 'new-note') navigate(`${paths.notes}?yeni=1`);
    else if (command.action === 'daily-note') void actions.openDaily();
    else if (command.action === 'new-canvas')
      void actions.createNote({ title: 'Beyaz tahta', body: EMPTY_CANVAS, kind: 'canvas', place: { courseId: null, topicId: null }, open: true, edit: false });
  };

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    // Modül kapatma: what the student hid stays out of the box too.
    const notesOff = hidden.includes('notes');
    const commands = matchCommands(deferred).filter((command) =>
      command.to ? !isHiddenPath(command.to, hidden) : !(notesOff && (command.action === 'new-note' || command.action === 'daily-note')),
    );
    const words = foldNoteText(deferred).split(/\s+/).filter(Boolean);
    const all = notesOff ? [] : (notes.data ?? []);
    // Notes by title at once, from what is already loaded.
    const quick = words.length === 0 ? all.filter((note) => !note.archivedAt).slice(0, 6) : all.filter((note) => !note.archivedAt && words.every((word) => foldNoteText(note.title).includes(word))).slice(0, 8);
    const hits: EverythingHit[] = (deferred.trim().length >= 2 ? (search.data ?? []) : []).filter(
      (hit) => !(notesOff && hit.kind === 'note'),
    );
    const quickIds = new Set(quick.map((note) => note.id));
    for (const command of commands.filter((one) => one.group === 'Yap').slice(0, words.length ? 4 : 3)) {
      out.push({ key: `c:${command.id}`, group: 'Yap', label: command.label, detail: null, snippet: null, icon: Zap, run: () => runCommand(command) });
    }
    for (const note of quick) {
      out.push({ key: `n:${note.id}`, group: words.length ? 'Notlar' : 'Son notlar', label: noteDisplayTitle(note), detail: note.courseName ?? 'Genel', snippet: null, icon: NOTE_KIND_ICON[note.kind], run: () => go(notePath(note.id)) });
    }
    for (const hit of hits) {
      if (hit.kind === 'note' && quickIds.has(hit.id)) {
        const row = out.find((one) => one.key === `n:${hit.id}`);
        if (row && hit.snippet && !hit.inTitle) row.snippet = hit.snippet;
        continue;
      }
      const note = hit.kind === 'note' ? all.find((one) => one.id === hit.id) : undefined;
      out.push({
        key: `${hit.kind}:${hit.id}`,
        group: HIT_GROUP[hit.kind],
        label: hit.title,
        detail: hit.detail,
        snippet: hit.inTitle ? null : hit.snippet,
        icon: hit.kind === 'note' ? (note ? NOTE_KIND_ICON[note.kind] : FileText) : HIT_ICON[hit.kind],
        run: () => go(HIT_PATH[hit.kind](hit.id)),
      });
    }
    for (const command of commands.filter((one) => one.group === 'Git').slice(0, words.length ? 6 : 20)) {
      out.push({ key: `c:${command.id}`, group: 'Git', label: command.label, detail: null, snippet: null, icon: ArrowRight, run: () => runCommand(command) });
    }
    return out.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
    // runCommand and go only close over the router and the note actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferred, notes.data, search.data, hidden]);

  const current = Math.min(active, Math.max(0, rows.length - 1));
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current + 1) % Math.max(1, rows.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current - 1 + rows.length) % Math.max(1, rows.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[current]?.run();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const headings = rows.map((row, index) => (index === 0 || rows[index - 1]?.group !== row.group ? row.group : null));
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-overlay/60 px-3 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal
        aria-label="Komut paleti ve arama"
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-surface shadow-raised"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-fg-subtle" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Ara ya da bir komut yaz: not, görev, konu, dosya…"
            aria-label="Ara"
            aria-controls="palette-results"
            aria-activedescendant={rows[current] ? `palette-${current}` : undefined}
            className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-subtle"
          />
          {search.isFetching ? <Spinner /> : <kbd className="rounded border border-border px-1.5 text-[11px] text-fg-subtle">Esc</kbd>}
        </div>
        <ul id="palette-results" ref={list} role="listbox" className="max-h-[60vh] overflow-y-auto p-1.5">
          {rows.length === 0 ? <li className="px-3 py-6 text-center text-sm text-fg-muted">{deferred.trim().length >= 2 && search.isFetching ? 'Aranıyor…' : 'Bir şey bulunamadı.'}</li> : null}
          {rows.map((row, index) => {
            const heading = headings[index];
            return (
              <li key={row.key} role="presentation">
                {heading ? <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">{heading}</p> : null}
                <button
                  type="button"
                  id={`palette-${index}`}
                  role="option"
                  aria-selected={index === current}
                  data-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={row.run}
                  className={cn('flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left', index === current ? 'bg-primary-muted' : 'hover:bg-surface-hover')}
                >
                  {createElement(row.icon, { className: cn('mt-0.5 size-4 shrink-0', index === current ? 'text-primary' : 'text-fg-muted'), 'aria-hidden': true })}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-sm font-medium text-fg">{row.label}</span>
                      {row.detail ? <span className="truncate text-xs text-fg-subtle">{row.detail}</span> : null}
                    </span>
                    {row.snippet ? (
                      <span className="mt-0.5 line-clamp-1 block text-xs text-fg-muted">
                        <MathText>{row.snippet}</MathText>
                      </span>
                    ) : null}
                  </span>
                  {index === current ? <CornerDownLeft className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" aria-hidden /> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-border px-4 py-2 text-[11px] text-fg-subtle">↑↓ gez · Enter aç · Ctrl+K kapat · notların metni ve dosyaların içi de aranır</p>
      </div>
    </div>
  );
}
