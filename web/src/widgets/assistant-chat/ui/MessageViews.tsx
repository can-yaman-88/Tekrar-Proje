import { type CanvasArtifact, isAnswerInProgress, isDocumentArtifact, STUDY_MATERIAL_LABELS } from '@contracts/assistant.contract';
import { type AssistantMessage, type ComposerFile, type Mentionables, openChatFile, REF_VISUAL } from '@entities/assistant';
import { useModuleOpen } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Markdown } from '@shared/ui/markdown';
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Copy,
  FileText,
  ImageIcon,
  Layers,
  Maximize2,
  Microscope,
  NotebookPen,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  StickyNote,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { notePath } from '@shared/config';
import { useChatActions } from '@features/assistant-cards';
import { AssistantCardView, CitationBadge } from '@features/assistant-cards';
import { AnswerTimeline } from './AnswerTimeline';

/** "1 / 3" between siblings: the other answers to a question, the other versions of a question. */
export function BranchSwitcher({ index, count, onSwitch }: { index: number; count: number; onSwitch: (index: number) => void }) {
  if (count <= 1) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-xs text-fg-muted tabular-nums">
      <button type="button" aria-label="Önceki sürüm" disabled={index === 0} onClick={() => onSwitch(index - 1)} className="rounded p-0.5 hover:bg-surface-hover disabled:opacity-40">
        <ChevronLeft className="size-3.5" aria-hidden />
      </button>
      {index + 1} / {count}
      <button type="button" aria-label="Sonraki sürüm" disabled={index === count - 1} onClick={() => onSwitch(index + 1)} className="rounded p-0.5 hover:bg-surface-hover disabled:opacity-40">
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

const refLabel = (mentionables: Mentionables | undefined, kind: string, id: string, known?: ReadonlyMap<string, string>): string => {
  // Past exam questions and cards are not among the @ rows: their kind names them.
  if (kind === 'question') return 'çıkmış soru';
  if (kind === 'card') return 'kart';
  // A quiz is an answer of the conversation: the conversation names it.
  if (kind === 'quiz') return known?.get(id) ?? 'sınav notları';
  if (!mentionables) return '…';
  const found =
    kind === 'course'
      ? mentionables.courses.find((row) => row.id === id)?.name
      : kind === 'topic'
        ? mentionables.topics.find((row) => row.id === id)?.title
        : kind === 'exam'
          ? mentionables.exams.find((row) => row.id === id)?.title
          : kind === 'task'
            ? mentionables.tasks.find((row) => row.id === id)?.title
            : kind === 'attachment'
              ? mentionables.attachments.find((row) => row.id === id)?.title
              : kind === 'mistake'
                ? mentionables.mistakes.find((row) => row.id === id)?.body
                : kind === 'note'
                  ? mentionables.notes.find((row) => row.id === id)?.title
                  : undefined;
  return found ?? 'silinmiş';
};

async function openFile(file: ComposerFile) {
  try {
    const { url } = await openChatFile(file.id);
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (error) {
    showToast(describeError(error).message, 'danger');
  }
}

export function QuestionBubble({
  message,
  files,
  mentionables,
  siblings,
  onSwitch,
  onEdit,
  known,
}: {
  message: AssistantMessage;
  files: ComposerFile[];
  mentionables: Mentionables | undefined;
  siblings: { index: number; count: number };
  onSwitch: (index: number) => void;
  onEdit: () => void;
  /** Names the conversation itself knows: its quizzes, by their answer's id. */
  known?: ReadonlyMap<string, string>;
}) {
  const actions = useChatActions();
  return (
    <div className="group flex flex-col items-end gap-2">
      {message.intent !== 'chat' || message.contextRefs.length > 0 || files.length > 0 ? (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
          {message.intent === 'feynman' ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-primary-muted px-2 text-xs font-medium text-primary">
              <Brain className="size-3" aria-hidden /> Feynman kontrolü
            </span>
          ) : null}
          {message.intent === 'guide' ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-primary-muted px-2 text-xs font-medium text-primary">
              <CircleHelp className="size-3" aria-hidden /> Rehber
            </span>
          ) : null}
          {message.contextRefs.map((ref) => {
            const visual = REF_VISUAL[ref.kind];
            const Icon = visual.icon;
            const label = refLabel(mentionables, ref.kind, ref.id, known);
            return (
              <span
                key={`${ref.kind}:${ref.id}`}
                title={ref.tag ? `${ref.tag} · ${label}` : label}
                className={cn('inline-flex h-6 max-w-64 items-center gap-1 rounded-full px-2 text-xs font-medium', visual.tone)}
              >
                <Icon className="size-3 shrink-0" aria-hidden />
                {ref.tag ? <span className="shrink-0 font-semibold tabular-nums">{ref.tag}</span> : null}
                <span className="truncate font-normal">{label}</span>
              </span>
            );
          })}
          {files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => void openFile(file)}
              className="inline-flex h-6 max-w-56 items-center gap-1 rounded-full border border-border bg-surface px-2 text-xs text-fg hover:border-primary/40"
            >
              {file.mimeType.startsWith('image/') ? <ImageIcon className="size-3 shrink-0" aria-hidden /> : <FileText className="size-3 shrink-0" aria-hidden />}
              <span className="truncate">{file.filename}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-on-primary shadow-soft">
        {message.content}
      </div>
      <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <BranchSwitcher index={siblings.index} count={siblings.count} onSwitch={onSwitch} />
        <button
          type="button"
          onClick={onEdit}
          disabled={actions.busy}
          title="Düzenle ve yeniden sor — yeni bir dal açılır"
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-40"
        >
          <Pencil className="size-3" aria-hidden /> Düzenle
        </button>
      </div>
    </div>
  );
}

const CANVAS_LABEL = (artifact: CanvasArtifact): { icon: typeof FileText; label: string } => {
  switch (artifact.kind) {
    case 'material':
      return { icon: FileText, label: `${STUDY_MATERIAL_LABELS[artifact.materialKind]}: ${artifact.title}` };
    case 'quiz':
      return { icon: ClipboardCheck, label: `${artifact.mode === 'mixed_set' ? 'Karışık set' : 'Mini sınav'}: ${artifact.title}${artifact.result ? ` · ${artifact.result.correct}/${artifact.result.total}` : ''}` };
    case 'feynman_review':
      return { icon: NotebookPen, label: `Feynman kontrolü · kapsama %${artifact.coverage}` };
    case 'research_report':
      return { icon: Microscope, label: `Araştırma raporu: ${artifact.question}` };
  }
};

export function AnswerBlock({
  message,
  last = false,
  siblings,
  onSwitch,
  onRegenerate,
  onKeep,
  keptNoteId = null,
}: {
  message: AssistantMessage;
  /** The newest answer of the branch: "Karta çevir" turns this one into cards. */
  last?: boolean;
  siblings: { index: number; count: number };
  onSwitch: (index: number) => void;
  onRegenerate: () => void;
  /** "Not olarak kaydet": the answer kept as a note of the library. */
  onKeep?: () => void;
  /** The note this answer was kept as, when it was. */
  keptNoteId?: string | null;
}) {
  const actions = useChatActions();
  const cardsOpen = useModuleOpen('cards');
  const [copied, setCopied] = useState(false);
  const live = isAnswerInProgress(message.status);
  const citations = new Map(message.citations.map((citation) => [citation.ref, citation]));
  const canvas = message.canvas ? CANVAS_LABEL(message.canvas) : null;
  const replies = message.cards.filter((card) => card.type === 'quick_replies');

  return (
    <div className="group flex gap-3">
      <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-primary to-primary-hover text-on-primary shadow-soft">
        <Brain className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        {/* In the order it happened: the steps and what they found, then the answer itself at the bottom. */}
        <AnswerTimeline messageId={message.id} trace={message.trace} cards={message.cards} live={live} hasReport={message.canvas?.kind === 'research_report'} createdAt={message.createdAt} />

        {canvas && message.canvas ? (
          <div className="flex w-full items-stretch overflow-hidden rounded-xl border border-primary/30 bg-linear-to-r from-primary-muted/70 to-surface transition-colors hover:border-primary">
            <button type="button" onClick={() => actions.openCanvas(message.id)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-on-primary">
                <canvas.icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-fg">{canvas.label}</span>
                <span className="block text-xs text-fg-muted">Çalışma tuvalinde aç</span>
              </span>
              <PanelRightOpen className="size-4 shrink-0 text-fg-muted" aria-hidden />
            </button>
            {isDocumentArtifact(message.canvas) || message.canvas.kind === 'quiz' ? (
              <button
                type="button"
                onClick={() => (message.canvas?.kind === 'quiz' ? actions.openQuiz(message.id) : actions.openDocument(message.id))}
                title="Tam sayfa görüntüle"
                className="flex shrink-0 items-center gap-2 border-l border-primary/20 px-4 text-xs font-medium text-primary hover:bg-primary-muted"
              >
                <Maximize2 className="size-4" aria-hidden />
                <span className="hidden sm:inline">Tam sayfa</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {message.content ? (
          <Markdown renderCitation={(ref) => <CitationBadge refName={ref} citation={citations.get(ref)} />}>{message.content}</Markdown>
        ) : null}

        {message.status === 'failed' ? (
          <div className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-muted px-3 py-2 text-sm text-fg">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            <span className="flex-1">{message.error ?? 'Cevap yazılamadı.'}</span>
            <button type="button" onClick={onRegenerate} disabled={actions.busy} className="shrink-0 text-xs font-medium text-danger hover:underline disabled:opacity-50">
              Tekrar dene
            </button>
          </div>
        ) : null}
        {message.status === 'cancelled' ? <p className="text-xs text-fg-muted italic">Durduruldu.</p> : null}

        {replies.map((card) => (
          <AssistantCardView key={card.id} messageId={message.id} card={card} hasReport={false} />
        ))}

        {!live ? (
          <div className="flex items-center gap-1 text-fg-muted opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <BranchSwitcher index={siblings.index} count={siblings.count} onSwitch={onSwitch} />
            <button
              type="button"
              title="Kopyala"
              aria-label="Cevabı kopyala"
              onClick={() => {
                void navigator.clipboard.writeText(message.content).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1_500);
                });
              }}
              className="rounded-md p-1 hover:bg-surface-hover hover:text-fg"
            >
              {copied ? <ClipboardCheck className="size-3.5 text-success" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            </button>
            <button
              type="button"
              title="Başka bir cevap — aynı soru yeniden cevaplanır, eskisi kaybolmaz"
              aria-label="Yeniden üret"
              disabled={actions.busy}
              onClick={onRegenerate}
              className="rounded-md p-1 hover:bg-surface-hover hover:text-fg disabled:opacity-40"
            >
              <RefreshCw className="size-3.5" aria-hidden />
            </button>
            {onKeep && message.status === 'complete' && message.content.trim().length > 0 ? (
              keptNoteId ? (
                <Link
                  to={notePath(keptNoteId)}
                  title="Bu cevap not olarak kaydedildi; notu aç"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-warning hover:bg-surface-hover"
                >
                  <StickyNote className="size-3.5" aria-hidden />
                  Notlarda
                </Link>
              ) : (
                <button
                  type="button"
                  title="Bu cevabı notlarına kaydet: Dosyalar’da, konunun ve görevin sayfasında “Notlar” olarak durur"
                  aria-label="Not olarak kaydet"
                  onClick={onKeep}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:bg-surface-hover hover:text-fg"
                >
                  <StickyNote className="size-3.5" aria-hidden />
                  Not olarak kaydet
                </button>
              )
            ) : null}
            {last && cardsOpen && message.status === 'complete' && message.content.trim().length > 40 ? (
              <button
                type="button"
                title="Bu cevaptan taslak kartlar yazılır; Kartlar'da onaylarsın"
                aria-label="Karta çevir"
                disabled={actions.busy}
                onClick={() =>
                  actions.ask({ text: 'Son cevabını kartlara çevir: önemli tanımlar, formüller ve adımlar.', needs: 'files', send: true })
                }
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:bg-surface-hover hover:text-fg disabled:opacity-40"
              >
                <Layers className="size-3.5" aria-hidden />
                Karta çevir
              </button>
            ) : null}
            {message.usage ? (
              <span className="ml-1 text-xs tabular-nums">
                {message.usage.model.split('/').pop()} · {(message.usage.durationMs / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sn
                {message.usage.tokensPerSecond ? ` · ${Math.round(message.usage.tokensPerSecond)} tok/sn` : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
