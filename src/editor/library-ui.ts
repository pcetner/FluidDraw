import { chord, keysFor } from "./commands";
import { options } from "./options";
// The parts library: a search field, and the part types in their groups, each
// as a symbol in the style of the drawing with its name. Drag a symbol onto
// the drawing, or click a symbol and then click the drawing. The P key hides
// the library and shows it again.

import { newNote, noteNames } from "../core/notes";
import type { NoteKind } from "../core/model";
import type { Document, PartType, StyleId, Vec } from "../core/model";
import { allTypes, partType, partTypes } from "../core/parts";
import { openSymbol } from "./open-symbol-ui";
import { disarm } from "./actions";
import type { App } from "./app";
import type { Chrome } from "./chrome";
import { menuLine, openMenu } from "./overlay-ui";
import { button, byId, element } from "./dom";
import type { Plan } from "./drag-parts";
import { newPart } from "./drag-parts";
import type { Gesture, GestureRunner, Pointer } from "./gesture";
import { capturePointer } from "./gesture";
import { findTypes, frameOf, viewBox } from "./library";
import { svg, symbol } from "./symbol";

const DRAG_START = 4;
const LIBRARY_KEY = "fluiddraw-library";

const rawOf = (e: MouseEvent): { client: Vec; alt: boolean; shift: boolean } =>
  ({ client: [e.clientX, e.clientY], alt: e.altKey, shift: e.shiftKey });

/** True if a bar, a panel or a menu covers the drawing at this place of the window. */
function covered(client: Vec): boolean {
  const top = document.elementFromPoint(client[0], client[1]);
  return top !== null && top.closest("#stage") === null;
}

export interface LibraryUi {
  /** Hide the library, or show it again: the P key. */
  toggle(): void;
}

