// The parts library: a search field, and the part types in their groups, each
// as a symbol in the style of the drawing with its name. Drag a symbol onto
// the drawing, or click a symbol and then click the drawing. The P key hides
// the library and shows it again.

import type { PartType, StyleId, Vec } from "../core/model";
import { allTypes } from "../core/parts";
import { disarm } from "./actions";
import type { App } from "./app";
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

export function installLibrary(app: App, runner: GestureRunner): LibraryUi {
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

  function dragGesture(type: PartType, done: () => void): Gesture {
    const part = newPart(app, type.type);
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
      finish() { hideGhost(); if (plan) app.commit(plan.commit(), [part.id]); },
      cancel() { hideGhost(); done(); },
    };
  }

  interface Tile { readonly type: PartType; readonly node: HTMLButtonElement; readonly picture: SVGSVGElement }

  const makeTile = (type: PartType): Tile => {
    const node = button("tile", "", `${type.name}. Drag it onto the drawing. Or click it, then click the drawing.`);
    node.setAttribute("aria-label", `Add a ${type.name.toLowerCase()}`);
    node.setAttribute("aria-pressed", "false");
    const picture = svg("svg", { viewBox: viewBox(frameOf(type)), "aria-hidden": "true" });
    node.append(picture, element("span", "", type.name));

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
      runner.begin(dragGesture(type, () => { down = null; }), rawOf(e));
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
      if (app.armed === type.type) disarm(app);
      else { app.armed = type.type; app.invalidate(); }
    });
    return { type, node, picture };
  };

  // The tiles are made one time. A search only chooses which of them the list shows.
  let catalog = allTypes(app.doc);
  const tiles = new Map(catalog.map((type) => [type.type, makeTile(type)]));
  const none = element("p", "note", "No symbol has this name.");

  function fill(): void {
    const found = findTypes(search.value, app.doc);
    container.replaceChildren(...found.flatMap(({ group, types }) => {
      const list = element("div", "tiles");
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", group.name);
      list.append(...types.map((type) => tiles.get(type.type)!.node));
      return [element("h3", "", group.name), list];
    }));
    if (found.length === 0) container.append(none);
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

  // The symbols have the style of the drawing.
  let drawn: StyleId | null = null;
  app.draw(() => {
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
  });

  return { toggle: () => keep(document.body.classList.contains("no-library")) };
}
