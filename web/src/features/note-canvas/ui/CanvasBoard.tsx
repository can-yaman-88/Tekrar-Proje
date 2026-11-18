import { type CanvasDoc, type CanvasNode, parseCanvas, serializeCanvas } from '@domain/note-canvas';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { Cable, Globe, Group, Maximize, Minus, Palette, Plus, StickyNote, Trash2, Type, Undo2 } from 'lucide-react';
import { type PointerEvent, type ReactNode, type WheelEvent, useCallback, useEffect, useRef, useState } from 'react';
import { addNode, boundsOf, CANVAS_COLORS, colorOf, connect, edgePath, moveNode, removeItems, resizeNode, updateNode } from '../model/board';

export interface CanvasBoardProps {
  /** The board's JSON Canvas text, as the note keeps it. */
  body: string;
  /** The board changed: its new JSON (saved by the page after a pause). */
  onChange: (body: string) => void;
  /** A text card as it reads: Markdown with its links and embeds (the page's NoteReader). */
  renderCard: (text: string) => ReactNode;
  /** "Not ekle": a note picked by the page; resolves to its title, or null. */
  pickNote: () => Promise<string | null>;
  className?: string;
}

interface View {
  x: number;
  y: number;
  k: number;
}

type Drag =
  | { kind: 'pan'; x: number; y: number; view: View }
  | { kind: 'move'; id: string; x: number; y: number; start: CanvasDoc; moved: boolean }
  | { kind: 'resize'; id: string; x: number; y: number; width: number; height: number };

/**
 * The infinite whiteboard (JSON Canvas, Obsidian's format): cards of
 * Markdown — a card reading `![[Not]]` shows that note — groups, links to the
 * web and arrows between them. Drag a card to move it, its corner to resize
 * it; double-click empty space for a new card, a card to write in it; drag
 * the background to pan, wheel to zoom; Delete removes what is selected.
 */
