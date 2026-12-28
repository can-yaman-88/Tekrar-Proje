import { fileTypeOf, type LibraryFile, readingOf } from '@entities/attachment';
import { outsideButtonLabel, useOutsideConnections } from '@entities/outside-ai';
import { useHiddenModules, useModuleOpen } from '@entities/profile';
import { filePath } from '@shared/config';
import { Button, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from '@shared/ui';
import {
  BookOpenCheck,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderInput,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  MoreHorizontal,
  PencilLine,
  Plug,
  ScanText,
  Sigma,
  Sparkles,
  Star,
  StarOff,
  Tag,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import type { LibraryActions } from '../model/useLibraryActions';

/** The study shortcuts: the file goes to the assistant with a question already in the box. */
function AskItems({ files, actions }: { files: LibraryFile[]; actions: LibraryActions }) {
  const cardsOpen = useModuleOpen('cards');
  return (
    <>
      <MenuLabel>Asistanla çalış</MenuLabel>
      <MenuItem icon={BookOpenCheck} onSelect={() => actions.ask('summary', files)}>
        Özetlet
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={() => actions.ask('quiz', files)}>
        Mini sınav hazırlat
      </MenuItem>
      <MenuItem icon={Sigma} onSelect={() => actions.ask('formulas', files)}>
        Formül kağıdı çıkart
      </MenuItem>
      {cardsOpen ? (
        <MenuItem icon={Layers} onSelect={() => actions.ask('cards', files)}>
          Kart çıkar
        </MenuItem>
      ) : null}
      <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.ask('ask', files)}>
        Soru sor
      </MenuItem>
      <OutsideAskItems files={files} actions={actions} />
    </>
  );
}

/** The same shortcuts for an outside AI connected over MCP; without one, the way to connect it. */
function OutsideAskItems({ files, actions }: { files: LibraryFile[]; actions: LibraryActions }) {
  const connections = useOutsideConnections();
  const hidden = useHiddenModules();
  const label = outsideButtonLabel(connections.data);
  if (hidden.includes('outside_assistant')) return null;
  if (!connections.data?.length) {
    return (
      <>
        <MenuSeparator />
        <MenuItem icon={Plug} onSelect={() => actions.askOutside('ask', files)}>
          Dış yapay zekâyla…
        </MenuItem>
      </>
    );
  }
  return (
    <>
      <MenuSeparator />
      <MenuLabel>🔌 {label} (MCP)</MenuLabel>
      <MenuItem icon={BookOpenCheck} onSelect={() => actions.askOutside('summary', files)}>
        Özetlet
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={() => actions.askOutside('quiz', files)}>
        Mini sınav hazırlat
      </MenuItem>
      <MenuItem icon={Sigma} onSelect={() => actions.askOutside('formulas', files)}>
        Formül kağıdı çıkart
      </MenuItem>
      {hidden.includes('cards') ? null : (
        <MenuItem icon={Layers} onSelect={() => actions.askOutside('cards', files)}>
          Kart çıkar
        </MenuItem>
      )}
      <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.askOutside('ask', files)}>
        Soru sor
      </MenuItem>
    </>
  );
}

