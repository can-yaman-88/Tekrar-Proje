import { NEW_THREAD_DRAFT } from '@entities/assistant';
import { seenLabel, useOutsideHandoffs } from '@entities/outside-ai';
import { ChatActionsContext } from '@features/assistant-cards';
import { Composer, type ComposerHandle } from '@features/assistant-omnibox';
import { DocumentPeek } from '@features/document-edit';
import { AssistantCanvas, QuizPeek } from '@widgets/assistant-canvas';
import { ConversationView, StarterCards } from '@widgets/assistant-chat';
import { MemoryDrawer } from '@widgets/assistant-memory';
import { outsideConversationPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, ErrorState, IconButton, Spinner } from '@shared/ui';
import { CircleCheck, GitBranch, Paperclip, Plug, X } from 'lucide-react';
import { useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAssistantPage } from '../model/useAssistantPage';
import { useThreadsPanel } from '../model/useThreadsPanel';
import { ClaudeBoardPanel } from './ClaudeBoardPanel';
import { TelemetryBar } from './TelemetryBar';
import { ThreadList, ThreadRail } from './ThreadList';

/**
 * The study assistant: conversations on the left, the conversation in the
 * middle, the study canvas on the right. Everything it shows is read from
 * the student's real rows; everything it changes goes through the app's own
 * planners, as a preview, a proposal or an undoable change.
 */
