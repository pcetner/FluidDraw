// One gesture at a time. A gesture computes a preview from the document at
// its start and the pointer now. The runner calls it once for each animation
// frame, and once more at the end, so the commit is what the last frame showed.

import type { Vec } from "../core/model";
import type { App } from "./app";
import { toPage } from "./view";

export interface Pointer {
  /** Position in the browser window. */
  readonly client: Vec;
  /** Position on the page, in page units. */
  readonly page: Vec;
  readonly alt: boolean;
  readonly shift: boolean;
  /** True if the pointer is over the drawing area. */
  readonly inside: boolean;
}

export interface Gesture {
  /** Show the preview for this pointer position. */
  update(p: Pointer): void;
  /** Commit. `update` ran with the same pointer just before. */
  finish(p: Pointer): void;
  /** Undo anything that `update` changed outside the preview. */
  cancel?(): void;
  readonly cursor?: string;
}

interface Raw { client: Vec; alt: boolean; shift: boolean }

/** Keep the pointer events of this press on one element. */
export function capturePointer(element: Element, pointerId: number): void {
  try { element.setPointerCapture(pointerId); } catch { /* the pointer is already up */ }
}

export class GestureRunner {
  private active: Gesture | null = null;
  private last: Raw | null = null;
  private dirty = false;

  constructor(private readonly app: App, private readonly stage: HTMLElement) {
    app.before(() => this.flush());
  }

  get running(): boolean { return this.active !== null; }

  pointer(raw: Raw): Pointer {
    const r = this.stage.getBoundingClientRect();
    const local: Vec = [raw.client[0] - r.left, raw.client[1] - r.top];
    return {
      client: raw.client,
      page: toPage(this.app.view, local),
      alt: raw.alt,
      shift: raw.shift,
      inside: local[0] >= 0 && local[1] >= 0 && local[0] <= r.width && local[1] <= r.height,
    };
  }

  begin(gesture: Gesture, raw: Raw): void {
    this.cancel();
    this.active = gesture;
    this.app.busy = true;
    document.body.dataset.cursor = gesture.cursor ?? "";
    this.move(raw);
  }

  /** Record the pointer. The gesture updates on the next frame. */
  move(raw: Raw): void {
    if (!this.active) return;
    this.last = raw;
    this.dirty = true;
    this.app.invalidate();
  }

  /** A modifier key changed while the pointer did not move. */
  modifiers(alt: boolean, shift: boolean): void {
    if (this.active && this.last) this.move({ ...this.last, alt, shift });
  }

  /** The view changed while the pointer did not move. */
  refresh(): void {
    if (this.active && this.last) this.move(this.last);
  }

  private flush(): void {
    if (!this.active || !this.last || !this.dirty) return;
    this.dirty = false;
    this.active.update(this.pointer(this.last));
  }

  end(raw: Raw): void {
    const gesture = this.active;
    if (!gesture) return;
    const p = this.pointer(raw);
    gesture.update(p);
    this.clear();
    gesture.finish(p);
    this.app.invalidate();
  }

  /** Stop the gesture and put everything back. Returns true if a gesture was running. */
  cancel(): boolean {
    const gesture = this.active;
    if (!gesture) return false;
    this.clear();
    gesture.cancel?.();
    this.app.invalidate();
    return true;
  }

  private clear(): void {
    this.active = null;
    this.last = null;
    this.dirty = false;
    this.app.busy = false;
    this.app.show(null);
    delete document.body.dataset.cursor;
  }
}
