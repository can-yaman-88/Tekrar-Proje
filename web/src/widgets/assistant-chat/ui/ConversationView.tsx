import { type AssistantMessage, branchOf, childrenOf, type Mentionables, mentionFor, newestLeafFrom, useMessageFiles } from '@entities/assistant';
import { answerAsNote, noteTitleFrom, useNotes } from '@entities/note';
import { useModuleOpen } from '@entities/profile';
import { useChatActions } from '@features/assistant-cards';
import { type NoteDraft, SaveNoteDialog, useNoteActions } from '@features/file-library';
import { Brain } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnswerBlock, QuestionBubble } from './MessageViews';

/** A question's text with its tags ("K1", "T2") read back as the names they stand for. */
function questionWithNames(question: AssistantMessage, mentionables: Mentionables | undefined): string {
  let text = question.content;
  for (const ref of question.contextRefs) {
    if (!ref.tag || !mentionables) continue;
    const label = mentionFor(mentionables, ref.kind, ref.id)?.label;
    if (label) text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${ref.tag}(?!\\p{N})`, 'gu'), label);
  }
  return text;
}

/**
 * What "Not olarak kaydet" starts from: a title (the answer's heading, else
 * the question), the answer with its handles written as names, and a place —
 * the conversation's task, else the topic the answer or the question is about.
 */
function noteDraftOf(
  answer: AssistantMessage,
  question: AssistantMessage | undefined,
  mentionables: Mentionables | undefined,
  linkedTask: { id: string; title: string; topicId: string | null } | null | undefined,
): NoteDraft {
  const heading = /^\s{0,3}#{1,3}\s+\S/m.test(answer.content);
  const title = heading || !question ? noteTitleFrom(answer.content, 'Asistanın cevabı') : noteTitleFrom(questionWithNames(question, mentionables), 'Asistanın cevabı');
  const citedTopic = answer.citations.find((citation) => citation.kind === 'topic')?.targetId ?? answer.citations.find((citation) => citation.topicId)?.topicId ?? null;
  const askedTopic = question?.contextRefs.find((ref) => ref.kind === 'topic')?.id ?? null;
  const askedCourse = question?.contextRefs.find((ref) => ref.kind === 'course')?.id ?? null;
  const place: NoteDraft['place'] =
    linkedTask?.topicId
      ? { courseId: null, topicId: linkedTask.topicId, taskId: linkedTask.id, taskTitle: linkedTask.title }
      : citedTopic || askedTopic
        ? { courseId: null, topicId: citedTopic ?? askedTopic }
        : { courseId: askedCourse, topicId: null };
  return { title, body: answerAsNote(answer.content, answer.citations), origin: 'assistant', sourceMessageId: answer.id, place };
}

export interface PendingQuestion {
  text: string;
  parentId: string | null;
}

export interface ConversationViewProps {
  threadId: string;
  messages: AssistantMessage[];
  leafId: string | null;
  /** The question on its way: shown at once, until the server's own row arrives. */
  pending: PendingQuestion | null;
  /** Opens the conversation at this message instead of its end (a link to one step of an outside AI). */
  focusMessageId?: string | null;
  mentionables: Mentionables | undefined;
  onSwitchLeaf: (leafId: string) => void;
  onEditQuestion: (question: AssistantMessage) => void;
  onRegenerate: (question: AssistantMessage) => void;
}

/** Where a link to one message lands. */
const messageAnchor = (messageId: string): string => `mesaj-${messageId}`;

/** Near the bottom: new lines keep the view pinned there; scrolled up, the student reads in peace. */
const STICK_DISTANCE = 160;

/** The branch on screen, question by answer, with a switcher wherever a message has siblings. */
export function ConversationView({
  threadId,
  messages,
  leafId,
  pending,
  focusMessageId = null,
  mentionables,
  onSwitchLeaf,
  onEditQuestion,
  onRegenerate,
}: ConversationViewProps) {
  const branch = useMemo(() => branchOf(messages, leafId), [messages, leafId]);
  const questionIds = useMemo(() => branch.filter((message) => message.role === 'user').map((message) => message.id), [branch]);
  const files = useMessageFiles(threadId, questionIds);
  const chat = useChatActions();
  const notes = useNotes();
  const noteActions = useNoteActions();
  const notesOpen = useModuleOpen('notes');
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  /** Answers kept as notes, and the note each became. */
  const quizTitles = useMemo(
    () => new Map(messages.flatMap((message) => (message.canvas?.kind === 'quiz' ? [[message.id, message.canvas.title] as const] : []))),
    [messages],
  );
  const keptAs = useMemo(() => new Map((notes.data ?? []).flatMap((note) => (note.origin === 'assistant' && note.sourceMessageId ? [[note.sourceMessageId, note.id] as const] : []))), [notes.data]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const pendingShown =
    pending !== null && !messages.some((message) => message.role === 'user' && message.parentId === pending.parentId && message.content === pending.text.trim());
  const last = branch.at(-1);
  const signature = `${branch.length}:${last?.id ?? ''}:${last?.content.length ?? 0}:${last?.trace.length ?? 0}:${last?.cards.length ?? 0}:${pendingShown}`;

  useEffect(() => {
    const scroller = bottomRef.current?.closest('[data-scroll-root]');
    if (!scroller) return;
    const onScroll = () => {
      stick.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_DISTANCE;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    if (stick.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [signature]);

  useEffect(() => {
    // A newly opened thread starts at its end, unless the link points at one of its messages.
    if (focusMessageId) return;
    stick.current = true;
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [threadId, focusMessageId]);

  // The message the link points at, once: after that the student scrolls as they like.
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusMessageId || focused.current === focusMessageId) return;
    const target = document.getElementById(messageAnchor(focusMessageId));
    if (!target) return;
    focused.current = focusMessageId;
    stick.current = false;
    target.scrollIntoView({ block: 'start' });
  }, [focusMessageId, signature]);

  const siblingsOf = (message: AssistantMessage) => {
    const siblings = childrenOf(messages, message.parentId);
    return { siblings, index: Math.max(0, siblings.findIndex((row) => row.id === message.id)), count: siblings.length };
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
      {branch.map((message) => {
        const { siblings, index, count } = siblingsOf(message);
        const switchTo = (next: number) => {
          const target = siblings[next];
          if (target) onSwitchLeaf(newestLeafFrom(messages, target.id));
        };
        if (message.role === 'user') {
          return (
            <div key={message.id} id={messageAnchor(message.id)} className="scroll-mt-4">
              <QuestionBubble
                message={message}
                files={files.data?.get(message.id) ?? []}
                mentionables={mentionables}
                siblings={{ index, count }}
                onSwitch={switchTo}
                onEdit={() => onEditQuestion(message)}
                known={quizTitles}
              />
            </div>
          );
        }
        const question = message.parentId ? messages.find((row) => row.id === message.parentId) : undefined;
        return (
          <div key={message.id} id={messageAnchor(message.id)} className="scroll-mt-4">
            <AnswerBlock
              message={message}
              last={message.id === branch.at(-1)?.id}
              siblings={{ index, count }}
              onSwitch={switchTo}
              onRegenerate={() => {
                if (question) onRegenerate(question);
              }}
              onKeep={notesOpen ? () => setNoteDraft(noteDraftOf(message, question, mentionables, chat.linkedTask)) : undefined}
              keptNoteId={keptAs.get(message.id) ?? null}
            />
          </div>
        );
      })}
      {pendingShown && pending ? (
        <>
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary/85 px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-on-primary shadow-soft">
              {pending.text}
            </div>
          </div>
          <div className="flex gap-3">
            <span className="inline-flex size-8 shrink-0 animate-pulse items-center justify-center rounded-xl bg-surface-muted text-fg-muted">
              <Brain className="size-4" aria-hidden />
            </span>
            <p className="pt-2 text-sm text-fg-muted">Durumun okunuyor…</p>
          </div>
        </>
      ) : null}
      <div ref={bottomRef} className="h-px" />
      <SaveNoteDialog draft={noteDraft} actions={noteActions} onClose={() => setNoteDraft(null)} />
    </div>
  );
}
