// The state of the page: the document, the selection, the view, and the
// preview of the gesture in progress.

import { cleanSections, collapsedChanged, fold, joinDroppedParts, prepareSections, sectionLayout, sectionSource, unfold } from "../core/section";
import { focusSource, focusView, unfocus } from "../core/section-focus";
import { equalData } from "../core/json";
import { wayKey } from "../core/section-ports";
import { pageFlow, pageWays } from "./flow-actions";
import { childLink } from "../core/model";
import { childState, followChildStates } from "../core/child";
import type { DrawingNote } from "../core/model";
import type { Document, PartTypeId, Rect, Selection, StyleId, Vec } from "../core/model";
import { emptyDocument } from "../core/model";
import type { CountedIds, LineJoin } from "../core/edit";
import { idSource } from "../core/edit";
import { allTypes } from "../core/parts";
import type { Schematic } from "../core/file";
import { DEFAULT_TITLE, newSchematic } from "../core/file";
import type { Fluid, Names, Naming } from "../core/names";
import { partNames, settle, usePresentLetters } from "../core/names";
import type { Drawing, State } from "../core/states";
import { defaultState, findState, flowRateOf, followParts, levelOf, positionOf } from "../core/states";
import { History } from "./history";
import type { Label } from "../core/labels";
import type { Pending } from "./pending";
import type { View } from "./view";
import type { Found } from "./render";
import type { CopyRun } from "./value-actions";
import { joinMessage, splitMessage } from "../core/value-notes";
import { confirmNames } from "./revision-actions";
import type { AskRename, RevisionComparison } from "./revision-actions";

/** Marks drawn over the document while the pointer hovers or drags. */
export interface Overlay {
  readonly guides: readonly { readonly from: Vec; readonly to: Vec }[];
  readonly portDots: readonly { readonly at: Vec; readonly hot: boolean; readonly label?: string }[];
  /** The part under the pointer, which shows the names of its ports. */
  readonly portNames?: string | undefined;
  /** Ports, junctions or loose ends that the gesture will connect to. */
  readonly targets: readonly Vec[];
  /** Lines that the gesture will connect to. */
  readonly targetLines: readonly string[];
  readonly marquee: Rect | null;
  /** Parts that are not placed yet. They are drawn faint. */
  readonly ghosts: readonly string[];
}

export const noOverlay: Overlay = { guides: [], portDots: [], targets: [], targetLines: [], marquee: null, ghosts: [] };

/** The view that compares two states. The second state is the state on the screen. */
export interface Compare {
  /** The ID of the first state. */
  readonly from: string;
  /** The ID of the state that was on the screen before the comparison. It is on the screen again when the comparison stops. */
  readonly before?: string;
}

/** The drawing of a page that has not opened one yet. */
const BLANK = newSchematic();

type SavedDrawing = Drawing & Pick<Schematic, "revisions">;
interface UndoState {
  readonly history: History<SavedDrawing>;
  readonly ids: CountedIds;
}