export function installLibrary(app: App, runner: GestureRunner, notice: Chrome["notice"]): LibraryUi {
  const panel = byId("library"), container = byId("tiles");
  const search = byId<HTMLInputElement>("library-search");
  const showButton = byId<HTMLButtonElement>("library-show");

  // The part under the pointer while it is not over the drawing.
  const ghost = svg("svg", { class: "ghost", "aria-hidden": "true" });
  ghost.style.display = "none";
  document.body.append(ghost);

  function showGhost(type: PartType, at: Vec): void {
    const frame = frameOf(type), scale = app.view.scale;
    ghost.setAttribute("viewBox", viewBox(frame));
    ghost.replaceChildren(symbol(type, app.style));
    ghost.style.display = "block";
    ghost.style.width = `${frame.w * scale}px`;
    ghost.style.height = `${frame.h * scale}px`;
    ghost.style.left = `${at[0] + frame.x * scale}px`;
    ghost.style.top = `${at[1] + frame.y * scale}px`;
  }
  const hideGhost = (): void => { ghost.style.display = "none"; };

  function dragGesture(type: PartType, done: () => void, doc: Document): Gesture {
    const part = newPart(app,type.type,doc);
    let plan: Plan | null = null;
    return {
      cursor: "grabbing",
      update(p: Pointer) {
        // Over a bar or a panel, the part is not on the drawing: it follows the pointer as a faint symbol.
        if (!p.inside || covered(p.client)) {
          plan = null;
          app.show(null);
          showGhost(type, p.client);
          return;
        }
        hideGhost();
        plan = part.plan(p.page, p.alt);
        app.show(plan.preview, { ...plan.overlay, ghosts: [part.id] });
      },
      // Released on a bar or a panel, or outside the window: nothing happens.
      finish() { hideGhost(); if (plan) app.commitDrop(plan.commit(), [part.id], [part.id]); },
      cancel() { hideGhost(); done(); },
    };
  }

  interface Tile { readonly type: PartType; readonly node: HTMLButtonElement; readonly picture: SVGSVGElement }

  const makeTile = (type: PartType, prepare?: () => { type: PartType; doc: Document }): Tile => {
    const own = !!prepare || app.doc.library?.types.some(t => t.id === type.type);
    const name = own && partTypes.some(t => t.name.toLowerCase() === type.name.toLowerCase()) ? type.name + " (own)" : type.name;
    const node = button("tile", "", `${name}. Drag it onto the drawing. Or click it, then click the drawing.`);
    if (!own && type.type === "pressure-transducer") node.title += " It measures gauge pressure relative to the surrounding air.";
    node.setAttribute("aria-label", `Add ${/^[aeiou]/i.test(name) ? "an" : "a"} ${name.toLowerCase()}`);
    node.setAttribute("aria-pressed", "false");
    const picture = svg("svg", { viewBox: viewBox(frameOf(type)), "aria-hidden": "true" });
    node.append(picture, element("span", "", name));

    let down: { id: number; client: Vec } | null = null;
    let dragged = false;
    node.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || runner.running) return;
      app.copy = null;
      app.invalidate();
      down = { id: e.pointerId, client: [e.clientX, e.clientY] };
      dragged = false;
      capturePointer(node, e.pointerId);
    });
    node.addEventListener("pointermove", (e) => {
      if (!down || e.pointerId !== down.id) return;
      if (runner.running) { runner.move(rawOf(e)); return; }
      if (dragged || Math.hypot(e.clientX - down.client[0], e.clientY - down.client[1]) < DRAG_START) return;
      dragged = true;
      node.blur();
      app.cancelPending();
      disarm(app);
      try {
        const placement = prepare?.() ?? { type, doc: app.doc };
        runner.begin(dragGesture(placement.type, () => { down = null; }, placement.doc), rawOf(e));
      } catch (error) { down = null; app.message((error as Error).message); }
    });
    node.addEventListener("pointerup", (e) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      if (runner.running) runner.end(rawOf(e));
    });
    node.addEventListener("pointercancel", () => { down = null; runner.cancel(); });
    // A click with no drag arms the symbol. A second click disarms it. The keyboard gets here too.
    node.addEventListener("click", () => {
      if (dragged) { dragged = false; return; }
      app.copy = null;
      app.cancelPending();
      try {
        const placement = prepare?.() ?? { type, doc: app.doc };
        const active = prepare ? app.armed && typeof app.armed !== "string" && "saved" in app.armed && app.armed.saved===type.type : app.armed===type.type;
        if (active) disarm(app);
        else {
          app.armed = prepare ? { saved:type.type,type:placement.type.type,doc:placement.doc } : type.type;
          app.invalidate();
        }
        if (prepare && app.armed) app.message(`Click the drawing to place ${placement.type.name}.`);
      } catch (error) { app.message((error as Error).message); }
    });
    return { type, node, picture };
  };

  // The tiles are made one time. A search only chooses which of them the list shows.
  let catalog = allTypes(app.doc);
  const tiles = new Map(catalog.map((type) => [type.type, makeTile(type)]));
  const none = element("p", "note", "No symbol has this name.");
  const mine = element("details","my-symbols"), saved = element("div","tiles");
  mine.hidden = true;
  mine.append(element("summary","","My symbols"),saved);
  let generation = 0;
  const savedTiles = new Map<string,HTMLButtonElement>();
  const savedActive = (id: string) => !!app.armed && typeof app.armed !== "string" && "saved" in app.armed && app.armed.saved===id;
  async function loadSaved() {
    const request = ++generation;
    try {
      const { savedSymbols, mySymbolsStore, copyIntoDrawing, removeSymbol } = await import("./my-symbols-actions");
      const { types, damaged } = await savedSymbols(mySymbolsStore);
      if (request !== generation) return;
      mine.hidden = !types.length && !damaged;
      if (!mine.open) return;
      savedTiles.clear();
      saved.replaceChildren();
      for (const own of types.filter(t => t.name.toLowerCase().includes(search.value.trim().toLowerCase()))) {
        const type = partType(own.id,{ library: { types:[own], symbols:[] } });
        const tile = makeTile(type,() => {
          const copy = copyIntoDrawing(app.drawing,own), doc = copy.drawing.doc;
          return { type:partType(copy.type.id,doc), doc };
        });
        tile.picture.replaceChildren(symbol(type,app.style));
        savedTiles.set(own.id,tile.node);
        tile.node.setAttribute("aria-pressed",String(savedActive(own.id)));
        tile.node.setAttribute("aria-haspopup","menu");
        tile.node.title += " Right-click or press Shift+F10 for more options.";
        async function remove() {
          try {
            const undo = await removeSymbol(mySymbolsStore,own);
            if (savedActive(own.id)) disarm(app);
            await loadSaved();
            notice(`Removed "${own.name}" from My symbols.`,{ms:15000,action:{label:"Undo",run:async ()=>{
              try { await undo(); await loadSaved(); savedTiles.get(own.id)?.focus(); }
              catch (error) { app.message((error as Error).message); }
            }}});
          } catch (error) { app.message((error as Error).message); }
        }
        const menu = (at?: Vec) => openMenu({anchor:at ?? tile.node,side:"below",width:220,label:own.name,quiet:!!at,
          fill(node,menu) {
            const item = menuLine("Remove from my symbols",{icon:"trash"});
            item.addEventListener("click",()=>{ menu.close(); void remove(); });
            node.append(item);
          }
        });
        tile.node.addEventListener("contextmenu",e=>{ e.preventDefault(); menu([e.clientX,e.clientY]); });
        tile.node.addEventListener("keydown",e=>{
          if (!keysFor("context",options.get().bindings).includes(chord(e))) return;
          e.preventDefault(); e.stopPropagation(); menu();
        });
        saved.append(tile.node);
      }
      if (!saved.childElementCount && types.length) saved.append(element("p","note","No saved symbol matches."));
      if (damaged) saved.append(element("p","note","A saved symbol could not be read."));
    } catch { if (request === generation) {
      mine.hidden = false;
      saved.replaceChildren(element("p","note","The browser could not read your symbols."));
    } }
  }
  mine.addEventListener("toggle",() => { if (mine.open) void loadSaved(); });
  document.addEventListener("my-symbols-changed",loadSaved);
  void loadSaved();

  function fill(): void {
    const found = findTypes(search.value, app.doc);
    container.replaceChildren(...found.flatMap(({ group, types }) => {
      const list = element("div", "tiles");
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", group.name);
      list.append(...types.map((type) => tiles.get(type.type)!.node));
      return [element("h3", "", group.name), list];
    }));
    const noteTiles = element("div","tiles");
    for (const [kind,name] of Object.entries(noteNames)) {
      if (!(name+" note").toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const tile = button("tile",name,"Click here, then click the drawing to place the note.");
      tile.dataset.note = kind;
      tile.addEventListener("click", () => {
        app.cancelPending();
        app.copy = null;
        app.armed = {note:newNote(kind as NoteKind,[0,0])};
        app.invalidate();
      });
      noteTiles.append(tile);
    }
    if (noteTiles.childElementCount) container.append(element("h3","","Notes"),noteTiles);
    else if (found.length === 0) container.append(none);
    container.append(mine);
    if (mine.open) void loadSaved();
  }
  fill();
  search.addEventListener("input", fill);
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    // Esc clears the search. With an empty search, the keys work on the drawing again.
    if (search.value !== "") { search.value = ""; fill(); } else search.blur();
  });

  // Hide and show. The browser keeps the choice.
  const show = (on: boolean, focus = false): void => {
    document.body.classList.toggle("no-library", !on);
    panel.hidden = !on;
    showButton.hidden = on;
    if (focus) (on ? byId("library-hide") : showButton).focus();
    app.invalidate();
  };
  const keep = (on: boolean, focus = false): void => {
    show(on, focus);
    try { localStorage.setItem(LIBRARY_KEY, on ? "shown" : "hidden"); } catch { /* the choice lasts until a reload */ }
  };
  let hidden = false;
  try { hidden = localStorage.getItem(LIBRARY_KEY) === "hidden"; } catch { /* storage is off: show the library */ }
  show(!hidden);
  byId("library-hide").addEventListener("click", () => keep(false, true));
  showButton.addEventListener("click", () => keep(true, true));
  const newSymbol = byId("new-symbol");
  newSymbol.addEventListener("click",() => void openSymbol(app,undefined,()=>newSymbol.focus()));
  document.addEventListener("symbol-added",e => {
    show(true);
    search.value = "";
    requestAnimationFrame(() => {
      fill();
      tiles.get((e as CustomEvent<string>).detail)?.node.scrollIntoView({ block:"nearest" });
    });
  });

  // The symbols have the style of the drawing.
  let drawn: StyleId | null = null;
  let drawingNumber = app.loads;
  app.draw(() => {
    if (app.loads !== drawingNumber) { drawingNumber = app.loads; mine.open = false; }
    const next = allTypes(app.doc);
    if (catalog !== next) {
      catalog = next;
      tiles.clear();
      for (const type of next) tiles.set(type.type, makeTile(type));
      fill();
      drawn = null;
    }
    if (drawn !== app.style) {
      drawn = app.style;
      for (const { type, picture } of tiles.values()) picture.replaceChildren(symbol(type, app.style));
    }
    for (const { type, node } of tiles.values()) node.setAttribute("aria-pressed", String(app.armed === type.type));
    for (const tile of container.querySelectorAll<HTMLElement>("[data-note]"))
      tile.setAttribute("aria-pressed",String(typeof app.armed === "object" && app.armed && "note" in app.armed && app.armed.note.kind === tile.dataset.note || false));
    for (const [id,node] of savedTiles) node.setAttribute("aria-pressed",String(savedActive(id)));
  });

  return { toggle: () => keep(document.body.classList.contains("no-library")) };
}
