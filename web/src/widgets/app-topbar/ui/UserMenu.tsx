import { selectUserEmail, useSessionStore } from '@entities/session';
import { useSignOut } from '@features/auth';
import { FeedbackDialog } from '@features/feedback';
import { paths } from '@shared/config';
import { Avatar, Menu, MenuItem, MenuLabel, MenuSeparator, useThemeStore } from '@shared/ui';
import { ChevronDown, CircleHelp, History, LogOut, MessageSquareWarning, Moon, Settings, Sun } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

/** The account's own things: Ayarlar, Geçmiş, light or dark, help and signing out. */
export function UserMenu({ askGuide }: { askGuide: () => void }) {
  const email = useSessionStore(selectUserEmail);
  const signOut = useSignOut();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const scheme = useThemeStore((s) => s.scheme);
  const neon = useThemeStore((s) => s.skin === 'neon');
  const setPreference = useThemeStore((s) => s.setPreference);

  return (
    <>
      <Menu
        label="Hesap menüsü"
        trigger={(props) => (
          <button
            type="button"
            {...props}
            aria-label="Hesap menüsü"
            className="inline-flex h-10 items-center pointer-coarse:h-11 gap-2 rounded-lg pr-2 pl-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <Avatar email={email} className="size-7 text-xs" />
            <ChevronDown className="size-3.5" aria-hidden />
          </button>
        )}
      >
        <MenuLabel>
          <span className="block text-fg-muted">Giriş yapılan hesap</span>
          <span className="block truncate text-sm font-medium text-fg">{email}</span>
        </MenuLabel>
        <MenuSeparator />
        <MenuItem icon={Settings} onSelect={() => void navigate(paths.settings)}>
          Ayarlar
        </MenuItem>
        <MenuItem icon={History} onSelect={() => void navigate(paths.history)}>
          Geçmiş
        </MenuItem>
        {/* Neon has its own dark ground; the choice rests until it is off. */}
        {neon ? null : (
          <MenuItem icon={scheme === 'light' ? Moon : Sun} onSelect={() => setPreference(scheme === 'light' ? 'dark' : 'light')}>
            {scheme === 'light' ? 'Koyu görünüm' : 'Açık görünüm'}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={CircleHelp} onSelect={askGuide}>
          Bu sayfayı Rehber’e sor
        </MenuItem>
        <MenuItem icon={MessageSquareWarning} onSelect={() => setFeedbackOpen(true)}>
          Bir şey mi ters gitti?
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={LogOut} tone="danger" disabled={signOut.isPending} onSelect={() => signOut.mutate()}>
          Çıkış yap
        </MenuItem>
      </Menu>
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} pathname={pathname} />
    </>
  );
}