export class App {
  childFocus?: string;
  cancelChildPlacement?: () => void;
  readonly childPath: {file:Schematic; use:import("../core/child").Use; state:string; view:View; restore:()=>void}[] = [];
  openChild(use: import("../core/child").Use): void {
    const file=this.file(), state=this.stateId, undo=this.undoState(), view=this.view, focus=this.focus;
    const previous=[...this.childPath], selected=this.selection;
    this.load(use[childLink].copy);
    this.childPath.push(...previous,{file,use,state,view,restore:()=>{
      this.load(file,undo);
      this.setFocus(focus);
      this.view=view; this.stateId=state; this.select(selected);
      this.childPath.push(...previous);
    }});
    this.showState(childState(use,state),false);
  }
  /** The ID of the sub-schematic that the open tab shows alone, or null when the tab shows the whole drawing. */
  focus: string | null = null;
  /** The focused section disappeared during an edit or history change. */
  focusLost?: () => void;
  /** Open a section in its own tab. Set by the tabs. */
  editSection?: (id: string) => void;
  /** Follow a boundary pipe back to the main tab. */
  goToExit?: (id: string) => Promise<void>;
  /** Show only this sub-schematic, or the whole drawing. It is a choice of the view: no undo step, and not in the file. */
  setFocus(id: string | null): void {
    if (id !== null && !this.doc.sections?.some(s => s.id === id)) id = null;
    if (id === this.focus) return;
    this.focus = id;
    this.pending = this.armed = this.preview = null;
    this.hover = this.hoverSection = this.found = null;
    this.overlay = noOverlay;
    this.labels = [];
    this.select([]);
  }
  /** Given a boundary pipe ID (data-exit-id), return the unique far part ID, if any. */
  exitAt(id: string): string | undefined {
    return focusSource(this.canvasDoc)?.exits.get(id)?.part;
  }
  revisionPanel = false;
  pendingNames?: Promise<void>;
  revisionCompare: RevisionComparison | null = null;
  askRename: AskRename = (_question, answer) => answer([]);
  readOnlyMessage(): void { if (this.childPath.length || this.childFocus) { this.message("This saved child revision is read-only."); return; } this.message("The drawing is read-only while you compare revisions. Choose Done to edit it."); }
  copy: CopyRun | null = null;
  /** The committed document. */
  doc: Document = emptyDocument;
  /** The committed states. The first is the Default State. They are one undo step together with the document. */
  states: readonly State[] = BLANK.states;
  /** The committed symbol style. It is one undo step together with the document. */
  style: StyleId = BLANK.style;
  /** The committed fluids. They are one undo step together with the document. */
  fluids: readonly Fluid[] = BLANK.fluids;
  /** How the parts get their names, as committed. It is one undo step together with the document. */
  naming: Naming = BLANK.naming;
  /** False while the drawing hides the names of the parts. It is a choice of the view, as the theme is: no undo step. */
  showNames = true;
  /** True while the drawing shows the flow in its pipes. It is a choice of the view too. */
  showFlow = true;
  /** The names on the drawing as they were drawn last. A click on a name selects its part. */
  labels: readonly Label[] = [];
  /** The ID of the state on the screen. It is a view choice: not an undo step, and not in the file. */
  stateId: string = this.states[0]!.id;
  /** Set while the page compares two states. */
  compare: Compare | null = null;
  /** Goes up by 1 each time a drawing opens. */
  loads = 0;
  levelReplay = 0;
  /** The document of the gesture in progress. It is drawn in place of `doc`. */
  preview: Document | null = null;
  overlay: Overlay = noOverlay;
  selection: ReadonlySet<string> = new Set();
  /** The part, line or junction under the pointer. It is drawn in the colour of the selection. */
  hover: string | null = null;
  hoverSection: string | null = null;
  /** The matches of the open Find window. The rest of the drawing is faint. */
  found: Found | null = null;
  /** Keep a restored selection at its previous screen position. */
  keepSelectionView = false;
  view: View = { scale: 1, x: 0, y: 0 };
  /** The part type that the next click on the page places. */
  armed: PartTypeId | { readonly note: DrawingNote } | { readonly saved: string; readonly type: PartTypeId; readonly doc: Document } | null = null;
  /** The connection that the first click on a dot started. The next click finishes it. */
  pending: Pending | null = null;
  /** True while a gesture runs. The empty-page hint hides. */
  busy = false;
  /** Reads the current draft while the symbol editor is open. */
  symbolHasChanges?: () => boolean;
  /** Gives the IDs of new items. It starts after the highest ID that the open drawing ever had. */
  ids: CountedIds = idSource(BLANK.lastId);
  /** The title of the open drawing. It is part of the file, and it is not an undo step. */
  title = DEFAULT_TITLE;
  /** Shows a short message. Set by the page. */
  message: (text: string, changes?: readonly string[]) => void = () => {};
  /** Runs after every commit, undo and redo. Set by the page, which saves the drawing. */
  changed: () => void = () => {};
  /** A commit, undo or redo changed which sections are closed. */
  sectionsChanged?: (before: Document) => void;
  /** Runs when another state comes on the screen by a choice of the user. Set by the page, which remembers it. */
  stateShown: () => void = () => {};

  /** The open drawing as it was read. It holds the data that this step does not edit. */
  private base: Schematic = BLANK;
  private history = new History<SavedDrawing>({ revisions: BLANK.revisions, doc: this.doc, states: this.states, style: this.style, fluids: this.fluids, naming: this.naming });
  private readonly watchers: (() => void)[] = [];
  private frame = 0;
  private readonly beforeFrame: (() => void)[] = [];
  private readonly onFrame: (() => void)[] = [];

  /** Keep the counter with the history, including IDs used by steps that were undone. */
  undoState(): UndoState { return { history: this.history, ids: this.ids }; }

