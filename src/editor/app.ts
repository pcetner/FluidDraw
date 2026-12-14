// The state of the page: the document, the selection, the view, and the
// preview of the gesture in progress.

import type { Document, PartTypeId, Rect, Selection, Vec } from "../core/model";
import { emptyDocument } from "../core/model";
import { idSource } from "../core/edit";
import { History } from "./history";
import type { Pending } from "./pending";
import type { View } from "./view";

/** Marks drawn over the document while the pointer hovers or drags. */
export interface Overlay {
  readonly guides: readonly { readonly from: Vec; readonly to: Vec }[];
  readonly portDots: readonly { readonly at: Vec; readonly hot: boolean }[];
  /** Ports, junctions or loose ends that the gesture will connect to. */
  readonly targets: readonly Vec[];
  /** Lines that the gesture will connect to. */
  readonly targetLines: readonly string[];
  readonly marquee: Rect | null;
  /** Parts that are not placed yet. They are drawn faint. */
  readonly ghosts: readonly string[];
}

export const noOverlay: Overlay = { guides: [], portDots: [], targets: [], targetLines: [], marquee: null, ghosts: [] };

export class App {
  /** The committed document. */
  doc: Document = emptyDocument;
  /** The document of the gesture in progress. It is drawn in place of `doc`. */
  preview: Document | null = null;
  overlay: Overlay = noOverlay;
  selection: ReadonlySet<string> = new Set();
  view: View = { scale: 1, x: 0, y: 0 };
  /** The part type that the next click on the page places. */
  armed: PartTypeId | null = null;
  /** The connection that the first click on a dot started. The next click finishes it. */
  pending: Pending | null = null;
  /** True while a gesture runs. The empty-page hint hides. */
  busy = false;
  readonly ids = idSource();
  /** Shows a short message. Set by the page. */
  message: (text: string) => void = () => {};

  private readonly history = new History<Document>(emptyDocument);
  private frame = 0;
  private readonly beforeFrame: (() => void)[] = [];
  private readonly onFrame: (() => void)[] = [];

  /** The document on the screen. */
  get shown(): Document { return this.preview ?? this.doc; }
  get canUndo(): boolean { return this.history.canUndo; }
  get canRedo(): boolean { return this.history.canRedo; }

  /** Run `fn` at the start of every frame, before drawing. */
  before(fn: () => void): void { this.beforeFrame.push(fn); }
  /** Run `fn` on every frame that draws. */
  draw(fn: () => void): void { this.onFrame.push(fn); }

  /** Ask for one redraw on the next animation frame. */
  invalidate(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      for (const fn of this.beforeFrame) fn();
      for (const fn of this.onFrame) fn();
    });
  }

  /** Make `doc` the document, as one undo step. A pending connection stops first. */
  commit(doc: Document, select?: Iterable<string>): void {
    this.cancelPending();
    if (doc !== this.doc) {
      this.history.push(doc);
      this.doc = doc;
    }
    this.select(select ?? this.selection);
  }

  undo(): void { this.cancelPending(); if (this.history.undo()) this.restore(); }
  redo(): void { this.cancelPending(); if (this.history.redo()) this.restore(); }

  /**
   * Stop the pending connection. The document does not change, and the page
   * shows the committed document again. Returns true if a connection was pending.
   */
  cancelPending(): boolean {
    if (!this.pending) return false;
    this.pending = null;
    this.show(null);
    return true;
  }

  private restore(): void {
    this.doc = this.history.present;
    this.preview = null;
    this.overlay = noOverlay;
    this.select(this.selection);
  }

  /** Select these IDs. IDs that are not in the document are dropped. */
  select(ids: Iterable<string>): void {
    const known = new Set<string>();
    for (const list of [this.doc.parts, this.doc.junctions, this.doc.lines]) for (const item of list) known.add(item.id);
    this.selection = new Set([...ids].filter((id) => known.has(id)));
    this.invalidate();
  }

  /** The selection by kind. */
  selected(ids: ReadonlySet<string> = this.selection): Selection {
    const pick = (list: readonly { readonly id: string }[]): string[] =>
      list.filter((item) => ids.has(item.id)).map((item) => item.id);
    return { parts: pick(this.doc.parts), junctions: pick(this.doc.junctions), lines: pick(this.doc.lines) };
  }

  /** Show the document and the marks of a gesture in progress, or clear them. */
  show(preview: Document | null, overlay: Overlay = noOverlay): void {
    this.preview = preview;
    this.overlay = overlay;
    this.invalidate();
  }
}
