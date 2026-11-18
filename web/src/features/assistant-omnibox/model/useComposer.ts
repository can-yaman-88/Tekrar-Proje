import {
  ASSISTANT_SLASH_TEMPLATES,
  type AssistantCapabilities,
  type AssistantIntent,
  type AssistantSlashTemplate,
  type ContextRef,
} from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { nextRefTag, removeRefTag } from '@domain/ref-tags';
import { describeFile, type LibraryFile } from '@entities/attachment';
import type { Note } from '@entities/note';
import {
  type ComposerDraftValue,
  type ComposerFile,
  type MentionOption,
  mentionOptions,
  pickOptions,
  readComposerDraft,
  saveComposerDraft,
  useMentionables,
  useRemoveChatFile,
  useUploadChatFile,
} from '@entities/assistant';
import { addDays, formatDayShort, formatRelativeDay } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { isBoolean, localStore } from '@shared/lib/storage';
import { showToast } from '@shared/lib/toast';
import { type ChangeEvent, type ClipboardEvent, type DragEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { labelsToTags, tagRefs } from './tags';
import { type ActiveTrigger, activeTrigger, replaceTrigger } from './trigger';

export const MAX_QUESTION_CHARS = 8_000;
const MAX_FILES = 10;
const MAX_REFS = 20;

/** What leaves the composer when the student sends. */
export interface ComposerDraft {
  text: string;
  intent: AssistantIntent;
  contextRefs: ContextRef[];
  fileIds: string[];
  /** Of those, the PDFs marked "el yazısı yok": read from their text layer, never scanned. */
  textOnlyFileIds?: string[];
  /**
   * Toggles turned on for this very question (a starter card sent at once):
   * the page's own values would only catch up on the next render.
   */
  capabilities?: AssistantCapabilities;
  sendState?: boolean;
}

/** A text the composer is handed from outside: a starter card, the canvas, a quick reply. */
export interface ComposerPrefill {
  text: string;
  intent?: AssistantIntent;
  needs?: keyof AssistantCapabilities | null;
  /** The question needs the student's state: "📋 Durumu gönder" is turned on. */
  state?: boolean;
  refs?: MentionOption[];
  /** Sent at once rather than left in the box. */
  send?: boolean;
  /** A new value each time, so the same text can be handed twice. */
  nonce: number;
}

/** One row of the menu under the caret: a reference, a "/" template, or what a template asks for. */
export type MenuRow =
  | { kind: 'mention'; option: MentionOption }
  | { kind: 'template'; template: AssistantSlashTemplate }
  | { kind: 'pick'; option: MentionOption };

interface PendingFile {
  key: string;
  name: string;
  file: ComposerFile | null;
  error: string | null;
  /** A PDF marked "el yazısı yok": the assistant reads its text layer and never pays to scan it. */
  textOnly: boolean;
}

/** The last choice of "el yazısı yok" for a dropped PDF: most students drop the same kind of file again. */
const TEXT_ONLY_KEY = 'tekrar.assistant.pdf-text-only';

export interface ComposerOptions {
  /**
   * Whose unsent question the box holds: the conversation's id, or "new". It
   * is kept in this browser while it is written, so leaving the page (or
   * opening another conversation) does not lose it. null keeps nothing — a
   * question being edited is not a draft of its own.
   */
  draftKey: string | null;
  today: IsoDate;
  capabilities: AssistantCapabilities;
  onCapabilitiesChange: (capabilities: AssistantCapabilities) => void;
  sendState: boolean;
  onSendStateChange: (on: boolean) => void;
  onSend: (draft: ComposerDraft) => void;
  disabled: boolean;
}

const toContextRef = (ref: MentionOption): ContextRef => ({ kind: ref.kind, id: ref.id, ...(ref.tag ? { tag: ref.tag } : {}) });

const pendingOf = (draft: ComposerDraftValue | null): PendingFile[] =>
  (draft?.files ?? []).map((entry) => ({ key: crypto.randomUUID(), name: entry.name, file: entry.file, error: null, textOnly: entry.textOnly }));

/** The day picker of "/gunu-bosalt": today and the six days after it. */
function dayOptions(today: IsoDate, query: string): MentionOption[] {
  const term = query.trim().toLocaleLowerCase('tr');
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addDays(today, offset);
    const relative = formatRelativeDay(date, today);
    return {
      kind: 'task' as const,
      id: date,
      label: `${formatDayShort(date)} (${relative})`,
      detail: relative,
      group: 'Günler',
    };
  }).filter((option) => !term || option.label.toLocaleLowerCase('tr').includes(term));
}

