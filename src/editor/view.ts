// Pan and zoom. A view maps page units to stage pixels:
// screen = page * scale + (x, y).

import type { Vec } from "../core/model";

export interface View { readonly scale: number; readonly x: number; readonly y: number }

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 8;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const toScreen = (view: View, p: Vec): Vec => [p[0] * view.scale + view.x, p[1] * view.scale + view.y];
export const toPage = (view: View, s: Vec): Vec => [(s[0] - view.x) / view.scale, (s[1] - view.y) / view.scale];

/** Zoom by a factor and keep the page point under the screen point `at` in place. */
export function zoomAt(view: View, at: Vec, factor: number, min = MIN_SCALE, max = MAX_SCALE): View {
  // A section transition can fit a very large drawing below the usual minimum.
  const scale = clamp(view.scale * factor, Math.min(min,view.scale), max);
  const p = toPage(view, at);
  return { scale, x: at[0] - p[0] * scale, y: at[1] - p[1] * scale };
}

export const panBy = (view: View, dx: number, dy: number): View => ({ ...view, x: view.x + dx, y: view.y + dy });