  /** Open another drawing with a fresh history, or resume the same saved version. */
  load(file: Schematic, undo?: UndoState): void {
    this.hoverSection = null;
    this.childPath.length=0;
    this.childFocus=undefined;
    this.focus = null;
    this.copy = null;
    this.pending = null;
    this.armed = null;
    this.loads++;
    this.base = file;
    this.revisionPanel = false;
    this.revisionCompare = null;
    this.title = file.title;
    // A file that `read` gave has a number for every part. A drawing that code made gets its numbers here.
    this.doc = settle(file.doc, file);
    prepareSections(this.doc,file);
    this.states = file.states;
    this.style = file.style;
    this.fluids = file.fluids;
    this.naming = file.naming;
    this.labels = [];
    this.stateId = defaultState(file.states).id;
    this.compare = null;
    this.history = undo?.history ?? new History<SavedDrawing>({ revisions: file.revisions, doc: this.doc, states: file.states, style: file.style, fluids: file.fluids, naming: file.naming });
    this.ids = undo?.ids ?? idSource(file.lastId);
    if (undo) this.adopt();
    this.selection = new Set();
    this.hover = null;
    this.show(null);
  }

  /** The open drawing as a file. */
  file(): Schematic {
    return { ...this.base, revisions: this.history.present.revisions, title: this.title, lastId: { ...this.base.lastId, ...this.ids.last() }, doc: this.doc, states: this.states, style: this.style, fluids: this.fluids, naming: this.naming };
  }

  /** What the names of the parts depend on: the fluids and the letters. */
  get names(): Names { return this.history.present; }

  /** The document and the states together, as undo and redo keep them. */
  get drawing(): Drawing { return this.history.present; }
  /** The state on the screen. */
  get state(): State { return findState(this.states, this.stateId) ?? defaultState(this.states); }

  /**
   * Put a state on the screen. An ID that the drawing does not have shows the
   * Default State. `remember` is false when the page restores the choice of an earlier visit.
   */
  showState(id: string, remember = true): void {
    const next = (findState(this.states, id) ?? defaultState(this.states)).id;
    if (next !== this.stateId) {
      this.stateId = next;
      if (remember) this.stateShown();
    }
    this.invalidate();
  }

  /** Run `fn` after every commit, undo and redo, after `changed`. */
  watch(fn: () => void): () => void {
    this.watchers.push(fn);
    return () => { const i = this.watchers.indexOf(fn); if (i >= 0) this.watchers.splice(i, 1); };
  }

  /** Use the same view for gestures, including a library type prepared for placement. */
  viewOf(doc: Document): Document {
    return this.focus ? focusView(doc,this.focus,this.names) : fold(doc);
  }
  get canvasDoc(): Document { return this.viewOf(this.doc); }
  get shown(): Document { return this.viewOf(this.preview ?? this.doc); }
  /** Limit both sides of a revision comparison, including removed items. */
  get canvasReview(): RevisionComparison | null {
    const review = this.revisionCompare, id = this.focus;
    if (!review || !id) return review;
    const project = (file: Schematic) => ({...file,doc:focusView(file.doc,id,file)});
    return {...review,before:project(review.before),after:project(review.after)};
  }
  /** Commands on real items use raw coordinates, limited to the current section. */
  get editDoc(): Document { return this.focus ? this.canvasDoc : this.doc; }

  /** Resolve a canvas edit before validation, naming and state updates. */
  fullDoc(view: Document): Document {
    const source = sectionSource(view);
    if (source) view = unfold(view,source);
    const id = focusSource(view)?.id ?? this.focus;
    return id ? unfocus(view,this.doc,id) : cleanSections(view,this.doc);
  }

  commitDrop(view: Document, ids: readonly string[], select?: Iterable<string>): void {
    if (this.focus) { this.commit(view,select); return; }
    const source = sectionSource(view);
    const doc = source ? unfold(view,source) : view;
    this.commit(joinDroppedParts(doc,this.doc,ids),select);
  }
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

  /**
   * Make `doc` the document, as one undo step. A pending connection stops first.
   * The states follow the parts: a new part gets its position in the Default
   * State, and a part that is gone loses its entries.
   */
  commit(doc: Document, select?: Iterable<string>, joins: readonly LineJoin[] = [], messages: readonly string[] = []): void {
    const note = [...messages, joinMessage(joins), splitMessage(this.doc, doc)].filter(Boolean).join(" ");
    this.commitDrawing({ doc, states: this.states }, select);
    if (note) this.message(note);
  }