export function AssistantPage() {
  const composerRef = useRef<ComposerHandle>(null);
  const [searchParams] = useSearchParams();
  const openBoard = searchParams.get('board') === '1';
  const vm = useAssistantPage(composerRef);
  const panel = useThreadsPanel(vm.canvasOpen, vm.threadId);
  const handoffs = useOutsideHandoffs(vm.threadId !== null);
  const activeHandoff = vm.threadId ? (handoffs.data ?? []).find((row) => row.threadId === vm.threadId) ?? null : null;
  const actions = vm.actions ?? vm.newThreadActions;
  const empty = vm.threadId === null || (!vm.messagesLoading && vm.messages.length === 0 && vm.pending === null);
  const startNew = () => {
    panel.closeDrawer();
    vm.startNew();
  };

  return (
    <ChatActionsContext.Provider value={actions}>
      <div className="flex h-full min-h-0">
        {/*
          Conversations: a column on wide screens that the student can hide (a
          thin rail stays), a drawer on narrow ones. Beside the open canvas the
          column only fits on very wide screens; below that it opens by hand.
        */}
        <div
          className={cn(
            'w-64 shrink-0 border-r border-border bg-surface/60',
            panel.drawer
              ? 'fixed inset-y-0 left-0 z-40 block animate-slide-in-left bg-surface shadow-raised lg:static lg:animate-none lg:shadow-none'
              : panel.hidden
                ? 'hidden'
                : vm.canvasOpen
                  ? 'hidden 2xl:block'
                  : 'hidden lg:block',
          )}
        >
          {panel.drawer ? (
            <div className="flex justify-end p-2 lg:hidden">
              <IconButton icon={X} size="sm" label="Kapat" onClick={panel.closeDrawer} />
            </div>
          ) : null}
          <ThreadList
            threads={vm.listedThreads}
            busyIds={vm.busyThreadIds}
            loading={vm.threads.isPending && vm.listedThreads.length === 0}
            activeId={vm.threadId}
            showArchived={vm.showArchived}
            onToggleArchived={() => vm.setShowArchived(!vm.showArchived)}
            onNew={startNew}
            onHide={panel.hide}
            searchFocus={panel.searchFocus}
          />
        </div>
        {panel.drawer ? null : (
          <ThreadRail
            className={panel.hidden ? 'hidden lg:flex' : vm.canvasOpen ? 'hidden lg:flex 2xl:hidden' : 'hidden'}
            busy={[...vm.busyThreadIds].some((id) => id !== vm.threadId)}
            onShow={() => panel.show()}
            onSearch={() => panel.show({ search: true })}
            onNew={startNew}
          />
        )}
        {panel.drawer ? <button type="button" aria-label="Sohbet listesini kapat" className="fixed inset-0 z-30 bg-overlay lg:hidden" onClick={panel.closeDrawer} /> : null}

        <section className="@container flex min-w-0 flex-1 flex-col">
          <TelemetryBar
            title={vm.listedThreads.find((row) => row.id === vm.threadId)?.title ?? (vm.threadId ? 'Yeni sohbet' : 'Asistan')}
            task={vm.linkedTask}
            usage={vm.lastUsage}
            model={vm.model}
            onModelChange={vm.changeModel}
            effort={vm.effort}
            onEffortChange={vm.changeEffort}
            canvasOpen={vm.canvasOpen}
            onToggleCanvas={vm.toggleCanvas}
            onOpenMemory={() => vm.openMemory('rules')}
            onToggleThreads={panel.toggleDrawer}
          />
          <ClaudeBoardPanel defaultOpen={openBoard} />
          {activeHandoff?.status === 'done' ? (
            <div
              role="status"
              className="shrink-0 border-b border-success/30 bg-success-muted/40 px-3 py-2.5 sm:px-4"
            >
              <div className="mx-auto flex max-w-3xl items-start gap-2.5 text-sm">
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-fg">Claude yanıtladı</span>
                    <Badge tone="success">{activeHandoff.code}</Badge>
                    {activeHandoff.doneAt ? (
                      <span className="text-xs text-fg-subtle">{seenLabel(activeHandoff.doneAt)}</span>
                    ) : null}
                  </div>
                  {activeHandoff.doneSummary ? (
                    <p className="mt-1 text-[13px] text-fg-muted whitespace-pre-wrap">{activeHandoff.doneSummary}</p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          <div data-scroll-root className="relative min-h-0 flex-1 overflow-y-auto">
            {vm.messagesError ? (
              <div className="p-6">
                <ErrorState title="Sohbet açılamadı" message={vm.messagesError.message} />
              </div>
            ) : vm.messagesLoading && vm.pending === null ? (
              <div className="flex h-full items-center justify-center text-fg-muted">
                <Spinner className="size-5" />
              </div>
            ) : empty && vm.thread?.outsideClient && activeHandoff?.status === 'done' ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                <CircleCheck className="size-6 text-success" aria-hidden />
                <p className="text-sm font-semibold text-fg">Claude yanıtladı</p>
                {activeHandoff.doneSummary ? (
                  <p className="max-w-md text-sm text-fg-muted whitespace-pre-wrap">{activeHandoff.doneSummary}</p>
                ) : null}
              </div>
            ) : empty && vm.thread?.outsideClient ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <Spinner className="size-5 text-primary" />
                <p className="max-w-md text-sm text-fg-muted">
                  <span className="font-semibold text-fg">{vm.thread.outsideClient}</span> isteği açtığında çalışması burada canlı belirir:
                  planlar, sınavlar, belgeler. Bu sekmeyi açık bırakabilirsin.
                </p>
              </div>
            ) : empty ? (
              <StarterCards />
            ) : vm.threadId ? (
              <ConversationView
                threadId={vm.threadId}
                messages={vm.messages}
                leafId={vm.leafId}
                pending={vm.pending}
                mentionables={vm.mentionables}
                onSwitchLeaf={vm.onSwitchLeaf}
                onEditQuestion={vm.onEditQuestion}
                onRegenerate={vm.onRegenerate}
              />
            ) : null}
          </div>
          <div className="border-t border-border/60 bg-linear-to-t from-background via-background to-background/80 px-3 pt-2 pb-3 sm:px-4">
            <div className="mx-auto max-w-3xl space-y-2">
              {vm.draftTask ? (
                <div className="flex items-center gap-2 rounded-lg bg-primary-muted px-3 py-1.5 text-xs text-primary">
                  <Paperclip className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    Bu sohbet <span className="font-semibold">“{vm.draftTask.title}”</span> görevinin eklerinde durur.
                  </span>
                  <button type="button" onClick={vm.clearDraftTask} className="shrink-0 font-medium hover:underline">
                    Göreve bağlama
                  </button>
                </div>
              ) : null}
              {vm.thread?.outsideClient ? (
                <div className="flex items-center gap-2 rounded-lg bg-primary-muted px-3 py-1.5 text-xs text-primary">
                  <Plug className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    Bu sohbeti <span className="font-semibold">{vm.thread.outsideClient}</span> MCP ile yürütüyor; kartlardaki düğmeler burada da
                    çalışır. Buraya yazarsan Tekrar'ın kendi asistanı cevaplar.
                  </span>
                  {vm.threadId ? (
                    <Link to={outsideConversationPath(vm.threadId)} className="shrink-0 font-medium hover:underline">
                      Adım adım günlük
                    </Link>
                  ) : null}
                </div>
              ) : null}
              {vm.editing ? (
                <div className="flex items-center gap-2 rounded-lg bg-primary-muted px-3 py-1.5 text-xs text-primary">
                  <GitBranch className="size-3.5" aria-hidden />
                  <span className="flex-1">Soruyu düzenliyorsun — gönderince yeni bir dal açılır, eskisi kaybolmaz.</span>
                  <button type="button" onClick={vm.cancelEditing} className="font-medium hover:underline">
                    Vazgeç
                  </button>
                </div>
              ) : null}
              <Composer
                ref={composerRef}
                draftKey={vm.editing ? null : (vm.threadId ?? NEW_THREAD_DRAFT)}
                today={vm.today}
                capabilities={vm.capabilities}
                onCapabilitiesChange={vm.changeCapabilities}
                sendState={vm.sendState}
                onSendStateChange={vm.changeSendState}
                onSend={vm.onSend}
                busy={vm.busy}
                onStop={vm.onStop}
              />
              <p className="text-center text-[11px] text-fg-subtle">
                Asistan tarih saymaz, puan hesaplamaz, görev yazmaz: hepsini Tekrar'ın planlayıcıları yapar. Her değişiklik geri alınabilir.
              </p>
            </div>
          </div>
        </section>

        {vm.canvasOpen ? (
          <div className="fixed inset-0 z-40 flex flex-col bg-background lg:static lg:z-auto lg:w-[min(46rem,48vw)] lg:shrink-0 lg:border-l lg:border-border">
            <AssistantCanvas answers={vm.answers} selection={vm.canvas} mentionables={vm.mentionables} onSelect={vm.setCanvas} onClose={vm.closeCanvas} />
          </div>
        ) : null}
      </div>
      <MemoryDrawer open={vm.memory.open} tab={vm.memory.tab} onTabChange={vm.setMemoryTab} onClose={vm.closeMemory} />
      <DocumentPeek messageId={vm.peekDocument} onClose={vm.closePeek} />
      <QuizPeek messageId={vm.peekQuiz} answers={vm.answers} onClose={vm.closePeek} />
    </ChatActionsContext.Provider>
  );
}
