import { animationFactor } from "./options";
// A smooth move of the view, so that the person sees where the drawing goes.

import type { App } from "./app";
import type { View } from "./view";
import type { Size } from "./layout";
import { toPage } from "./view";

interface Move { frame: number; now: View; readonly to: View }
const moves = new WeakMap<App, Move>();

/** The view at the end of the move that runs now, or the present view. */
export function restingView(app: App): View {
  const move = moves.get(app);
  return move && app.view === move.now ? move.to : app.view;
}

/** Move from the present view to `to`. A long way zooms out in the middle of the move, so that the
 *  places between the two stay recognizable. The wheel, a drag or another move ends this move. */
export function glide(app: App, to: View, size: Size): void {
  cancelAnimationFrame(moves.get(app)?.frame ?? 0);
  moves.delete(app);
  const from = app.view, middle = [size.w / 2, size.h / 2] as const;
  const a = toPage(from, middle), b = toPage(to, middle);
  const way = Math.hypot((b[0] - a[0]) * from.scale, (b[1] - a[1]) * from.scale);
  const factor = animationFactor();
  if (way < 1 && Math.abs(from.scale - to.scale) < 1e-6 || factor === 0) {
    app.view = to; app.invalidate(); return;
  }
  const screens = way / Math.hypot(size.w, size.h), out = Math.min(1.5, Math.max(0, screens - 0.5));
  const time = factor * Math.min(900, 350 + 350 * screens);
  let start: number | undefined;
  const move: Move = { frame: 0, now: from, to };
  const step = (now: number): void => {
    if (app.view !== move.now) return;
    start ??= now;
    const t = animationFactor() === 0 ? 1 : Math.min(1, (now - start) / time), s = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const scale = from.scale * (to.scale / from.scale) ** s / (1 + out * Math.sin(Math.PI * s));
    move.now = t === 1 ? to : { scale, x: middle[0] - (a[0] + (b[0] - a[0]) * s) * scale, y: middle[1] - (a[1] + (b[1] - a[1]) * s) * scale };
    app.view = move.now;
    app.invalidate();
    if (t < 1) move.frame = requestAnimationFrame(step);
  };
  moves.set(app, move);
  move.frame = requestAnimationFrame(step);
}