  /** Make `states` the states, as one undo step. */
  commitStates(states: readonly State[], source?:string): void {
    this.commitDrawing({ doc:followChildStates(this.doc,states,source),states });
  }

  /** Make `style` the symbol style, as one undo step. Nothing else changes: every part keeps its ports, its position and its lines. */
  commitStyle(style: StyleId): void {
    this.commitDrawing({ doc: this.doc, states: this.states, style });
  }

  /** Make a document, fluids or the way that parts get their names the drawing, as one undo step. What is left out stays. */
  commitNames(next: Partial<Pick<Drawing, "doc" | "fluids" | "naming">>): void {
    this.commitDrawing({ doc: next.doc ?? this.doc, states: this.states, fluids: next.fluids, naming: next.naming });
  }

  /**
   * Make a document and states the drawing, as one undo step. Without a
   * style, fluids or naming, those stay. With `amend`, the change joins the
   * last undo step if `amend` is still the drawing. The names follow the
   * change: a new part gets its number, a new line takes the fluid of what it
   * connects to, and no two parts keep the same name.
   */
  commitDrawing(
    next: Pick<Drawing, "doc" | "states"> & { readonly [K in "style" | "fluids" | "naming"]?: Drawing[K] | undefined },
    select?: Iterable<string>, amend?: Drawing,
  ): void | Promise<void> {
    if (this.revisionCompare || this.childPath.length || this.childFocus) { this.readOnlyMessage(); return; }
    this.cancelPending();
    const style = next.style ?? this.style, fluids = next.fluids ?? this.fluids;
    const editableLines = this.focus ? new Set(this.canvasDoc.lines.map(l => l.id)) : undefined;
    const was = { doc: this.doc, names: this.names, editableLines };
    // Migrating an old naming style would rewrite parts outside the section.
    const full = this.fullDoc(next.doc), letters = next.naming ?? this.naming;
    const { doc: renamed, naming } = this.focus ? {doc:full,naming:letters} : usePresentLetters(full,letters,was);
    const doc = settle(renamed, { fluids, naming }, was, {...next.states[0]?.set,...next.states.find(s => s.id === this.stateId)?.set},this.stateId);
    const before = this.history.present;
    const apply = (approved: Document) => {
      if (this.history.present !== before || this.revisionCompare) return;
      this.applyDrawing(approved, followParts(next.states, this.doc.parts, approved.parts, approved), style, fluids, naming, select, amend);
    };
    if (before.revisions.length && (doc !== this.doc || naming !== this.naming || fluids !== this.fluids)) {
      try {
        const pending = confirmNames(this.file(), doc, {fluids, naming}, this.askRename, apply);
        if (pending) {
          this.pendingNames = pending;
          return pending.catch(error => this.message((error as Error).message))
            .finally(() => { if (this.pendingNames === pending) this.pendingNames = undefined; });
        }
      }
      catch (error) { this.message((error as Error).message); }
    } else apply(doc);
  }

  private applyDrawing(doc: Document, states: readonly State[], style: StyleId, fluids: readonly Fluid[], naming: Naming,
    select?: Iterable<string>, amend?: Drawing): void {
    if (doc !== this.doc || states !== this.states || style !== this.style || fluids !== this.fluids || naming !== this.naming) {
      this.copy = null;
      const drawing: SavedDrawing = { doc, states, style, fluids, naming, revisions: this.history.present.revisions };
      if (amend && amend === this.history.present && this.history.canUndo) this.history.replace(drawing);
      else this.history.push(drawing);
      this.adopt();
      this.notify();
    }
    this.select(select ?? this.selection);
  }

  commitRevision(revisions: Schematic["revisions"]): void {
    if (this.revisionCompare || this.childPath.length) { this.readOnlyMessage(); return; }
    this.history.push({...this.history.present, revisions});
    this.notify();
    this.invalidate();
  }

  undo(): void { this.historyStep("undo"); }
  redo(): void { this.historyStep("redo"); }

