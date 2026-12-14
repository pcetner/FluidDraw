// The parts panel. Drag a card onto the page, or click a card and then click the page.

import type { PartType, Vec } from "../core/model";
import { partTypes } from "../core/parts";
import { disarm } from "./actions";
import type { App } from "./app";
import type { Plan } from "./drag-parts";
import { newPart } from "./drag-parts";
import type { Gesture, GestureRunner, Pointer } from "./gesture";
import { capturePointer } from "./gesture";
import { svg, symbol } from "./symbol";

const DRAG_START = 4;
/** One frame for every card and for the ghost, so the symbols keep their relative sizes. */
const FRAME = { x: -30, y: -24, w: 60, h: 52 };
const viewBox = `${FRAME.x} ${FRAME.y} ${FRAME.w} ${FRAME.h}`;

const rawOf = (e: MouseEvent): { client: Vec; alt: boolean; shift: boolean } =>
  ({ client: [e.clientX, e.clientY], alt: e.altKey, shift: e.shiftKey });

export function installPalette(app: App, runner: GestureRunner, container: HTMLElement): void {
  // The part under the pointer while it is outside the drawing area.
  const ghost = svg("svg", { class: "ghost", viewBox, "aria-hidden": "true" });
  ghost.style.display = "none";
  document.body.append(ghost);

  function showGhost(type: PartType, at: Vec): void {
    const w = FRAME.w * app.view.scale, h = FRAME.h * app.view.scale;
    ghost.replaceChildren(symbol(type));
    ghost.style.display = "block";
    ghost.style.width = `${w}px`;
    ghost.style.height = `${h}px`;
    ghost.style.left = `${at[0] + FRAME.x * app.view.scale}px`;
    ghost.style.top = `${at[1] + FRAME.y * app.view.scale}px`;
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

  const cards = partTypes.map((type) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.title = `${type.name}. Drag it onto the page. Or click it, then click the page.`;
    card.setAttribute("aria-label", `Add a ${type.name.toLowerCase()}`);
    card.setAttribute("aria-pressed", "false");
    const name = document.createElement("span");
    name.textContent = type.name;
    card.append(svg("svg", { viewBox, "aria-hidden": "true" }, [symbol(type)]), name);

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
    container.append(card);
    return { type: type.type, card };
  });

  app.draw(() => {
    for (const { type, card } of cards) card.setAttribute("aria-pressed", String(app.armed === type));
  });
}