export function useComposer({ draftKey, today, capabilities, onCapabilitiesChange, sendState, onSendStateChange, onSend, disabled }: ComposerOptions) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [initial] = useState(() => (draftKey === null ? null : readComposerDraft(draftKey)));
  const [text, setText] = useState(() => initial?.text ?? '');
  const [caret, setCaret] = useState(0);
  const [refs, setRefs] = useState<MentionOption[]>(() => initial?.refs ?? []);
  const [intent, setIntent] = useState<AssistantIntent>(() => initial?.intent ?? 'chat');
  const [files, setFiles] = useState<PendingFile[]>(() => pendingOf(initial));
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [picking, setPicking] = useState<AssistantSlashTemplate | null>(null);
  const [pickQuery, setPickQuery] = useState('');

  // Another conversation: its own unsent question comes back into the box. Swapped
  // while rendering, so the box never saves one conversation's words under another's key.
  const [shownKey, setShownKey] = useState(draftKey);
  if (shownKey !== draftKey) {
    setShownKey(draftKey);
    if (draftKey !== null) {
      const draft = readComposerDraft(draftKey);
      setText(draft?.text ?? '');
      setRefs(draft?.refs ?? []);
      setIntent(draft?.intent ?? 'chat');
      setFiles(pendingOf(draft));
      setCaret(0);
      setDismissedAt(null);
      setPicking(null);
      setPickQuery('');
      setActiveIndex(0);
    }
  }
  useEffect(() => {
    if (draftKey === null) return;
    saveComposerDraft(draftKey, {
      text,
      refs,
      intent,
      files: files.flatMap((entry) => (entry.file ? [{ name: entry.name, file: entry.file, textOnly: entry.textOnly }] : [])),
    });
  }, [draftKey, files, intent, refs, text]);
  const [dragging, setDragging] = useState(false);
  const mentionables = useMentionables(today);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const upload = useUploadChatFile();
  const remove = useRemoveChatFile();

  const trigger: ActiveTrigger | null = useMemo(() => {
    const found = activeTrigger(text, caret);
    return found && found.start !== dismissedAt ? found : null;
  }, [text, caret, dismissedAt]);

  const rows: MenuRow[] = useMemo(() => {
    if (picking) {
      if (picking.pick === 'day') return dayOptions(today, pickQuery).map((option) => ({ kind: 'pick' as const, option }));
      if (!mentionables.data || picking.pick === null) return [];
      return pickOptions(mentionables.data, picking.pick, today, pickQuery).map((option) => ({ kind: 'pick' as const, option }));
    }
    if (!trigger) return [];
    if (trigger.trigger === '/') {
      const term = trigger.query.toLocaleLowerCase('tr');
      return ASSISTANT_SLASH_TEMPLATES.filter(
        (template) => template.command.slice(1).includes(term) || template.label.toLocaleLowerCase('tr').includes(term),
      ).map((template) => ({ kind: 'template' as const, template }));
    }
    if (!mentionables.data) return [];
    return mentionOptions(mentionables.data, trigger.trigger, trigger.query).map((option) => ({ kind: 'mention' as const, option }));
  }, [picking, pickQuery, trigger, mentionables.data, today]);

  const menuOpen = picking !== null || (trigger !== null && (rows.length > 0 || mentionables.isPending));
  const highlighted = Math.min(activeIndex, Math.max(0, rows.length - 1));

  const focusAt = useCallback((position: number) => {
    requestAnimationFrame(() => {
      const element = textareaRef.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(position, position);
      setCaret(position);
    });
  }, []);

  /**
   * The tag a pick goes by in the sentence ("T1"): the one it already has
   * when it was picked before, else the next free one of its kind.
   */
  const tagFor = useCallback(
    (option: MentionOption): string =>
      refs.find((ref) => ref.id === option.id && ref.kind === option.kind)?.tag ??
      nextRefTag(
        option.kind,
        refs.map((ref) => ref.tag),
      ),
    [refs],
  );

  const addRef = useCallback((option: MentionOption) => {
    setRefs((current) => (current.some((ref) => ref.id === option.id && ref.kind === option.kind) || current.length >= MAX_REFS ? current : [...current, option]));
  }, []);

  const turnOn = useCallback(
    (needs: keyof AssistantCapabilities | null | undefined) => {
      if (needs && !capabilities[needs]) onCapabilitiesChange({ ...capabilities, [needs]: true });
    },
    [capabilities, onCapabilitiesChange],
  );
  const turnOnState = useCallback(
    (needed: boolean | undefined) => {
      if (needed && !sendState) onSendStateChange(true);
    },
    [onSendStateChange, sendState],
  );

  const applyTemplate = useCallback(
    (template: AssistantSlashTemplate, choice: MentionOption | null) => {
      // A picked row is a chip, and the sentence names it by its tag; a day is just words.
      const pointed = choice && template.pick !== 'day' ? { ...choice, tag: tagFor(choice) } : null;
      const filled = template.prompt.replace('{seçim}', pointed?.tag ?? choice?.label ?? '');
      setText(filled);
      setIntent(template.intent);
      turnOn(template.needs);
      turnOnState(template.state);
      if (pointed) addRef(pointed);
      setPicking(null);
      setPickQuery('');
      setActiveIndex(0);
      focusAt(filled.length);
    },
    [addRef, focusAt, tagFor, turnOn, turnOnState],
  );

  const choose = useCallback(
    (row: MenuRow) => {
      if (row.kind === 'template') {
        if (row.template.pick === null) applyTemplate(row.template, null);
        else {
          setPicking(row.template);
          setPickQuery('');
          setActiveIndex(0);
        }
        return;
      }
      if (row.kind === 'pick') {
        if (picking) applyTemplate(picking, row.option);
        return;
      }
      if (!trigger) return;
      // The chip carries the name; the sentence gets the short tag ("T1").
      const tag = tagFor(row.option);
      const next = replaceTrigger(text, trigger, caret, `${tag} `);
      setText(next.text);
      addRef({ ...row.option, tag });
      setActiveIndex(0);
      focusAt(next.caret);
    },
    [addRef, applyTemplate, caret, focusAt, picking, tagFor, text, trigger],
  );

  const closeMenu = useCallback(() => {
    if (picking) {
      setPicking(null);
      setPickQuery('');
      return;
    }
    if (trigger) setDismissedAt(trigger.start);
  }, [picking, trigger]);

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      const incoming = Array.from(list).slice(0, Math.max(0, MAX_FILES - files.length));
      if (list.length > incoming.length) showToast(`Bir mesaja en çok ${MAX_FILES} dosya eklenebilir.`, 'danger');
      for (const file of incoming) {
        const key = crypto.randomUUID();
        const textOnly = localStore.get(TEXT_ONLY_KEY, false, isBoolean);
        setFiles((current) => [...current, { key, name: file.name || 'görsel', file: null, error: null, textOnly }]);
        upload.mutate(file, {
          onSuccess: (stored) => setFiles((current) => current.map((entry) => (entry.key === key ? { ...entry, file: stored } : entry))),
          onError: (error) => {
            setFiles((current) => current.filter((entry) => entry.key !== key));
            showToast(describeError(error).message, 'danger');
          },
        });
      }
    },
    [files.length, upload],
  );

  const removeFile = useCallback(
    (key: string) => {
      const entry = files.find((item) => item.key === key);
      setFiles((current) => current.filter((item) => item.key !== key));
      if (entry?.file) remove.mutate(entry.file.id);
    },
    [files, remove],
  );

  const toggleTextOnly = useCallback((key: string) => {
    setFiles((current) =>
      current.map((entry) => {
        if (entry.key !== key) return entry;
        localStore.set(TEXT_ONLY_KEY, !entry.textOnly);
        return { ...entry, textOnly: !entry.textOnly };
      }),
    );
  }, []);

  /** "Notlarımdan ekle": the picked notes become # references (N1, N2…); unticked ones leave. */
  const pickNotes = useCallback((picked: readonly Note[]) => {
    const ids = new Set(picked.map((note) => note.id));
    setRefs((current) => {
      const kept = current.filter((ref) => ref.kind !== 'note' || ids.has(ref.id));
      const added = picked
        .filter((note) => !kept.some((ref) => ref.kind === 'note' && ref.id === note.id))
        .map(
          (note): MentionOption => ({
            kind: 'note',
            id: note.id,
            label: note.title,
            detail: `not · ${note.courseName ? `${note.courseName}${note.topicTitle ? ` › ${note.topicTitle}` : ''}` : 'Genel'}`,
            group: 'Notlar',
          }),
        );
      return [...kept, ...tagRefs(added, current)].slice(0, MAX_REFS);
    });
  }, []);

  /** "Dosyalarımdan ekle": the picked library files become # references; unticked ones leave. */
  const pickLibraryFiles = useCallback((picked: readonly LibraryFile[]) => {
    const ids = new Set(picked.map((file) => file.id));
    setRefs((current) => {
      const kept = current.filter((ref) => ref.kind !== 'attachment' || ids.has(ref.id));
      const added = picked
        .filter((file) => !kept.some((ref) => ref.kind === 'attachment' && ref.id === file.id))
        .map(
          (file): MentionOption => ({
            kind: 'attachment',
            id: file.id,
            label: file.title,
            detail: `${describeFile(file)} · ${file.courseName ? `${file.courseName}${file.topicTitle ? ` › ${file.topicTitle}` : ''}` : 'Genel'}`,
            group: 'Ekler',
          }),
        );
      // Tagged like an @ pick (E1, E2…), so the sentence can name them; nothing is written into it.
      return [...kept, ...tagRefs(added, current)].slice(0, MAX_REFS);
    });
  }, []);

  const uploading = files.some((entry) => entry.file === null);
  const trimmed = text.trim();
  const canSend = !disabled && !uploading && trimmed.length > 0 && trimmed.length <= MAX_QUESTION_CHARS;

  const send = useCallback(() => {
    if (!canSend) return;
    onSend({
      text: trimmed,
      intent,
      contextRefs: refs.filter((ref) => ref.group !== 'Günler').map(toContextRef),
      fileIds: files.flatMap((entry) => (entry.file ? [entry.file.id] : [])),
      textOnlyFileIds: files.flatMap((entry) => (entry.file && entry.textOnly && entry.file.mimeType === 'application/pdf' ? [entry.file.id] : [])),
    });
    // Sent: forgotten now, under this key — sending may open another conversation before the box is saved again.
    if (draftKey !== null) saveComposerDraft(draftKey, null);
    setText('');
    setRefs([]);
    setFiles([]);
    setIntent('chat');
    setDismissedAt(null);
    setCaret(0);
  }, [canSend, draftKey, files, intent, onSend, refs, trimmed]);

  /**
   * A text handed in from outside; sent at once when asked to. Its refs get
   * tags, and the full names the text spells out become those tags.
   */
  const prefill = useCallback(
    (value: ComposerPrefill) => {
      turnOn(value.needs);
      turnOnState(value.state);
      if (value.send) {
        const tagged = tagRefs(value.refs ?? []);
        onSend({
          text: labelsToTags(value.text, tagged),
          intent: value.intent ?? 'chat',
          contextRefs: tagged.map(toContextRef),
          fileIds: [],
          ...(value.needs && !capabilities[value.needs] ? { capabilities: { ...capabilities, [value.needs]: true } } : {}),
          ...(value.state ? { sendState: true } : {}),
        });
        return;
      }
      // What was in the box before goes: a handed-in question starts its own chips and tags.
      const tagged = tagRefs(value.refs ?? []).slice(0, MAX_REFS);
      const text = labelsToTags(value.text, tagged);
      setRefs(tagged);
      setText(text);
      setIntent(value.intent ?? 'chat');
      focusAt(text.length);
    },
    [capabilities, focusAt, onSend, turnOn, turnOnState],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (menuOpen && rows.length > 0) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const row = rows[highlighted];
          if (row) choose(row);
          return;
        }
      }
      if (menuOpen && event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
        return;
      }
      if (picking && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
        // While a template asks for its pick, typing narrows the list.
        event.preventDefault();
        setPickQuery((query) => query + event.key);
        setActiveIndex(0);
        return;
      }
      if (picking && event.key === 'Backspace') {
        event.preventDefault();
        setPickQuery((query) => query.slice(0, -1));
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        send();
      }
    },
    [choose, closeMenu, highlighted, menuOpen, picking, rows, send],
  );

  return {
    textareaRef,
    fileInputRef,
    text,
    refs,
    intent,
    files,
    rows,
    menuOpen,
    menuLoading: mentionables.isPending && !picking,
    highlighted,
    picking,
    pickQuery,
    dragging,
    uploading,
    canSend,
    tooLong: trimmed.length > MAX_QUESTION_CHARS,
    length: trimmed.length,
    choose,
    closeMenu,
    send,
    prefill,
    onKeyDown,
    setHighlighted: setActiveIndex,
    /** The chip goes, and its tag with it: the sentence must not point at nothing. */
    removeRef: (option: MentionOption) => {
      setRefs((current) => current.filter((ref) => !(ref.id === option.id && ref.kind === option.kind)));
      if (option.tag) setText((current) => removeRefTag(current, option.tag ?? ''));
    },
    clearIntent: () => setIntent('chat'),
    removeFile,
    toggleTextOnly,
    libraryOpen,
    openLibrary: () => setLibraryOpen(true),
    closeLibrary: () => setLibraryOpen(false),
    notesOpen,
    openNotes: () => setNotesOpen(true),
    closeNotes: () => setNotesOpen(false),
    pickedNoteIds: refs.filter((ref) => ref.kind === 'note').map((ref) => ref.id),
    pickNotes,
    pickLibraryFiles,
    pickedLibraryIds: refs.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id),
    openFilePicker: () => fileInputRef.current?.click(),
    onTextChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
      setText(event.target.value);
      setCaret(event.target.selectionStart);
      setActiveIndex(0);
      // A dismissed menu comes back once its trigger is gone from where it was.
      if (dismissedAt !== null && !'@#/'.includes(event.target.value[dismissedAt] ?? ' ')) setDismissedAt(null);
    },
    onSelect: () => setCaret(textareaRef.current?.selectionStart ?? 0),
    onFileInput: (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.files) addFiles(event.target.files);
      event.target.value = '';
    },
    onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const pasted = Array.from(event.clipboardData.files);
      if (pasted.length > 0) {
        event.preventDefault();
        addFiles(pasted);
      }
    },
    dropHandlers: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragging(false);
        addFiles(event.dataTransfer.files);
      },
    },
  };
}

export type ComposerController = ReturnType<typeof useComposer>;
