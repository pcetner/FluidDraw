// Pan and zoom. A view maps page units to stage pixels:
// screen = page * scale + (x, y).

import type { Rect, Vec } from "../core/model";

export interface View { readonly scale: number; readonly x: number; readonly y: number }

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 8;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const toScreen = (view: View, p: Vec): Vec => [p[0] * view.scale + view.x, p[1] * view.scale + view.y];
export const toPage = (view: View, s: Vec): Vec => [(s[0] - view.x) / view.scale, (s[1] - view.y) / view.scale];

/** Zoom by a factor and keep the page point under the screen point `at` in place. */
export function zoomAt(view: View, at: Vec, factor: number): View {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const p = toPage(view, at);
  return { scale, x: at[0] - p[0] * scale, y: at[1] - p[1] * scale };
}

export const panBy = (view: View, dx: number, dy: number): View => ({ ...view, x: view.x + dx, y: view.y + dy });

/** The view that shows `bounds` in a stage of the given size. An empty page gets scale 1. */
export function fitView(bounds: Rect | undefined, width: number, height: number): View {
  if (!bounds) return { scale: 1, x: Math.round(width / 2), y: Math.round(height / 2) };
  const pad = 60;
  const w = Math.max(bounds.x1 - bounds.x0, 1), h = Math.max(bounds.y1 - bounds.y0, 1);
  const scale = clamp(Math.min((width - 2 * pad) / w, (height - 2 * pad) / h, 2), MIN_SCALE, MAX_SCALE);
  return {
    scale,
    x: width / 2 - ((bounds.x0 + bounds.x1) / 2) * scale,
    y: height / 2 - ((bounds.y0 + bounds.y1) / 2) * scale,
  };
}
