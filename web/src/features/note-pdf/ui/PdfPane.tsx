import { ATTACHMENT_BUCKET, attachmentRepository } from '@entities/attachment';
import { BASE_PATH, filePath } from '@shared/config';
import { Button, IconButton, Spinner } from '@shared/ui';
import { ExternalLink, Quote, X, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './pdf.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfPaneProps {
  file: { id: string; title: string; storagePath: string };
  /** The page to open on. */
  page: number | null;
  /** Selected text and the page it is on, for the note. */
  onQuote: (text: string, page: number) => void;
  onClose: () => void;
}

/** One page: drawn when it comes near the view, its text layer over it so words can be selected. */
function PdfPageView({ doc, number, scale, root }: { doc: pdfjs.PDFDocumentProxy; number: number; scale: number; root: RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const text = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    let alive = true;
    void doc.getPage(number).then((page) => {
      if (!alive) return;
      const viewport = page.getViewport({ scale });
      setSize({ width: viewport.width, height: viewport.height });
    });
    return () => {
      alive = false;
    };
  }, [doc, number, scale]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watcher = new IntersectionObserver((entries) => setNear(entries.some((entry) => entry.isIntersecting)), { root: root.current, rootMargin: '600px 0px' });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !size) return;
    let alive = true;
    let task: pdfjs.RenderTask | null = null;
    let layer: pdfjs.TextLayer | null = null;
    void doc.getPage(number).then(async (page) => {
      if (!alive || !canvas.current || !text.current) return;
      const viewport = page.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      canvas.current.width = Math.floor(viewport.width * ratio);
      canvas.current.height = Math.floor(viewport.height * ratio);
      task = page.render({ canvas: canvas.current, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await task.promise.catch(() => undefined);
      if (!alive || !text.current) return;
      text.current.replaceChildren();
      layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text.current, viewport });
      await layer.render().catch(() => undefined);
    });
    return () => {
      alive = false;
      task?.cancel();
      layer?.cancel();
    };
  }, [doc, near, number, scale, size]);

  return (
    <div
      ref={box}
      data-page={number}
      className="pdf-page relative mx-auto mb-3 bg-white shadow-soft"
      style={{ width: size?.width ?? 600, height: size?.height ?? 800, ['--scale-factor' as string]: scale, ['--total-scale-factor' as string]: scale }}
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden />
      <div ref={text} className="textLayer" />
      <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 translate-y-full text-[10px] text-fg-subtle">{number}</span>
    </div>
  );
}

/**
 * A library PDF beside the note: its pages drawn by pdf.js with their text
 * selectable; selected words go into the note as a quote that links back to
 * the page ([[file:<id>#s=12]]).
 */
export default function PdfPane({ file, page, onQuote, onClose }: PdfPaneProps) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [scale, setScale] = useState(1.1);
  const [current, setCurrent] = useState(page ?? 1);
  const [selection, setSelection] = useState<{ text: string; page: number; top: number; left: number } | null>(null);

  useEffect(() => {
    let alive = true;
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    void (async () => {
      try {
        const url = await attachmentRepository.signedUrl(ATTACHMENT_BUCKET, file.storagePath);
        if (!alive) return;
        task = pdfjs.getDocument({ url });
        const loaded = await task.promise;
        if (alive) setDoc(loaded);
      } catch (error) {
        if (alive) setProblem(error instanceof Error ? error.message : 'PDF açılamadı.');
      }
    })();
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [file.storagePath]);

  // The page to open on, once the pages have their size.
  useEffect(() => {
    if (!doc || !page) return;
    const timer = setTimeout(() => scroller.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start' }), 300);
    return () => clearTimeout(timer);
  }, [doc, page]);

  useEffect(() => {
    const read = () => {
      const selected = document.getSelection();
      const root = scroller.current;
      if (!selected || selected.isCollapsed || !root || selected.rangeCount === 0 || !root.contains(selected.anchorNode)) {
        setSelection(null);
        return;
      }
      const words = selected.toString().trim();
      const pageElement = (selected.anchorNode instanceof Element ? selected.anchorNode : selected.anchorNode?.parentElement)?.closest('[data-page]');
      const number = Number(pageElement?.getAttribute('data-page') ?? current);
      if (words.length < 2) {
        setSelection(null);
        return;
      }
      const rect = selected.getRangeAt(0).getBoundingClientRect();
      setSelection({ text: words, page: number, top: Math.max(8, rect.top - 44), left: Math.min(window.innerWidth - 220, Math.max(8, rect.left)) });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(read, 150);
    };
    document.addEventListener('selectionchange', later);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', later);
    };
  }, [current]);

  const onScroll = () => {
    const root = scroller.current;
    if (!root) return;
    const middle = root.getBoundingClientRect().top + 120;
    const pages = [...root.querySelectorAll<HTMLElement>('[data-page]')];
    const seen = pages.find((element) => element.getBoundingClientRect().bottom > middle);
    if (seen) setCurrent(Number(seen.dataset.page));
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface-muted/40">
      <div className="flex items-center gap-1.5 border-b border-border bg-surface px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg" title={file.title}>
          {file.title}
        </span>
        <span className="text-xs text-fg-muted tabular-nums">
          s. {current}
          {doc ? ` / ${doc.numPages}` : ''}
        </span>
        <IconButton size="sm" icon={ZoomOut} label="Küçült" onClick={() => setScale((value) => Math.max(0.6, value - 0.15))} />
        <IconButton size="sm" icon={ZoomIn} label="Büyüt" onClick={() => setScale((value) => Math.min(2.4, value + 0.15))} />
        <a href={`${BASE_PATH}${filePath(file.id)}`} target="_blank" rel="noreferrer" aria-label="Dosya sayfasında aç">
          <IconButton size="sm" icon={ExternalLink} label="Dosya sayfasında aç" />
        </a>
        <IconButton size="sm" icon={X} label="PDF'i kapat" onClick={onClose} />
      </div>
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto px-3 py-4">
        {problem ? <p className="text-sm text-danger">{problem}</p> : null}
        {!doc && !problem ? (
          <div className="flex items-center gap-2 text-sm text-fg-muted">
            <Spinner /> PDF yükleniyor…
          </div>
        ) : null}
        {doc ? Array.from({ length: doc.numPages }, (_, index) => <PdfPageView key={`${index + 1}-${scale}`} doc={doc} number={index + 1} scale={scale} root={scroller} />) : null}
      </div>
      {selection
        ? createPortal(
            <div className="fixed z-50" style={{ top: selection.top, left: selection.left }} onMouseDown={(event) => event.preventDefault()}>
              <Button
                size="sm"
                icon={Quote}
                onClick={() => {
                  onQuote(selection.text, selection.page);
                  document.getSelection()?.removeAllRanges();
                  setSelection(null);
                }}
              >
                Nota alıntıla (s. {selection.page})
              </Button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
