import { NOTE_LAYOUT_LABEL, type SavedNoteView } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { Button, Dialog, IconButton, Menu, MenuItem, TextField } from '@shared/ui';
import { Bookmark, BookmarkPlus, MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { NotesHubModel } from '../model/useNotesHub';

/** The student's saved views: a click brings one back; the one on screen can be saved, updated or deleted. */
export function SavedViews({ vm }: { vm: NotesHubModel }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  if (!vm.viewsReady) return null;
  return (
    <div>
      <p className="mb-1 hidden px-2.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:block">Kayıtlı görünümler</p>
      <div className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {vm.views.map((saved: SavedNoteView) => (
          <div key={saved.id} className="group flex shrink-0 items-center lg:w-full">
            <button
              type="button"
              onClick={() => vm.applyView(saved)}
              aria-pressed={vm.savedView?.id === saved.id}
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
                vm.savedView?.id === saved.id ? 'bg-primary-muted font-medium text-primary' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
              )}
            >
              <Bookmark className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{saved.name}</span>
              <span className="text-[11px] text-fg-subtle">{NOTE_LAYOUT_LABEL[saved.layout]}</span>
            </button>
            <Menu label={`${saved.name} seçenekleri`} align="end" trigger={(props) => <IconButton {...props} size="sm" icon={MoreHorizontal} label="Seçenekler" className="opacity-60 group-hover:opacity-100" />}>
              <MenuItem icon={RefreshCw} onSelect={() => vm.saveView(saved.name, saved)}>
                Şimdiki halle güncelle
              </MenuItem>
              <MenuItem icon={Trash2} onSelect={() => vm.removeView(saved)}>
                Sil
              </MenuItem>
            </Menu>
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            setName('');
            setNaming(true);
          }}
          className="flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-fg-muted hover:bg-surface-hover hover:text-fg lg:w-full"
        >
          <BookmarkPlus className="size-4 shrink-0" aria-hidden />
          Bu görünümü kaydet
        </button>
      </div>
      <Dialog
        open={naming}
        onClose={() => setNaming(false)}
        size="sm"
        title="Görünümü kaydet"
        description="Düzen (liste, tablo, pano, galeri, takvim), süzgeçler, sıralama ve arama birlikte kaydedilir."
        footer={
          <>
            <Button variant="ghost" onClick={() => setNaming(false)}>
              Vazgeç
            </Button>
            <Button
              loading={vm.savingView}
              onClick={() => {
                vm.saveView(name);
                setNaming(false);
              }}
            >
              Kaydet
            </Button>
          </>
        }
      >
        <TextField label="Adı" value={name} onChange={(event) => setName(event.target.value.slice(0, 60))} placeholder="Sınav haftası panosu" data-autofocus />
      </Dialog>
    </div>
  );
}
