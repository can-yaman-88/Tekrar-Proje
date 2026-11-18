import { attachmentKeys, attachmentRepository } from '@entities/attachment';
import { rowLinkText } from '@domain/note-links';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, IconButton } from '@shared/ui';
import { Eraser, PenLine, Trash2, Undo2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { type PointerEvent, useCallback, useEffect, useRef, useState } from 'react';

interface Stroke {
  color: string;
  width: number;
  erase: boolean;
  points: { x: number; y: number; p: number }[];
}

const COLORS = ['#111827', '#2563eb', '#dc2626', '#16a34a', '#d97706'];
const WIDTH = 1200;
const HEIGHT = 700;

export interface SketchDialogProps {
  /** Where the picture is kept in the library: the note's place (a project's note keeps it in the project). */
  place: { topicId: string | null; courseId: string | null; projectId?: string | null; projectPageId?: string | null };
  onClose: () => void;
  /** The Markdown that shows it in the note: the embed, and the transcript when one was asked for. */
  onDone: (markdown: string) => void;
}

function draw(context: CanvasRenderingContext2D, strokes: readonly Stroke[]) {
  context.clearRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.strokeStyle = stroke.erase ? '#ffffff' : stroke.color;
    for (let i = 1; i < stroke.points.length; i++) {
      const a = stroke.points[i - 1];
      const b = stroke.points[i];
      if (!a || !b) continue;
      context.lineWidth = stroke.width * (stroke.erase ? 6 : 0.6 + b.p * 0.8);
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
  }
}

/** The text a vision model read out of a stored picture (kept for every later use), or null. */
async function transcriptOf(attachmentId: string): Promise<string | null> {
  await attachmentRepository.scan(attachmentId);
  const file = (await attachmentRepository.library()).find((one) => one.id === attachmentId);
  if (!file?.contentSha256) return null;
  const texts = await attachmentRepository.keptText(file.contentSha256);
  return texts.find((text) => text.method === 'ocr')?.body.trim() || null;
}

/**
 * The sketch block: a pad to draw on with a pen or a finger (pressure kept),
 * saved as a picture of the library on the note's place and embedded in the
 * note — and, when asked, read by the vision model so its handwriting
 * becomes text under it (and is searchable).
 */
export function SketchDialog({ place, onClose, onDone }: SketchDialogProps) {
  const queryClient = useQueryClient();
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const current = useRef<Stroke | null>(null);
  const [color, setColor] = useState(COLORS[0] ?? '#111827');
  const [width, setWidth] = useState(3);
  const [erase, setErase] = useState(false);
  const [ocr, setOcr] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const redraw = useCallback((list: readonly Stroke[]) => {
    const context = canvas.current?.getContext('2d');
    if (context) draw(context, list);
  }, []);
  useEffect(() => redraw(strokes), [redraw, strokes]);

  const pointOf = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * WIDTH, y: ((event.clientY - box.top) / box.height) * HEIGHT, p: event.pressure > 0 ? event.pressure : 0.5 };
  };
  const onDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    current.current = { color, width, erase, points: [pointOf(event)] };
  };
  const onMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const stroke = current.current;
    if (!stroke) return;
    stroke.points.push(pointOf(event));
    redraw([...strokes, stroke]);
  };
  const onUp = () => {
    const stroke = current.current;
    current.current = null;
    if (stroke && stroke.points.length > 1) setStrokes((list) => [...list, stroke]);
  };

  const save = async () => {
    const element = canvas.current;
    if (!element || strokes.length === 0) return;
    setBusy('Kaydediliyor…');
    try {
      const blob = await new Promise<Blob | null>((resolve) => element.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Çizim kaydedilemedi.');
      const id = crypto.randomUUID();
      const title = `Eskiz ${new Date().toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
      const file = new File([blob], `${title}.png`, { type: 'image/png' });
      await attachmentRepository.add({
        id,
        topicId: place.projectId ? null : place.topicId,
        taskId: null,
        courseId: place.projectId || place.topicId ? null : place.courseId,
        projectId: place.projectId ?? null,
        projectPageId: place.projectId ? (place.projectPageId ?? null) : null,
        kind: 'file',
        title,
        url: null,
        file,
        mimeType: 'image/png',
        sizeBytes: file.size,
      });
      // The library learns of the picture before the note shows it.
      await Promise.all([queryClient.invalidateQueries({ queryKey: attachmentKeys.all }), queryClient.invalidateQueries({ queryKey: ['assistant', 'mentionables'] })]);
      let markdown = `!${rowLinkText('file', id, title)}`;
      if (ocr) {
        setBusy('El yazısı okunuyor…');
        const text = await transcriptOf(id).catch(() => null);
        markdown += text ? `\n\n> [!not]- El yazısı (yazıya çevrildi)\n> ${text.replace(/\n+/g, '\n> ')}` : '';
        if (!text) showToast('Çizim kaydedildi; yazı okunamadı (model ya da hız sınırı).', 'info');
      }
      onDone(markdown);
      onClose();
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title="Eskiz"
      description="Kalemle ya da parmakla çiz; resim, notun yerinde Dosyalar'a kaydedilir ve nota gömülür."
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-sm text-fg">
            <input type="checkbox" className="size-4 accent-primary" checked={ocr} onChange={(event) => setOcr(event.target.checked)} />
            El yazısını yazıya çevir (OCR)
          </label>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button onClick={() => void save()} loading={busy !== null} disabled={strokes.length === 0}>
            {busy ?? 'Nota ekle'}
          </Button>
        </>
      }
    >
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {COLORS.map((one) => (
          <button
            key={one}
            type="button"
            aria-label={`Renk ${one}`}
            aria-pressed={!erase && color === one}
            onClick={() => {
              setColor(one);
              setErase(false);
            }}
            className={cn('size-7 rounded-full border-2', !erase && color === one ? 'border-primary' : 'border-transparent')}
            style={{ background: one }}
          />
        ))}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <IconButton size="sm" icon={PenLine} label="Kalem" active={!erase} onClick={() => setErase(false)} />
        <IconButton size="sm" icon={Eraser} label="Silgi" active={erase} onClick={() => setErase(true)} />
        <input type="range" min={1} max={10} value={width} onChange={(event) => setWidth(Number(event.target.value))} aria-label="Kalınlık" className="w-24 accent-primary" />
        <span className="flex-1" />
        <IconButton size="sm" icon={Undo2} label="Geri al" onClick={() => setStrokes((list) => list.slice(0, -1))} disabled={strokes.length === 0} />
        <IconButton size="sm" icon={Trash2} label="Temizle" onClick={() => setStrokes([])} disabled={strokes.length === 0} />
      </div>
      <canvas
        ref={canvas}
        width={WIDTH}
        height={HEIGHT}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className="w-full touch-none rounded-xl border border-border bg-white"
        style={{ aspectRatio: `${WIDTH} / ${HEIGHT}`, cursor: erase ? 'cell' : 'crosshair' }}
        aria-label="Çizim alanı"
      />
    </Dialog>
  );
}
