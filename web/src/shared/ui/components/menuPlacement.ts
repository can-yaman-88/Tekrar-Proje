export type MenuSide = 'bottom' | 'top';
export type MenuAlign = 'start' | 'end';

interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Size {
  width: number;
  height: number;
}

export interface MenuPlacement {
  top: number;
  left: number;
  side: MenuSide;
}

/** Space between the button and the list. */
const GAP = 6;
/** The list keeps this far from the window's edges. */
const EDGE = 8;

/**
 * Where an open menu sits in the window (fixed, in px). It opens on `side`;
 * when the list doesn't fit there it opens on the other side, if that side
 * has more room. It is then pushed back inside the window.
 */
export function placeMenu(trigger: Rect, menu: Size, view: Size, side: MenuSide, align: MenuAlign): MenuPlacement {
  const room = { bottom: view.height - trigger.bottom - GAP - EDGE, top: trigger.top - GAP - EDGE };
  const other: MenuSide = side === 'bottom' ? 'top' : 'bottom';
  const chosen = room[side] < menu.height && room[other] > room[side] ? other : side;

  const top = chosen === 'bottom' ? trigger.bottom + GAP : trigger.top - GAP - menu.height;
  const left = align === 'end' ? trigger.right - menu.width : trigger.left;
  return {
    top: Math.max(EDGE, Math.min(top, view.height - EDGE - menu.height)),
    left: Math.max(EDGE, Math.min(left, view.width - EDGE - menu.width)),
    side: chosen,
  };
}
