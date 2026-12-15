// During a pan or a zoom the browser moves the finished picture, and the page draws again when the movement stops.
// A large drawing then keeps the speed of the screen.

import type { View } from "./view";
import type { Size } from "./layout";

/** The picture goes this far past each edge of the window, in screen pixels. style.css has the same number. */
const MARGIN = 1500;
/** The page draws again after this many milliseconds without a movement. */
const REST = 140;
/** Past this change of scale the picture is too coarse, or the lines are too thin. */
const LARGEST = 2.5;

export function panLayer(sheet: HTMLElement, size: () => Size, redraw: () => void) {
  let drawn: View | undefined, key: readonly unknown[] = [], timer = 0, rested = false;
  return {
    /** Moves the picture and returns true if only the view changed since the page was drawn. `next` has all other things that the picture shows. */
    move(view: View, next: readonly unknown[]): boolean {
      const same = drawn && !rested && next.length === key.length && next.every((v,i) => v === key[i]);
      if (same && view !== drawn) {
        const scale = view.scale/drawn!.scale, x = view.x-drawn!.x*scale, y = view.y-drawn!.y*scale, {w,h} = size();
        const covered = x-MARGIN*scale <= 0 && y-MARGIN*scale <= 0 && x+(w+MARGIN)*scale >= w && y+(h+MARGIN)*scale >= h;
        if (covered && scale < LARGEST && scale > 1/LARGEST) {
          sheet.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
          sheet.classList.add("moving");
          clearTimeout(timer);
          timer = window.setTimeout(() => { rested = true; redraw(); },REST);
          return true;
        }
      }
      clearTimeout(timer);
      rested = false;
      drawn = view;
      key = next;
      sheet.style.transform = "";
      sheet.classList.remove("moving");
      return false;
    },
  };
}
