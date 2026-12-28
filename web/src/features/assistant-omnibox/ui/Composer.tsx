import type { AssistantCapabilities } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { LibraryPickerDialog } from '@entities/attachment';
import { NotePickerDialog } from './NotePickerDialog';
import { REF_VISUAL, sizeLabel } from '@entities/assistant';
import { useModuleOpen } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { ArrowUp, Brain, CircleHelp, FileText, FolderOpen, ImageIcon, Paperclip, ScanText, Square, StickyNote, Type, X } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect } from 'react';
import { type ComposerDraft, type ComposerPrefill, MAX_QUESTION_CHARS, useComposer } from '../model/useComposer';
import { CapabilityBar } from './CapabilityBar';
import { MentionMenu } from './MentionMenu';

export interface ComposerHandle {
  prefill: (value: ComposerPrefill) => void;
  focus: () => void;
}

export interface ComposerProps {
  /** Whose unsent question is kept: the conversation's id, "new", or null to keep nothing (useComposer). */
  draftKey: string | null;
  today: IsoDate;
  capabilities: AssistantCapabilities;
  onCapabilitiesChange: (capabilities: AssistantCapabilities) => void;
  /** "📋 Durumu gönder": the student's state goes with the question. */
  sendState: boolean;
  onSendStateChange: (on: boolean) => void;
  onSend: (draft: ComposerDraft) => void;
  /** An answer is being written: the send button becomes "Durdur". */
  busy: boolean;
  onStop: () => void;
  /** Sending is not possible right now (the question is on its way). */
  disabled?: boolean;
  placeholder?: string;
}

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';
const MAX_HEIGHT = 240;

