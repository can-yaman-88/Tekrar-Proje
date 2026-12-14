import {
  clientsOf,
  LOG_RANGE_LABEL,
  type OutsideLogGrouping,
  type OutsideLogRange,
  type OutsideLogSort,
  type OutsideLogStatusFilter,
  OUTSIDE_TOOL_KIND_LABEL,
  type OutsideToolKind,
} from '@entities/outside-ai';
import { assistantThreadPath, outsideConversationPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import {
  Button,
  Callout,
  EmptyState,
  ErrorState,
  IconButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Page,
  SegmentedControl,
  Skeleton,
  ToggleChip,
} from '@shared/ui';
import {
  CheckCheck,
  CheckSquare,
  Download,
  FileDown,
  ListFilter,
  MessagesSquare,
  MoreHorizontal,
  Pin,
  Plug,
  ScrollText,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useOutsideAssistantPage } from '../model/useOutsideAssistantPage';
import { ConversationPanel } from './ConversationPanel';
import { LogEntryItem } from './LogEntryItem';
import { LogSettingsDialog } from './LogSettingsDialog';
import { PendingPanel } from './PendingPanel';

const selectClass =
  'h-8 rounded-md border border-border bg-surface px-2 text-[13px] text-fg hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none';

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'danger' | 'primary' }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2">
      <p
        className={cn(
          'text-lg font-semibold tabular-nums',
          tone === 'danger' && value > 0 ? 'text-danger' : tone === 'primary' && value > 0 ? 'text-primary' : 'text-fg',
        )}
      >
        {value}
      </p>
      <p className="truncate text-xs text-fg-muted">{label}</p>
    </div>
  );
}

/**
 * Dış Asistan: what outside AIs (Claude, ChatGPT…) did in Tekrar, as a log a
 * student reads, and the approvals they left — the plan previews and
 * proposals that used to be lost among dozens of conversations.
 */
