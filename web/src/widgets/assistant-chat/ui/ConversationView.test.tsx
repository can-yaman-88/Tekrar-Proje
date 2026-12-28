import { type AssistantMessage, leafShowing } from '@entities/assistant';
import { type ChatActions, ChatActionsContext } from '@features/assistant-cards';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationView } from './ConversationView';

vi.mock('./MessageViews', () => ({
  QuestionBubble: ({ message }: { message: AssistantMessage }) => <p>{message.content}</p>,
  AnswerBlock: ({ message }: { message: AssistantMessage }) => <p>{message.content}</p>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let landed: string[];

const message = (id: string, parentId: string | null, n: number) =>
  ({
    id, parentId, threadId: 't1', role: n % 2 === 0 ? 'user' : 'assistant', status: 'complete', content: id, contextRefs: [], trace: [], cards: [],
    citations: [], canvas: null, createdAt: `2026-12-28T10:0${n}:00Z`,
  }) as unknown as AssistantMessage;
const messages = [message('q1', null, 0), message('a1', 'q1', 1), message('q2', 'a1', 2), message('a2', 'q2', 3)];

const show = (list: AssistantMessage[], focusMessageId: string | null) =>
  act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { enabled: false } } })}>
        <MemoryRouter>
          <ChatActionsContext.Provider value={{ threadId: 't1', linkedTask: null } as unknown as ChatActions}>
          <ConversationView
            threadId="t1"
            messages={list}
            leafId="a2"
            pending={null}
            focusMessageId={focusMessageId}
            mentionables={undefined}
            onSwitchLeaf={() => undefined}
            onEditQuestion={() => undefined}
            onRegenerate={() => undefined}
          />
          </ChatActionsContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );

beforeEach(() => {
  landed = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    landed.push(this.id || 'son');
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('sohbet hangi mesajda açılır', () => {
  it('bağlantı bir mesajı gösteriyorsa orada açılır, sonunda değil', async () => {
    await show(messages, 'a1');
    expect(landed.at(-1)).toBe('mesaj-a1');
  });

  it('mesajlar sonradan gelirse yine o mesaja gider; sonra öğrenciyi yerinden oynatmaz', async () => {
    await show([], 'a1');
    await show(messages, 'a1');
    expect(landed.at(-1)).toBe('mesaj-a1');
    const before = landed.length;
    await show([...messages, message('q3', 'a2', 4)], 'a1');
    expect(landed).toHaveLength(before);
  });

  it('bağlantı mesaj göstermiyorsa her zamanki gibi sonunda açılır', async () => {
    await show(messages, null);
    expect(landed.at(-1)).toBe('son');
  });
});

describe('leafShowing', () => {
  const forked = [...messages, message('q2b', 'a1', 4), message('a2b', 'q2b', 5)];

  it('mesaj ekrandaki daldaysa dal değişmez', () => {
    expect(leafShowing(forked, 'a2b', 'a1')).toBe('a2b');
  });

  it('başka daldaysa o dal açılır; bilinmeyen mesaj bir şeyi değiştirmez', () => {
    expect(leafShowing(forked, 'a2b', 'q2')).toBe('a2');
    expect(leafShowing(forked, 'a2b', 'yok')).toBe('a2b');
    expect(leafShowing(forked, 'a2b', null)).toBe('a2b');
  });
});