  // Include labels and the current state. The document alone omits both.
  private focusPicture() {
    const view = this.canvasDoc, focus = focusSource(view)!;
    const types = new Set(view.parts.map(p => p.type));
    const names = this.showNames && partNames(this.doc,this.names);
    const flow = this.showFlow && !this.compare ? pageFlow(this) : null;
    const ways = pageWays(this,true);
    return {
      style:this.style,name:this.doc.sections?.find(s => s.id === focus.id)?.name,
      types:view.library?.types.filter(t => types.has(t.id)) ?? [],
      symbols:view.library?.symbols.filter(s => types.has(s.type) && s.style === this.style) ?? [],
      notes:view.notes ?? [],junctions:view.junctions,
      parts:view.parts.map(p => [p,p[childLink],names && names.get(p.id),positionOf(this.states,this.stateId,p,view),
        levelOf(this.states,this.stateId,p.id),flow?.parts[p.id]]),
      lines:view.lines.map(l => [l,flow?.lines[l.id],flowRateOf(this.states,this.stateId,l.id),
        this.fluids.find(f => f.id === l.fluid)?.color]),
      exits:[...focus.exits].map(([id,e]) => [e.name,e.side,e.which,ways.get(wayKey(focus.id,id))]),
    };
  }

  private historyStep(step: "undo" | "redo"): void {
    if (this.revisionCompare || this.childPath.length) { this.readOnlyMessage(); return; }
    this.cancelPending();
    const before = this.focus && this.focusPicture();
    if (!this.history[step]()) return;
    this.restore();
    this.notify();
    if (before && this.focus && equalData(before,this.focusPicture()))
      this.message((step === "undo" ? "Undid" : "Redid")+" a change in another part of the drawing.");
  }

  private notify(): void {
    this.changed();
    for (const fn of this.watchers) fn();
  }

  /** Take the document and the states of the history. A view of a state that is gone shows the Default State. */
  private adopt(): void {
    const { doc, states, style, fluids, naming } = this.history.present;
    const previous = this.doc;
    const changed = collapsedChanged(previous.sections,doc.sections);
    const before = changed && this.canvasDoc;
    this.doc = doc;
    if (this.armed && (typeof this.armed !== "string" || !allTypes(doc).some((t) => t.type === this.armed))) this.armed = null;
    this.states = states;
    this.style = style;
    this.fluids = fluids;
    this.naming = naming;
    const first = defaultState(states).id;
    if (!findState(states, this.stateId)) this.stateId = first;
    if (this.compare && !findState(states, this.compare.from)) this.compare = { ...this.compare, from: first };
    if (this.focus && !doc.sections?.some(s => s.id === this.focus)) {
      this.setFocus(null);
      this.focusLost?.();
    }
    if (before) {
      // Port hints and the hover target belong to the previous geometry.
      this.hover = this.hoverSection = null;
      this.preview = null;
      this.overlay = noOverlay;
      this.sectionsChanged?.(before);
    }
  }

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
    this.copy = null;
    this.adopt();
    this.preview = null;
    this.overlay = noOverlay;
    this.select(this.selection);
  }

  /** Select these IDs. IDs that are not in the document are dropped. */
  select(ids: Iterable<string>, keepView = false): void {
    this.keepSelectionView = keepView;
    this.childFocus=undefined;
    const known = new Set<string>();
    const doc = this.canvasDoc;
    for (const list of [doc.parts, doc.junctions, doc.lines, doc.notes ?? [],doc.sections ?? []]) for (const item of list) known.add(item.id);
    this.selection = new Set([...ids].map(id => known.has(id) || this.focus ? id : this.doc.sections?.length ? sectionLayout(this.doc).owner.get(id) ?? id : id).filter(id => known.has(id)));
    if (this.copy && (this.selection.size !== 1 || !this.selection.has(this.copy.source.id))) this.copy = null;
    this.invalidate();
  }

  /** The selection by kind. */
  selected(ids: ReadonlySet<string> = this.selection, doc = this.doc): Selection {
    const pick = (list: readonly { readonly id: string }[]): string[] =>
      list.filter((item) => ids.has(item.id)).map((item) => item.id);
    return { ...(doc.notes?.length && {notes:pick(doc.notes)}), parts: pick(doc.parts), junctions: pick(doc.junctions), lines: pick(doc.lines) };
  }

  /** Show the document and the marks of a gesture in progress, or clear them. */
  show(preview: Document | null, overlay: Overlay = noOverlay): void {
    this.preview = preview;
    this.overlay = overlay;
    this.invalidate();
  }
}
