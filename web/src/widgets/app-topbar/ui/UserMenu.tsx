import { selectUserEmail, useSessionStore } from '@entities/session';
import { useSignOut } from '@features/auth';
import { paths } from '@shared/config';
import { Avatar, Menu, MenuItem, MenuLabel, MenuSeparator } from '@shared/ui';
import { ChevronDown, LogOut, Settings } from 'lucide-react';
import { useNavigate } from 'react-router';

export function UserMenu() {
  const email = useSessionStore(selectUserEmail);
  const signOut = useSignOut();
  const navigate = useNavigate();

  return (
    <Menu
      label="Hesap menüsü"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label="Hesap menüsü"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg pr-1.5 pl-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <Avatar email={email} className="size-7 text-xs" />
          <ChevronDown className="size-3.5" aria-hidden />
        </button>
      )}
    >
      <MenuLabel>
        <span className="block text-fg-subtle">Giriş yapılan hesap</span>
        <span className="block truncate text-sm font-medium text-fg">{email}</span>
      </MenuLabel>
      <MenuSeparator />
      <MenuItem icon={Settings} onSelect={() => void navigate(paths.settings)}>
        Ayarlar
      </MenuItem>
      <MenuItem icon={LogOut} tone="danger" disabled={signOut.isPending} onSelect={() => signOut.mutate()}>
        Çıkış yap
      </MenuItem>
    </Menu>
  );
}