export function OutsideAssistantPage() {
  const vm = useOutsideAssistantPage();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'log' | 'pending'>('log');
  const { filter } = vm.view;
  const clients = clientsOf(vm.entries);
  const waitingCount = vm.waiting.length + vm.openQuestions.length;

  const toolbar = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-48">
          <span className="sr-only">Günlükte ara</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <input
            type="search"
            value={filter.search}
            onChange={(event) => vm.setFilter({ search: event.target.value })}
            placeholder="Günlükte ara…"
            className="h-9 w-full rounded-lg border border-border bg-surface pr-3 pl-8 text-sm text-fg outline-none placeholder:text-fg-subtle focus:border-primary"
          />
        </label>
        <select
          aria-label="Zaman aralığı"
          className={cn(selectClass, 'h-9')}
          value={filter.range}
          onChange={(event) => vm.setFilter({ range: event.target.value as OutsideLogRange })}
        >
          {(Object.keys(LOG_RANGE_LABEL) as OutsideLogRange[]).map((range) => (
            <option key={range} value={range}>
              {LOG_RANGE_LABEL[range]}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant={filtersOpen || vm.filtered ? 'secondary' : 'ghost'}
          icon={ListFilter}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
          className="h-9"
        >
          Süz{vm.filtered ? ' •' : ''}
        </Button>
        <Menu
          label="Günlük işlemleri"
          align="end"
          trigger={(props) => (
            <button
              {...props}
              aria-label="Günlük işlemleri"
              className="grid size-9 place-items-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
          )}
        >
          <MenuItem icon={CheckCheck} onSelect={vm.actions.markAllRead} disabled={vm.unread === 0}>
            Tümünü okundu say
          </MenuItem>
          <MenuItem icon={CheckSquare} onSelect={() => vm.setSelecting(true)}>
            Satır seç
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>Görünenleri indir</MenuLabel>
          <MenuItem icon={FileDown} onSelect={vm.actions.exportCsv}>
            Tablo (CSV, Excel)
          </MenuItem>
          <MenuItem icon={Download} onSelect={vm.actions.exportMarkdown}>
            Metin (Markdown)
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Settings2} onSelect={() => setSettingsOpen(true)}>
            Ayarlar
          </MenuItem>
          <MenuItem icon={Trash2} tone="danger" onSelect={vm.actions.clearAll}>
            Günlüğü temizle
          </MenuItem>
        </Menu>
      </div>

      {filtersOpen ? (
        <div className="space-y-3 rounded-xl border border-border bg-surface-muted/40 p-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-[13px] text-fg-muted">
              Grupla
              <select
                className={selectClass}
                value={vm.view.grouping}
                onChange={(event) => vm.setView((current) => ({ ...current, grouping: event.target.value as OutsideLogGrouping }))}
              >
                <option value="conversation">Konuşmaya göre</option>
                <option value="day">Güne göre</option>
                <option value="none">Gruplama yok</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-fg-muted">
              Sırala
              <select
                className={selectClass}
                value={vm.view.sort}
                onChange={(event) => vm.setView((current) => ({ ...current, sort: event.target.value as OutsideLogSort }))}
              >
                <option value="newest">En yeni üstte</option>
                <option value="oldest">En eski üstte</option>
                <option value="longest">En uzun sürenler</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-fg-muted">
              Yapay zekâ
              <select
                className={selectClass}
                value={filter.client ?? ''}
                onChange={(event) => vm.setFilter({ client: event.target.value || null })}
              >
                <option value="">Hepsi</option>
                {clients.map((client) => (
                  <option key={client} value={client}>
                    {client}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-fg-muted">
              İşlem türü
              <select
                className={selectClass}
                value={filter.kind ?? ''}
                onChange={(event) => vm.setFilter({ kind: (event.target.value || null) as OutsideToolKind | null })}
              >
                <option value="">Hepsi</option>
                {(Object.keys(OUTSIDE_TOOL_KIND_LABEL) as OutsideToolKind[]).map((kind) => (
                  <option key={kind} value={kind}>
                    {OUTSIDE_TOOL_KIND_LABEL[kind]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <SegmentedControl<OutsideLogStatusFilter>
              label="Durum"
              value={filter.status}
              onChange={(status) => vm.setFilter({ status })}
              options={[
                { value: 'all', label: 'Hepsi' },
                { value: 'done', label: 'Tamamlanan' },
                { value: 'failed', label: 'Hatalı' },
                { value: 'running', label: 'Süren' },
              ]}
            />
            <ToggleChip selected={filter.onlyChanges} onClick={() => vm.setFilter({ onlyChanges: !filter.onlyChanges })}>
              Yalnızca değişiklik yapanlar
            </ToggleChip>
            <ToggleChip selected={filter.onlyUnread} onClick={() => vm.setFilter({ onlyUnread: !filter.onlyUnread })}>
              Yalnızca okunmamışlar
            </ToggleChip>
            {vm.filtered ? (
              <Button size="sm" variant="ghost" icon={X} onClick={vm.resetFilter}>
                Süzgeci sıfırla
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {vm.selecting ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-primary-muted/40 p-2 text-[13px]">
          <span className="px-1 font-medium text-fg">{vm.selectedEntries.length} satır seçili</span>
          <Button size="sm" variant="ghost" onClick={vm.selectAllVisible}>
            Görünenlerin hepsi
          </Button>
          <span className="ml-auto flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" icon={CheckCheck} disabled={vm.selectedEntries.length === 0} onClick={vm.actions.markSelectedRead}>
              Okundu say
            </Button>
            <Button size="sm" variant="ghost" icon={Pin} disabled={vm.selectedEntries.length === 0} onClick={vm.actions.pinSelected}>
              Sabitle
            </Button>
            <Button
              size="sm"
              variant="danger-soft"
              icon={Trash2}
              disabled={vm.selectedEntries.length === 0}
              onClick={() => void vm.actions.remove(vm.selectedEntries)}
            >
              Sil
            </Button>
            <IconButton icon={X} label="Seçimi bitir" size="sm" onClick={vm.clearSelection} />
          </span>
        </div>
      ) : null}
    </div>
  );

  const logBody = vm.log.isPending ? (
    <div className="space-y-2">
      {[0, 1, 2, 3].map((index) => (
        <Skeleton key={index} className="h-14 rounded-xl" />
      ))}
    </div>
  ) : vm.log.isError ? (
    <ErrorState title="Günlük okunamadı" message="Bağlantını kontrol edip yeniden dene." action={{ label: 'Yeniden dene', onClick: () => void vm.log.refetch() }} />
  ) : vm.entries.length === 0 ? (
    <EmptyState
      icon={Plug}
      title="Henüz bir şey yok"
      message="Claude ya da ChatGPT gibi bir yapay zekâyı Tekrar’a bağladığında, yaptığı her işlem burada adım adım görünür."
    />
  ) : vm.visible.length === 0 ? (
    <EmptyState
      icon={ListFilter}
      title="Bu süzgece uyan satır yok"
      message="Zaman aralığını genişletmeyi ya da süzgeci sıfırlamayı dene."
      action={{ label: 'Süzgeci sıfırla', onClick: () => vm.setView((current) => ({ ...current, filter: { ...current.filter, range: 'all' } })) }}
    />
  ) : (
    <div className="space-y-5">
      {vm.groups.map((group) => {
        const sameClient = vm.view.grouping === 'conversation' && group.key !== 'pinned';
        return (
          <section key={group.key} aria-label={group.title}>
            <div className="mb-2 flex flex-wrap items-baseline gap-x-2 px-1">
              <h2 className="text-sm font-semibold text-fg">{group.title}</h2>
              {group.subtitle ? <span className="text-xs text-fg-subtle">{group.subtitle}</span> : null}
              {sameClient && group.threadId ? (
                <span className="ml-auto flex items-center gap-3">
                  <Link
                    to={outsideConversationPath(group.threadId)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <ScrollText className="size-3.5" aria-hidden /> İzle
                  </Link>
                  <Link
                    to={assistantThreadPath(group.threadId)}
                    className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg hover:underline"
                  >
                    <MessagesSquare className="size-3.5" aria-hidden /> Sohbeti aç
                  </Link>
                </span>
              ) : null}
            </div>
            <ul className="space-y-1.5">
              {group.entries.map((entry) => (
                <LogEntryItem
                  key={entry.key}
                  entry={entry}
                  showClient={!sameClient}
                  selecting={vm.selecting}
                  selected={vm.selected.has(entry.key)}
                  onToggleSelected={() => vm.toggleSelected(entry.key)}
                  onOpen={() => vm.actions.markRead(entry, true)}
                  onToggleRead={() => vm.actions.markRead(entry, !entry.read)}
                  onTogglePin={() => vm.actions.togglePin(entry)}
                  onRemove={() => void vm.actions.remove([entry])}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );

  const pendingBody = (
    <PendingPanel
      items={vm.waiting}
      loading={vm.pending.isPending}
      error={vm.pending.isError}
      questions={vm.openQuestions}
      today={vm.today}
      pendingCardOp={vm.pendingCardOp}
      setPendingCardOp={vm.setPendingCardOp}
      onDismissAll={(items) => void vm.dismissMany(items)}
    />
  );

  return (
    <Page
      title="Dış Asistan"
      width="wide"
      description="Bağladığın yapay zekâların (Claude, ChatGPT…) Tekrar’da ne yaptığı ve senden onay bekleyenler."
      actions={
        <span className="flex items-center gap-1">
          <IconButton icon={Settings2} label="Dış Asistan ayarları" onClick={() => setSettingsOpen(true)} />
          <Link
            to={paths.settings}
            className="hidden h-9 items-center gap-1.5 rounded-lg px-3 text-sm text-fg-muted hover:bg-surface-hover hover:text-fg sm:inline-flex"
          >
            <Plug className="size-4" aria-hidden /> Bağlantılar
          </Link>
        </span>
      }
    >
      {!vm.ready ? (
        <Callout tone="warning" title="Günlük şimdilik kısa" className="mb-4">
          Veritabanının yeni sürümü henüz yüklenmedi. Yüklenene kadar günlük yalnızca son bir günü gösterir; sabitleme, silme ve
          okundu işaretleri çalışmaz.
        </Callout>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Bugünkü işlem" value={vm.todaySummary.total} />
        <Stat label="Bugünkü değişiklik" value={vm.todaySummary.changes} />
        <Stat label="Bugünkü hata" value={vm.todaySummary.failed} tone="danger" />
        <Stat label="Seni bekleyen" value={waitingCount} tone="primary" />
      </div>

      <div className="mb-4 lg:hidden">
        <SegmentedControl<'log' | 'pending'>
          label="Bölüm"
          value={mobileTab}
          onChange={setMobileTab}
          className="w-full [&>label]:flex-1 [&>label]:justify-center"
          options={[
            { value: 'log', label: vm.unread > 0 ? `Günlük (${vm.unread} yeni)` : 'Günlük' },
            { value: 'pending', label: waitingCount > 0 ? `Bekleyenler (${waitingCount})` : 'Bekleyenler' },
          ]}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className={cn('min-w-0 space-y-4', mobileTab !== 'log' && 'hidden lg:block')}>
          {vm.conversation ? (
            <ConversationPanel
              conversation={vm.conversation}
              loading={vm.log.isPending}
              onBack={vm.stopWatching}
              onOpen={(entry) => vm.actions.markRead(entry, true)}
              onToggleRead={(entry) => vm.actions.markRead(entry, !entry.read)}
              onTogglePin={vm.actions.togglePin}
              onRemove={(entry) => void vm.actions.remove([entry])}
            />
          ) : (
            <>
              {toolbar}
              {logBody}
            </>
          )}
        </div>
        <aside className={cn('min-w-0 lg:sticky lg:top-4 lg:self-start', mobileTab !== 'pending' && 'hidden lg:block')}>
          {pendingBody}
        </aside>
      </div>

      <LogSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={vm.settings.data}
        onClearAll={() => {
          setSettingsOpen(false);
          void vm.actions.clearAll();
        }}
      />
    </Page>
  );
}