/**
 * Where a question is written: @ points at a course, topic, exam or task, #
 * at an attachment or a mistake-book entry, / opens a ready question. Files
 * are dropped, pasted or attached; the toggles below say what the answer may do.
 */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  { draftKey, today, capabilities, onCapabilitiesChange, sendState, onSendStateChange, onSend, busy, onStop, disabled = false, placeholder },
  ref,
) {
  const notesOpen = useModuleOpen('notes');
  const composer = useComposer({ draftKey, today, capabilities, onCapabilitiesChange, sendState, onSendStateChange, onSend, disabled: disabled || busy });
  const { textareaRef } = composer;

  useImperativeHandle(ref, () => ({ prefill: composer.prefill, focus: () => textareaRef.current?.focus() }), [composer.prefill, textareaRef]);

  // The box grows with the question, up to a few lines, then scrolls.
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(MAX_HEIGHT, element.scrollHeight)}px`;
  }, [composer.text, textareaRef]);

  useEffect(() => {
    if (!busy && !disabled) textareaRef.current?.focus();
  }, [busy, disabled, textareaRef]);

  return (
    <div className="@container relative" {...composer.dropHandlers}>
      {composer.menuOpen ? (
        <MentionMenu
          rows={composer.rows}
          highlighted={composer.highlighted}
          loading={composer.menuLoading}
          picking={composer.picking}
          pickQuery={composer.pickQuery}
          onChoose={composer.choose}
          onHover={composer.setHighlighted}
          onClose={composer.closeMenu}
        />
      ) : null}

      <div
        className={cn(
          'rounded-2xl border bg-surface shadow-raised transition-colors',
          composer.dragging ? 'border-primary ring-4 ring-primary/15' : 'border-border focus-within:border-primary/60',
        )}
      >
        {composer.intent !== 'chat' || composer.refs.length > 0 || composer.files.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {composer.intent === 'guide' ? (
              <span
                title="Rehber uygulamanın kullanımını anlatır; hiçbir şeyi değiştirmez."
                className="inline-flex h-7 items-center gap-2 rounded-full bg-primary-muted pr-1 pl-3 text-xs font-medium text-primary"
              >
                <CircleHelp className="size-3.5" aria-hidden />
                Rehber
                <button type="button" aria-label="Rehber’i kaldır" onClick={composer.clearIntent} className="rounded-full p-0.5 hover:bg-primary/10">
                  <X className="size-3" aria-hidden />
                </button>
              </span>
            ) : null}
            {composer.intent === 'feynman' ? (
              <span className="inline-flex h-7 items-center gap-2 rounded-full bg-primary-muted pr-1 pl-3 text-xs font-medium text-primary">
                <Brain className="size-3.5" aria-hidden />
                Feynman kontrolü
                <button type="button" aria-label="Feynman kontrolünü kaldır" onClick={composer.clearIntent} className="rounded-full p-0.5 hover:bg-primary/10">
                  <X className="size-3" aria-hidden />
                </button>
              </span>
            ) : null}
            {composer.refs.map((option) => {
              const visual = REF_VISUAL[option.kind];
              const Icon = visual.icon;
              return (
                <span
                  key={`${option.kind}:${option.id}`}
                  title={option.tag ? `${option.tag} · ${option.label} — ${option.detail}` : option.detail}
                  className={cn('inline-flex h-7 max-w-72 items-center gap-2 rounded-full pr-1 pl-3 text-xs font-medium', visual.tone)}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  {option.tag ? <span className="shrink-0 font-semibold tabular-nums">{option.tag}</span> : null}
                  <span className="truncate font-normal">{option.label}</span>
                  <button
                    type="button"
                    aria-label={`${option.label} işaretini kaldır`}
                    onClick={() => composer.removeRef(option)}
                    className="rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </span>
              );
            })}
            {composer.files.map((entry) => {
              const image = entry.file?.mimeType.startsWith('image/') ?? false;
              const Icon = image ? ImageIcon : FileText;
              return (
                <span
                  key={entry.key}
                  title={entry.name}
                  className="inline-flex h-7 max-w-full items-center gap-2 rounded-full border border-border bg-surface-muted pr-1 pl-3 text-xs whitespace-nowrap text-fg @md:max-w-sm"
                >
                  {entry.file ? <Icon className="size-3.5 shrink-0 text-fg-muted" aria-hidden /> : <Spinner className="size-3.5 shrink-0" />}
                  {/* Only the name gives way when room runs out; size and mark stay whole. */}
                  <span className="min-w-0 truncate">{entry.name}</span>
                  {entry.file ? <span className="shrink-0 text-fg-muted tabular-nums">{sizeLabel(entry.file.sizeBytes)}</span> : null}
                  {entry.file?.mimeType === 'application/pdf' ? (
                    <button
                      type="button"
                      onClick={() => composer.toggleTextOnly(entry.key)}
                      aria-pressed={entry.textOnly}
                      title={
                        entry.textOnly
                          ? 'El yazısı yok: asistan basılı metnini okur, taramaya ödeme yapılmaz. Tıkla: el yazısı var.'
                          : 'El yazısı var: asistan bir kez tarar (el yazısı, formül, şekil). Tıkla: el yazısı yok, yalnızca metin.'
                      }
                      className={cn(
                        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-xs leading-none font-medium',
                        entry.textOnly ? 'bg-primary-muted text-primary' : 'bg-warning-muted text-warning',
                      )}
                    >
                      {entry.textOnly ? <Type className="size-3" aria-hidden /> : <ScanText className="size-3" aria-hidden />}
                      {entry.textOnly ? 'yalnızca metin' : 'taranır'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`${entry.name} dosyasını kaldır`}
                    onClick={() => composer.removeFile(entry.key)}
                    className="shrink-0 rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        <label htmlFor="assistant-composer" className="sr-only">
          Asistana sor
        </label>
        <textarea
          id="assistant-composer"
          ref={textareaRef}
          value={composer.text}
          onChange={composer.onTextChange}
          onKeyDown={composer.onKeyDown}
          onSelect={composer.onSelect}
          onClick={composer.onSelect}
          onPaste={composer.onPaste}
          rows={1}
          maxLength={MAX_QUESTION_CHARS + 500}
          placeholder={placeholder ?? 'Sor ya da yaz…  @ ders/konu/sınav/görev · # ek/hata · / hazır sorular'}
          aria-expanded={composer.menuOpen}
          aria-autocomplete="list"
          className="block max-h-60 min-h-[52px] w-full resize-none bg-transparent px-4 pt-4 pb-2 text-sm leading-relaxed text-fg outline-none placeholder:text-fg-muted"
        />

        {/* The toggles wrap onto a second line when the box is narrow: none of them is ever cut off. */}
        <div className="flex items-end gap-2 px-3 pb-3">
          <button
            type="button"
            onClick={composer.openFilePicker}
            aria-label="Dosya ekle (PDF ya da görsel)"
            title="Dosya ekle — sürükle-bırak ya da Ctrl+V da olur"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
          >
            <Paperclip className="size-[18px]" aria-hidden />
          </button>
          <input ref={composer.fileInputRef} type="file" accept={ACCEPT} multiple hidden onChange={composer.onFileInput} />
          <button
            type="button"
            onClick={composer.openLibrary}
            aria-label="Dosyalarımdan ekle"
            title="Dosyalarımdan ekle — kütüphanendeki PDF ve fotoğraflar"
            className="-ml-2 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
          >
            <FolderOpen className="size-[18px]" aria-hidden />
          </button>
          {notesOpen ? (
            <button
              type="button"
              onClick={composer.openNotes}
              aria-label="Notlarımdan ekle"
              title="Notlarımdan ekle — kaydettiğin cevaplar ve kendi notların"
              className="-ml-2 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <StickyNote className="size-[18px]" aria-hidden />
            </button>
          ) : null}
          <div className="min-w-0 flex-1 self-center">
            <CapabilityBar value={capabilities} onChange={onCapabilitiesChange} sendState={sendState} onSendStateChange={onSendStateChange} />
          </div>
          {composer.tooLong ? (
            <span className="shrink-0 text-xs text-danger tabular-nums">
              {composer.length.toLocaleString('tr-TR')}/{MAX_QUESTION_CHARS.toLocaleString('tr-TR')}
            </span>
          ) : null}
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Durdur"
              title="Cevabı durdur"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-fg text-background shadow-soft transition-transform hover:scale-105"
            >
              <Square className="size-3.5 fill-current" aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              onClick={composer.send}
              disabled={!composer.canSend}
              aria-label="Gönder"
              title="Gönder (Enter) · yeni satır: Shift+Enter"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary shadow-soft transition-all hover:bg-primary-hover disabled:bg-surface-muted disabled:text-fg-muted disabled:shadow-none"
            >
              {composer.uploading ? <Spinner className="size-4" /> : <ArrowUp className="size-[18px]" aria-hidden />}
            </button>
          )}
        </div>
      </div>
      <LibraryPickerDialog
        open={composer.libraryOpen}
        onClose={composer.closeLibrary}
        pickedIds={composer.pickedLibraryIds}
        onPick={composer.pickLibraryFiles}
      />
      <NotePickerDialog open={composer.notesOpen} onClose={composer.closeNotes} pickedIds={composer.pickedNoteIds} onPick={composer.pickNotes} />
      {composer.dragging ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-primary-muted/70 text-sm font-medium text-primary">
          Dosyaları buraya bırak — PDF ya da görsel
        </div>
      ) : null}
    </div>
  );
});
