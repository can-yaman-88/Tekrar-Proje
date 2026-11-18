import type { LucideIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from '../../lib/cn';
import { placeMenu, type MenuAlign, type MenuSide } from './menuPlacement';

interface MenuContextValue {
  close: () => void;
}

const MenuContext = createContext<MenuContextValue | null>(null);

/** Spread onto the button that opens the menu. */
export interface MenuTriggerProps {
  ref: Ref<HTMLButtonElement>;
  id: string;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

export interface MenuProps {
  /** Names the menu for screen readers. */
  label: string;
  trigger: (props: MenuTriggerProps) => ReactNode;
  children: ReactNode;
  align?: MenuAlign;
  /**
   * Where the list opens. 'top' for a button along the bottom edge (a dialog's
   * footer, a bar pinned to the bottom). Either way the list turns to the other
   * side when it doesn't fit in the window.
   */
  side?: MenuSide;
  className?: string;
}

const itemsOf = (menu: HTMLElement | null): HTMLElement[] =>
  menu ? Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')) : [];

/** Focus without scrolling: opening a menu must never move the page or the list it sits in. */
const focusQuietly = (el: HTMLElement | undefined) => el?.focus({ preventScroll: true });

/**
 * A dropdown menu (WAI-ARIA menu button): arrow keys move, Escape closes and
 * returns to the button, a click outside closes.
 *
 * The open list is a popover in the browser's top layer, placed next to its
 * button. A parent's `overflow-hidden`, `opacity` or blur therefore can't cut
 * it off, fade it or paint over it (the MAS task rows have all three). It stays
 * where it is in the DOM, so focus order, clicks and a modal dialog around it
 * work as before.
 */
export function Menu({ label, trigger, children, align = 'end', side = 'bottom', className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [focusLast, setFocusLast] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const menuId = useId();

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Before paint: lift the list into the top layer and put it by its button.
  // It follows the button while anything scrolls or the window resizes.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const button = triggerRef.current;
    if (!open || !menu || !button) return;
    if (typeof menu.showPopover === 'function' && !menu.matches(':popover-open')) menu.showPopover();
    const place = () => {
      const at = placeMenu(
        button.getBoundingClientRect(),
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
        side,
        align,
      );
      menu.style.top = `${at.top}px`;
      menu.style.left = `${at.left}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, side, align]);

  useEffect(() => {
    if (!open) return;
    const items = itemsOf(menuRef.current);
    focusQuietly(focusLast ? items[items.length - 1] : items[0]);

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, focusLast]);

  const openWith = (last: boolean) => {
    setFocusLast(last);
    setOpen(true);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openWith(event.key === 'ArrowUp');
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = itemsOf(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => focusQuietly(items[(i + items.length) % items.length]);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(index + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(items.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        close(true);
        break;
      case 'Tab':
        close();
        break;
    }
  };

  return (
    <MenuContext value={{ close: () => close() }}>
      <div className={className}>
        {trigger({
          ref: triggerRef,
          id: triggerId,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-controls': menuId,
          onClick: () => (open ? close() : openWith(false)),
          onKeyDown: onTriggerKeyDown,
        })}
        {open ? (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            popover="manual"
            onKeyDown={onMenuKeyDown}
            className="fixed inset-auto z-40 m-0 max-h-[calc(100dvh-1rem)] min-w-56 animate-slide-up overflow-y-auto rounded-xl border border-border bg-surface p-1 text-fg shadow-raised"
          >
            {children}
          </div>
        ) : null}
      </div>
    </MenuContext>
  );
}

export interface MenuItemProps {
  icon?: LucideIcon;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  children: ReactNode;
}

export function MenuItem({ icon: Icon, onSelect, tone = 'default', disabled, children }: MenuItemProps) {
  const menu = useContext(MenuContext);
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      onClick={() => {
        menu?.close();
        onSelect();
      }}
      className={cn(
        'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm outline-none',
        'focus-visible:bg-surface-hover hover:bg-surface-hover disabled:opacity-50',
        tone === 'danger' ? 'text-danger' : 'text-fg',
      )}
    >
      {Icon ? <Icon className={cn('size-4', tone === 'danger' ? 'text-danger' : 'text-fg-muted')} aria-hidden /> : null}
      {children}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border" />;
}

/** A non-interactive heading inside the menu (the signed-in address). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1.5 text-xs text-fg-muted">{children}</div>;
}
