import { describe, expect, it } from 'vitest';
import { placeMenu } from './menuPlacement';

const view = { width: 1200, height: 800 };
const menu = { width: 224, height: 120 };
// A "···" button 28 px square.
const button = (top: number, left = 1000) => ({ top, bottom: top + 28, left, right: left + 28 });

describe('placeMenu', () => {
  it('opens below the button, its right edge on the button’s right edge', () => {
    expect(placeMenu(button(200), menu, view, 'bottom', 'end')).toEqual({ top: 234, left: 804, side: 'bottom' });
  });

  it('opens from the button’s left edge with align start', () => {
    expect(placeMenu(button(200, 100), menu, view, 'bottom', 'start')).toEqual({ top: 234, left: 100, side: 'bottom' });
  });

  it('a button at the bottom of the window opens its list upward', () => {
    // The MAS task row at the end of the page: 50 px left below the button.
    expect(placeMenu(button(722), menu, view, 'bottom', 'end')).toEqual({ top: 596, left: 804, side: 'top' });
  });

  it('side top stays on top when it fits, and turns down when it does not', () => {
    expect(placeMenu(button(400), menu, view, 'top', 'end').side).toBe('top');
    expect(placeMenu(button(40), menu, view, 'top', 'end')).toEqual({ top: 74, left: 804, side: 'bottom' });
  });

  it('when neither side fits, opens where there is more room', () => {
    const tall = { width: 224, height: 500 };
    expect(placeMenu(button(420), tall, view, 'bottom', 'end').side).toBe('top');
    expect(placeMenu(button(300), tall, view, 'bottom', 'end').side).toBe('bottom');
    // Pushed back inside the window rather than running off its bottom edge.
    expect(placeMenu(button(300), tall, view, 'bottom', 'end').top).toBe(800 - 8 - 500);
  });

  it('never runs off the left or right edge', () => {
    expect(placeMenu(button(200, 20), menu, view, 'bottom', 'end').left).toBe(8);
    expect(placeMenu(button(200, 1150), menu, view, 'bottom', 'start').left).toBe(1200 - 8 - 224);
  });
});