export function CanvasBoard({ body, onChange, renderCard, pickNote, className }: CanvasBoardProps) {
  const [doc, setDoc] = useState<CanvasDoc>(() => parseCanvas(body));
  const [history, setHistory] = useState<CanvasDoc[]>([]);
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [connectMode, setConnectMode] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const fitted = useRef(false);

  /** A change of the board: kept for undo, sent to the page. */
  const commit = useCallback(
    (next: CanvasDoc, keepHistory = true) => {
      if (keepHistory) setHistory((list) => [...list.slice(-49), doc]);
      setDoc(next);
      onChange(serializeCanvas(next));
    },
    [doc, onChange],
  );

  const toBoard = useCallback(
    (clientX: number, clientY: number) => {
      const rect = box.current?.getBoundingClientRect();
      return { x: (clientX - (rect?.left ?? 0) - view.x) / view.k, y: (clientY - (rect?.top ?? 0) - view.y) / view.k };
    },
    [view],
  );

  const fit = useCallback(() => {
    const rect = box.current?.getBoundingClientRect();
    const bounds = boundsOf(doc);
    if (!rect || !bounds) return;
    const k = Math.min(1.4, Math.max(0.2, Math.min((rect.width - 80) / bounds.width, (rect.height - 80) / bounds.height)));
    setView({ k, x: rect.width / 2 - (bounds.x + bounds.width / 2) * k, y: rect.height / 2 - (bounds.y + bounds.height / 2) * k });
  }, [doc]);
  useEffect(() => {
    if (fitted.current) return;
    fitted.current = true;
    fit();
  }, [fit]);

  const addAt = useCallback(
    (node: Omit<CanvasNode, 'id'>, edit = false) => {
      const made = addNode(doc, node);
      commit(made.doc);
      setSelected(made.id);
      if (edit) setEditing(made.id);
    },
    [commit, doc],
  );
  const center = () => {
    const rect = box.current?.getBoundingClientRect();
    return toBoard((rect?.left ?? 0) + (rect?.width ?? 600) / 2 - 130, (rect?.top ?? 0) + (rect?.height ?? 400) / 2 - 70);
  };

  // Delete removes the selection; Escape leaves a mode; Ctrl+Z undoes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (editing) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
        event.preventDefault();
        commit(removeItems(doc, new Set([selected])));
        setSelected(null);
      } else if (event.key === 'Escape') {
        setConnectMode(false);
        setConnecting(null);
        setSelected(null);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && history.length > 0) {
        event.preventDefault();
        const previous = history[history.length - 1];
        if (!previous) return;
        setHistory((list) => list.slice(0, -1));
        commit(previous, false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commit, doc, editing, history, selected]);

  const onBackgroundDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget && !(event.target as Element).hasAttribute('data-board-bg')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind: 'pan', x: event.clientX, y: event.clientY, view };
    setSelected(null);
    setEditing(null);
  };
  const onNodeDown = (event: PointerEvent<HTMLDivElement>, node: CanvasNode) => {
    if (editing === node.id) return;
    event.stopPropagation();
    if (connectMode) {
      if (connecting && connecting !== node.id) {
        commit(connect(doc, connecting, node.id));
        setConnecting(null);
        setConnectMode(false);
      } else {
        setConnecting(node.id);
      }
      return;
    }
    box.current?.setPointerCapture(event.pointerId);
    setSelected(node.id);
    drag.current = { kind: 'move', id: node.id, x: event.clientX, y: event.clientY, start: doc, moved: false };
  };
  const onResizeDown = (event: PointerEvent<HTMLDivElement>, node: CanvasNode) => {
    event.stopPropagation();
    box.current?.setPointerCapture(event.pointerId);
    drag.current = { kind: 'resize', id: node.id, x: event.clientX, y: event.clientY, width: node.width, height: node.height };
  };
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    if (current.kind === 'pan') {
      setView({ ...current.view, x: current.view.x + event.clientX - current.x, y: current.view.y + event.clientY - current.y });
    } else if (current.kind === 'move') {
      current.moved = true;
      setDoc(moveNode(doc, current.id, (event.clientX - current.x) / view.k, (event.clientY - current.y) / view.k, current.start));
    } else {
      setDoc(resizeNode(doc, current.id, current.width + (event.clientX - current.x) / view.k, current.height + (event.clientY - current.y) / view.k));
    }
  };
  const onUp = () => {
    const current = drag.current;
    drag.current = null;
    if (!current || current.kind === 'pan') return;
    if (current.kind === 'move' && !current.moved) return;
    // The drag drew the board as it went; now it is kept (once, for undo).
    setHistory((list) => [...list.slice(-49), current.kind === 'move' ? current.start : doc]);
    onChange(serializeCanvas(doc));
  };
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (editing) return;
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const k = Math.min(2.5, Math.max(0.15, view.k * (event.deltaY < 0 ? 1.1 : 1 / 1.1)));
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    setView({ k, x: px - ((px - view.x) / view.k) * k, y: py - ((py - view.y) / view.k) * k });
  };
  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget && !(event.target as Element).hasAttribute('data-board-bg')) return;
    const at = toBoard(event.clientX, event.clientY);
    addAt({ type: 'text', x: at.x - 130, y: at.y - 40, width: 260, height: 120, text: '' }, true);
  };

  const selectedNode = doc.nodes.find((node) => node.id === selected) ?? null;
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));

  return (
    <div className={cn('relative overflow-hidden rounded-xl border border-border bg-surface-muted/30', className)}>
      <div className="absolute top-2 left-2 z-20 flex flex-wrap items-center gap-0.5 rounded-xl border border-border bg-surface/95 p-1 shadow-soft backdrop-blur">
        <IconButton size="sm" icon={Type} label="Kart ekle" onClick={() => addAt({ type: 'text', ...center(), width: 260, height: 120, text: '' }, true)} />
        <IconButton
          size="sm"
          icon={StickyNote}
          label="Not ekle"
          onClick={() =>
            void pickNote().then((title) => {
              if (title) addAt({ type: 'text', ...center(), width: 320, height: 240, text: `![[${title}]]` });
            })
          }
        />
        <IconButton
          size="sm"
          icon={Globe}
          label="Bağlantı kartı"
          onClick={() => {
            const url = window.prompt('Bağlantının adresi (https://…)');
            if (url && /^https?:\/\//.test(url.trim())) addAt({ type: 'link', ...center(), width: 280, height: 70, url: url.trim() });
          }}
        />
        <IconButton size="sm" icon={Group} label="Grup" onClick={() => addAt({ type: 'group', ...center(), width: 520, height: 340, label: 'Grup' })} />
        <IconButton
          size="sm"
          icon={Cable}
          label={connectMode ? 'Bağlamayı bırak' : 'İki kartı okla bağla'}
          active={connectMode}
          onClick={() => {
            setConnectMode((value) => !value);
            setConnecting(null);
          }}
        />
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <IconButton
          size="sm"
          icon={Undo2}
          label="Geri al (Ctrl+Z)"
          disabled={history.length === 0}
          onClick={() => {
            const previous = history[history.length - 1];
            if (!previous) return;
            setHistory((list) => list.slice(0, -1));
            commit(previous, false);
          }}
        />
        {selected ? (
          <>
            {selectedNode ? (
              <span className="flex items-center gap-0.5 px-1" aria-label="Renk">
                <Palette className="size-3.5 text-fg-subtle" aria-hidden />
                {Object.entries(CANVAS_COLORS).map(([key, hex]) => (
                  <button key={key} type="button" aria-label={`Renk ${key}`} onClick={() => commit(updateNode(doc, selectedNode.id, { color: selectedNode.color === key ? undefined : key }))} className={cn('size-4 rounded-full border', selectedNode.color === key ? 'border-fg' : 'border-transparent')} style={{ background: hex }} />
                ))}
              </span>
            ) : null}
            <IconButton
              size="sm"
              icon={Trash2}
              label="Seçileni sil (Delete)"
              onClick={() => {
                commit(removeItems(doc, new Set([selected])));
                setSelected(null);
              }}
            />
          </>
        ) : null}
      </div>
      {connectMode ? (
        <p className="absolute top-14 left-2 z-20 rounded-lg bg-primary px-2.5 py-1 text-xs text-on-primary">{connecting ? 'Şimdi okun gideceği karta tıkla.' : 'Okun çıkacağı karta tıkla.'}</p>
      ) : null}
      <div className="absolute right-2 bottom-2 z-20 flex gap-0.5 rounded-lg border border-border bg-surface/95 p-0.5">
        <IconButton size="sm" icon={Plus} label="Yakınlaştır" onClick={() => setView((was) => ({ ...was, k: Math.min(2.5, was.k * 1.2) }))} />
        <IconButton size="sm" icon={Minus} label="Uzaklaştır" onClick={() => setView((was) => ({ ...was, k: Math.max(0.15, was.k / 1.2) }))} />
        <IconButton size="sm" icon={Maximize} label="Sığdır" onClick={fit} />
      </div>

      <div
        ref={box}
        data-board-bg
        className="absolute inset-0 touch-none"
        style={{ backgroundImage: 'radial-gradient(circle, var(--border) 1px, transparent 1px)', backgroundSize: `${24 * view.k}px ${24 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
      >
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width="1" height="1" aria-hidden>
            <defs>
              <marker id="canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="fill-fg-muted" />
              </marker>
            </defs>
            {doc.edges.map((edge) => {
              const from = byId.get(edge.fromNode);
              const to = byId.get(edge.toNode);
              if (!from || !to) return null;
              const path = edgePath(from, to, edge);
              const color = colorOf(edge.color);
              return (
                <g key={edge.id} className="pointer-events-auto cursor-pointer" onPointerDown={(event) => (event.stopPropagation(), setSelected(edge.id))}>
                  <path d={path.d} fill="none" stroke="transparent" strokeWidth={14} />
                  <path d={path.d} fill="none" strokeWidth={selected === edge.id ? 3 : 2} markerEnd="url(#canvas-arrow)" className={color ? undefined : 'stroke-fg-muted'} style={color ? { stroke: color } : undefined} />
                  {edge.label ? (
                    <text x={path.mid.x} y={path.mid.y - 6} textAnchor="middle" className="fill-fg text-[12px]">
                      {edge.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {doc.nodes.map((node) => {
            const color = colorOf(node.color);
            const isSelected = selected === node.id || connecting === node.id;
            return (
              <div
                key={node.id}
                className={cn(
                  'absolute rounded-xl border',
                  node.type === 'group' ? 'bg-surface/30' : 'bg-surface shadow-soft',
                  isSelected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
                  connectMode && 'cursor-crosshair',
                )}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height, ...(color ? { borderColor: color, ...(node.type === 'group' ? { backgroundColor: `${color}14` } : {}) } : {}) }}
                onPointerDown={(event) => onNodeDown(event, node)}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (node.type === 'text' || node.type === 'group') setEditing(node.id);
                }}
              >
                {node.type === 'group' ? (
                  editing === node.id ? (
                    <input
                      autoFocus
                      defaultValue={node.label ?? ''}
                      aria-label="Grubun adı"
                      onBlur={(event) => {
                        commit(updateNode(doc, node.id, { label: event.target.value }));
                        setEditing(null);
                      }}
                      onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
                      className="absolute -top-7 left-0 h-6 rounded bg-surface px-1.5 text-sm font-semibold text-fg"
                    />
                  ) : (
                    <span className="absolute -top-6 left-1 text-sm font-semibold text-fg-muted">{node.label}</span>
                  )
                ) : node.type === 'text' ? (
                  editing === node.id ? (
                    <textarea
                      autoFocus
                      defaultValue={node.text ?? ''}
                      aria-label="Kartın metni"
                      onPointerDown={(event) => event.stopPropagation()}
                      onBlur={(event) => {
                        commit(updateNode(doc, node.id, { text: event.target.value }));
                        setEditing(null);
                      }}
                      onKeyDown={(event) => event.key === 'Escape' && (event.target as HTMLTextAreaElement).blur()}
                      className="h-full w-full resize-none rounded-xl bg-transparent p-3 font-mono text-[13px] text-fg outline-none"
                      placeholder="Markdown yaz: **kalın**, $formül$, [[bağlantı]], ![[Not]]…"
                    />
                  ) : (
                    <div className="h-full w-full overflow-hidden p-3 text-[13px]">{node.text?.trim() ? renderCard(node.text) : <span className="text-fg-subtle italic">Boş kart — yazmak için çift tıkla</span>}</div>
                  )
                ) : node.type === 'link' ? (
                  <a href={node.url} target="_blank" rel="noopener noreferrer nofollow" className="flex h-full items-center gap-2 p-3 text-[13px] break-all text-primary" onPointerDown={(event) => event.stopPropagation()}>
                    <Globe className="size-4 shrink-0" aria-hidden />
                    {node.url}
                  </a>
                ) : (
                  <div className="p-3 text-[13px] text-fg-muted">{node.file}</div>
                )}
                {node.type === 'group' || editing === node.id ? null : (
                  <div className="absolute right-0 bottom-0 size-3.5 cursor-se-resize" onPointerDown={(event) => onResizeDown(event, node)} aria-hidden>
                    <svg viewBox="0 0 10 10" className="size-full text-fg-subtle">
                      <path d="M 9 3 L 3 9 M 9 6 L 6 9" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                  </div>
                )}
                {node.type === 'group' && editing !== node.id ? (
                  <div className="absolute right-0 bottom-0 size-4 cursor-se-resize" onPointerDown={(event) => onResizeDown(event, node)} aria-hidden />
                ) : null}
              </div>
            );
          })}
        </div>
        {doc.nodes.length === 0 ? (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-fg-subtle">Boş bir yere çift tıkla ya da yukarıdan kart ekle.</p>
        ) : null}
      </div>
    </div>
  );
}
