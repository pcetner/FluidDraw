// The parts panel: the part types in their groups, each as a card with its
// symbol in the style of the drawing. Drag a card onto the page, or click a
// card and then click the page.

import type { PartType, StyleId, Vec } from "../core/model";
import { groups, typesIn } from "../core/parts";
import { disarm } from "./actions";
import type { App } from "./app";
import type { Plan } from "./drag-parts";
import { newPart } from "./drag-parts";
import type { Gesture, GestureRunner, Pointer } from "./gesture";
import { capturePointer } from "./gesture";
import { svg, symbol } from "./symbol";

const DRAG_START = 4;
/** One frame for the small symbols, so that they keep their relative sizes. A larger symbol has a larger frame. */
const FRAME = { x0: -30, y0: -24, x1: 30, y1: 28 };
const ROOM = 4;

interface Frame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The frame of a card and of the ghost: it holds the body of the type in every style. */
export function frameOf(type: PartType): Frame {
  const b = type.bounds;
  const x0 = Math.min(FRAME.x0, b.x0 - ROOM), y0 = Math.min(FRAME.y0, b.y0 - ROOM);
  const x1 = Math.max(FRAME.x1, b.x1 + ROOM), y1 = Math.max(FRAME.y1, b.y1 + ROOM);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
const viewBox = (frame: Frame): string => `${frame.x} ${frame.y} ${frame.w} ${frame.h}`;

const rawOf = (e: MouseEvent): { client: Vec; alt: boolean; shift: boolean } =>
  ({ client: [e.clientX, e.clientY], alt: e.altKey, shift: e.shiftKey });

export function installPalette(app: App, runner: GestureRunner, container: HTMLElement): void {
  // The part under the pointer while it is outside the drawing area.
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
        if (!p.inside) {
          plan = null;
          app.show(null);
          showGhost(type, p.client);
          return;
        }
        hideGhost();
        plan = part.plan(p.page, p.alt);
        app.show(plan.preview, { ...plan.overlay, ghosts: [part.id] });
      },
      // Released outside the drawing area: nothing happens.
      finish(p: Pointer) { hideGhost(); if (plan && p.inside) app.commit(plan.commit(), [part.id]); },
      cancel() { hideGhost(); done(); },
    };
  }

  const makeCard = (type: PartType, list: HTMLElement): { type: PartType; card: HTMLButtonElement; picture: SVGSVGElement } => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.title = `${type.name}. Drag it onto the page. Or click it, then click the page.`;
    card.setAttribute("aria-label", `Add a ${type.name.toLowerCase()}`);
    card.setAttribute("aria-pressed", "false");
    const name = document.createElement("span");
    name.textContent = type.name;
    const picture = svg("svg", { viewBox: viewBox(frameOf(type)), "aria-hidden": "true" });
    card.append(picture, name);

    let down: { id: number; client: Vec } | null = null;
    let dragged = false;
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || runner.running) return;
      down = { id: e.pointerId, client: [e.clientX, e.clientY] };
      dragged = false;
      capturePointer(card, e.pointerId);
    });
    card.addEventListener("pointermove", (e) => {
      if (!down || e.pointerId !== down.id) return;
      if (runner.running) { runner.move(rawOf(e)); return; }
      if (dragged || Math.hypot(e.clientX - down.client[0], e.clientY - down.client[1]) < DRAG_START) return;
      dragged = true;
      card.blur();
      app.cancelPending();
      disarm(app);
      runner.begin(dragGesture(type, () => { down = null; }), rawOf(e));
    });
    card.addEventListener("pointerup", (e) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      if (runner.running) runner.end(rawOf(e));
    });
    card.addEventListener("pointercancel", () => { down = null; runner.cancel(); });
    // A click with no drag arms the card. A second click disarms it. The keyboard gets here too.
    card.addEventListener("click", () => {
      if (dragged) { dragged = false; return; }
      app.cancelPending();
      if (app.armed === type.type) disarm(app);
      else { app.armed = type.type; app.invalidate(); }
    });
    list.append(card);
    return { type, card, picture };
  };

  // One short list for each group.
  const cards = groups.flatMap((group) => {
    const heading = document.createElement("h3");
    heading.textContent = group.name;
    const list = document.createElement("div");
    list.className = "card-list";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", group.name);
    container.append(heading, list);
    return typesIn(group.id).map((type) => makeCard(type, list));
  });

  // The cards show the symbols in the style of the drawing.
  let drawn: StyleId | null = null;
  app.draw(() => {
    if (drawn !== app.style) {
      drawn = app.style;
      for (const { type, picture } of cards) picture.replaceChildren(symbol(type, app.style));
    }
    for (const { type, card } of cards) card.setAttribute("aria-pressed", String(app.armed === type.type));
  });
}
