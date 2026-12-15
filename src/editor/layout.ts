// The layout of the page as numbers: the room that the bars and panels take
// from the drawing, the view that fits a drawing into the rest, the zoom
// steps, where a menu goes, and what Esc closes first. Nothing here knows the
// markup of the page, so tests can run it.

import type { Rect, Vec } from "../core/model";
import type { View } from "./view";
import { MAX_SCALE, MIN_SCALE, toScreen, zoomAt } from "./view";

/** The strips at the edges of the window that the bars and panels cover, in pixels. */
export interface Room { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface Size { readonly w: number; readonly h: number }

/** What decides the room. */
export interface Bars {
  /** The width of the window. */
  readonly width: number;
  /** True after Ctrl+\: no bar and no panel is on the page. */
  readonly hidden: boolean;
  /** True while the parts library is open. */
  readonly library: boolean;
  /** Reserve the properties panel when centering a selected item. */
  readonly properties?: boolean;
}

// The sizes of style.css.
export const TOP_BAR = 44;
export const EDGE = 10;
/** The width of the left panel: 18.5 percent of the window, with a lower and an upper limit. */
export const libraryWidth = (window: number): number => Math.max(212, Math.min(window*0.185, 320));
export const NARROW_LIBRARY_WIDTH = 88;
export const SIDE_WIDTH = 278;
/** Under this width the library has one column and the states bar sits above the zoom buttons. */
export const SMALL = 760;
/** Under this width the properties panel covers a part of the drawing. */
export const TIGHT = 900;
/** The free strip between a panel and the drawing. */
const GAP = 14;

/**
 * The room that `Fit` leaves free. The properties panel always has its room in
 * a wide window, so a click on a part does not put the panel on that part.
 * In a narrow window the panel covers a part of the drawing.
 */
export function fitRoom(bars: Bars): Room {
  if (bars.hidden) return { left: 40, top: 40, right: 40, bottom: 40 };
  const small = bars.width < SMALL;
  return {
    left: bars.library ? EDGE + (small ? NARROW_LIBRARY_WIDTH : libraryWidth(bars.width)) + GAP : 26,
    top: TOP_BAR + 16,
    right: bars.width < TIGHT && !bars.properties ? 20 : EDGE + SIDE_WIDTH + GAP + 2,
    bottom: small ? 112 : 66,
  };
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** The middle of the part of the window that the room leaves free. */
export function freeCentre(size: Size, room: Room): Vec {
  const w = Math.max(size.w - room.left - room.right, 1), h = Math.max(size.h - room.top - room.bottom, 1);
  return [room.left + w / 2, room.top + h / 2];
}

/**
 * The view that shows `bounds` in the part of the window that the room leaves
 * free. An empty page gets scale 1, with the page origin in the middle of
 * that part.
 */
export function fitView(bounds: Rect | undefined, size: Size, room: Room, minScale = MIN_SCALE): View {
  const centre = freeCentre(size, room);
  if (!bounds) return { scale: 1, x: Math.round(centre[0]), y: Math.round(centre[1]) };
  const pad = 24;
  const w = Math.max(bounds.x1 - bounds.x0, 1), h = Math.max(bounds.y1 - bounds.y0, 1);
  const freeW = Math.max(size.w - room.left - room.right - 2 * pad, 40), freeH = Math.max(size.h - room.top - room.bottom - 2 * pad, 40);
  const scale = clamp(Math.min(freeW / w, freeH / h, 2), minScale, MAX_SCALE);
  return {
    scale,
    x: centre[0] - ((bounds.x0 + bounds.x1) / 2) * scale,
    y: centre[1] - ((bounds.y0 + bounds.y1) / 2) * scale,
  };
}

/** The view that has this page point in the middle of the free part of the window, at the same zoom. */
export function centreView(view: View, at: Vec, size: Size, room: Room): View {
  const centre = freeCentre(size, room);
  return { scale: view.scale, x: centre[0] - at[0] * view.scale, y: centre[1] - at[1] * view.scale };
}

/** One click on a zoom button changes the scale by this factor. */
export const ZOOM_STEP = 1.25;

/** Zoom in (1) or out (-1) by one step, around the middle of the free part of the window. */
export function zoomStep(view: View, direction: 1 | -1, size: Size, room: Room): View {
  return zoomAt(view, freeCentre(size, room), direction === 1 ? ZOOM_STEP : 1 / ZOOM_STEP);
}

/** "125%" */
export const zoomText = (view: View): string => `${Math.round(view.scale * 100)}%`;

/** A box on the screen, in pixels. */
export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/**
 * A narrow window: the properties panel covers the item that it is about. The
 * view moves sideways so that the item is beside the panel. Returns the same
 * view if the item is clear of the panel, or if the window has no room.
 */
export function clearOf(view: View, item: Rect, panel: Box, gap = 16): View {
  const a = toScreen(view, [item.x0, item.y0]), b = toScreen(view, [item.x1, item.y1]);
  const covered = b[0] > panel.x - gap && a[0] < panel.x + panel.w && b[1] > panel.y && a[1] < panel.y + panel.h;
  if (!covered) return view;
  const shift = b[0] - (panel.x - gap);
  // The item must stay on the screen at its left side.
  if (a[0] - shift < gap) return view;
  return { ...view, x: view.x - shift };
}

/** Where a menu opens. "below": under its button. "above": over its button. "at": at the pointer. */
export type Side = "below" | "below-end" | "above" | "at";

/**
 * The top left corner of a menu of the given size, inside the window. `anchor`
 * is the box of the button, or a box with no size at the pointer.
 */
export function placeMenu(anchor: Box, size: Size, win: Size, side: Side, margin = EDGE): Vec {
  const gap = 4;
  let x = side === "below-end" ? anchor.x + anchor.w - size.w : anchor.x;
  let y = side === "above" ? anchor.y - gap - size.h : side === "at" ? anchor.y : anchor.y + anchor.h + gap;
  // A menu at the pointer that has no room below opens upward.
  if (side === "at" && y + size.h > win.h - margin && anchor.y - size.h >= margin) y = anchor.y - size.h;
  x = clamp(x, margin, Math.max(margin, win.w - size.w - margin));
  y = clamp(y, margin, Math.max(margin, win.h - size.h - margin));
  return [Math.round(x), Math.round(y)];
}

// ------------------------------------------------------------------- Esc

/** The things that Esc can close, in the order in which it closes them. */
export const ESC_ORDER = ["drag", "menu", "window", "connection", "armed", "compare", "selection"] as const;
export type EscStep = typeof ESC_ORDER[number];

/**
 * What Esc closes now: one thing at a time. A drag in progress stops first.
 * Then a menu closes, then a window, then a connection or a part that waits
 * for a click, then the comparison of two states, and the selection is last.
 */
export function escStep(open: Readonly<Record<EscStep, boolean>>): EscStep | null {
  return ESC_ORDER.find((step) => open[step]) ?? null;
}