/** "⋯" on a file: everything that can be done with it. */
export function FileMenu({ file, actions }: { file: LibraryFile; actions: LibraryActions }) {
  const navigate = useNavigate();
  const type = fileTypeOf(file);
  const reading = readingOf(file);
  const scanning = actions.scanning.has(file.id);
  return (
    <Menu
      label={`${file.title} için seçenekler`}
      trigger={(props) => (
        <IconButton
          {...props}
          icon={MoreHorizontal}
          size="sm"
          label={`${file.title} için seçenekler`}
          className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
        />
      )}
    >
      <MenuItem icon={FileText} onSelect={() => void navigate(filePath(file.id))}>
        Dosya sayfası
      </MenuItem>
      <MenuItem icon={type === 'link' ? ExternalLink : Eye} onSelect={() => actions.open(file)}>
        {type === 'link' ? 'Linki aç' : 'Önizle'}
      </MenuItem>
      {type !== 'link' ? (
        <MenuItem icon={Download} onSelect={() => actions.download(file)}>
          İndir
        </MenuItem>
      ) : null}
      <MenuSeparator />
      <AskItems files={[file]} actions={actions} />
      <MenuSeparator />
      <MenuItem icon={file.starredAt ? StarOff : Star} onSelect={() => actions.star([file], file.starredAt === null)}>
        {file.starredAt ? 'Yıldızı kaldır' : 'Yıldızla'}
      </MenuItem>
      <MenuItem icon={Tag} onSelect={() => actions.openCategory([file])}>
        Türünü değiştir…
      </MenuItem>
      <MenuItem icon={FolderInput} onSelect={() => actions.openMove([file])}>
        Taşı…
      </MenuItem>
      {type === 'pdf' ? (
        <MenuItem icon={Type} onSelect={() => actions.setNoHandwriting([file], !file.noHandwriting)}>
          {file.noHandwriting ? 'El yazısı var olarak işaretle' : 'El yazısı yok olarak işaretle'}
        </MenuItem>
      ) : null}
      {reading?.canScan ? (
        <MenuItem icon={ScanText} disabled={scanning} onSelect={() => actions.scan(file)}>
          {scanning ? 'Taranıyor…' : type === 'image' ? 'Şimdi tara' : 'El yazısını şimdi tara'}
        </MenuItem>
      ) : null}
      <MenuItem icon={PencilLine} onSelect={() => actions.openRename(file)}>
        Yeniden adlandır
      </MenuItem>
      <MenuItem icon={Trash2} tone="danger" onSelect={() => actions.remove([file])}>
        Sil
      </MenuItem>
    </Menu>
  );
}

/** What can be done with every selected file at once. */
export function BulkBar({ files, actions, onClear }: { files: LibraryFile[]; actions: LibraryActions; onClear: () => void }) {
  if (files.length === 0) return null;
  const allStarred = files.every((file) => file.starredAt !== null);
  const pdfs = files.filter((file) => fileTypeOf(file) === 'pdf');
  const allTyped = pdfs.length > 0 && pdfs.every((file) => file.noHandwriting);
  return (
    <div
      role="toolbar"
      aria-label="Seçili dosyalar"
      className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 shadow-raised"
    >
      <span className="px-1 text-sm font-medium text-fg tabular-nums">{files.length} seçili</span>
      <Button size="sm" variant="ghost" icon={allStarred ? StarOff : Star} onClick={() => actions.star(files, !allStarred)}>
        {allStarred ? 'Yıldızı kaldır' : 'Yıldızla'}
      </Button>
      <Button size="sm" variant="ghost" icon={Tag} onClick={() => actions.openCategory(files)}>
        Tür
      </Button>
      <Button size="sm" variant="ghost" icon={FolderInput} onClick={() => actions.openMove(files)}>
        Taşı
      </Button>
      {pdfs.length > 0 ? (
        <Button size="sm" variant="ghost" icon={Type} onClick={() => actions.setNoHandwriting(pdfs, !allTyped)} title="PDF’lerde el yazısı olup olmadığı: asistanın tarayıp taramayacağını belirler.">
          {allTyped ? 'El yazısı var' : 'El yazısı yok'}
        </Button>
      ) : null}
      <Menu
        label="Asistanla çalış"
        align="start"
        side="top"
        trigger={(props) => (
          <Button {...props} size="sm" variant="ghost" icon={Sparkles}>
            Asistana gönder
          </Button>
        )}
      >
        <AskItems files={files} actions={actions} />
      </Menu>
      <Button size="sm" variant="ghost" icon={Download} onClick={() => void actions.downloadMany(files)}>
        İndir
      </Button>
      <Button size="sm" variant="ghost" icon={Trash2} className="text-danger" onClick={() => actions.remove(files)}>
        Sil
      </Button>
      <IconButton icon={X} size="sm" label="Seçimi kaldır" onClick={onClear} />
    </div>
  );
}

/**
 * "Asistanla çalış ▾": the study shortcuts as a button of their own. In the
 * preview's footer the list opens upward (`side="top"`), inside the dialog.
 */
export function AskMenuButton({ files, actions, side = 'bottom' }: { files: LibraryFile[]; actions: LibraryActions; side?: 'bottom' | 'top' }) {
  return (
    <Menu
      label="Asistanla çalış"
      align="end"
      side={side}
      trigger={(props) => (
        <Button {...props} variant="secondary" icon={Sparkles}>
          Asistanla çalış
        </Button>
      )}
    >
      <AskItems files={files} actions={actions} />
    </Menu>
  );
}
