// Pointer and wheel input on the drawing area: what a press starts, what a
// click selects, hover marks, pan, zoom and the selection box.

import type { Rect, Vec } from "../core/model";
import { findLine } from "../core/model";
import { resetRoute } from "../core/edit";
import { grow, inRect, partBounds, partPorts, rectOf, rectsOverlap, segmentInRect } from "../core/geometry";
import { lineRoute } from "../core/route";
import type { App } from "./app";
import { noOverlay } from "./app";
import { connectGesture, lineToMove, looseEndGesture, reconnectGesture, segmentGesture } from "./drag-lines";
import type { NewPart, Plan } from "./drag-parts";
import { moveGesture, newPart } from "./drag-parts";
import type { Gesture, GestureRunner, Pointer } from "./gesture";
import { capturePointer } from "./gesture";
import type { Hit } from "./hit";
import { hitTest } from "./hit";
import type { View } from "./view";
import { panBy, zoomAt } from "./view";

/** A press becomes a drag after this many screen pixels. */
const DRAG_START = 4;
const DOUBLE_CLICK_MS = 400;
/** Ports show when the pointer is this many screen pixels from a part. */
const PORT_HINT_REACH = 24;

interface Press {
  readonly pointerId: number;
  readonly button: number;
  readonly client: Vec;
  readonly page: Vec;
  readonly shift: boolean;
  readonly hit: Hit;
}

const rawOf = (e: MouseEvent): { client: Vec; alt: boolean; shift: boolean } =>
  ({ client: [e.clientX, e.clientY], alt: e.altKey, shift: e.shiftKey });

export function installCanvas(app: App, runner: GestureRunner, stage: HTMLElement, canvas: SVGSVGElement): void {
  let press: Press | null = null;
  let lastClick: { line: string; time: number; client: Vec } | null = null;
  let armed: { part: NewPart; plan: Plan | null } | null = null;
  let hoverKey = "";

  // ------------------------------------------------------------ gestures

  function panGesture(from: Vec): Gesture {
    const start: View = app.view;
    return {
      cursor: "grabbing",
      update(p: Pointer) { app.view = panBy(start, p.client[0] - from[0], p.client[1] - from[1]); app.invalidate(); },
      finish() {},
      cancel() { app.view = start; },
    };
  }

  function idsIn(rect: Rect): string[] {
    const doc = app.doc;
    return [
      ...doc.parts.filter((part) => rectsOverlap(partBounds(part), rect)).map((part) => part.id),
      ...doc.junctions.filter((junction) => inRect(junction.at, rect)).map((junction) => junction.id),
      ...doc.lines.filter((line) => {
        const route = lineRoute(doc, line);
        return route.some((p, i) => i + 1 < route.length && segmentInRect(p, route[i + 1]!, rect));
      }).map((line) => line.id),
    ];
  }

  /** Shift-drag on the empty page: a box that adds what it touches to the selection. */
  function marqueeGesture(from: Vec): Gesture {
    const before = app.selection;
    return {
      cursor: "crosshair",
      update(p: Pointer) {
        const rect = rectOf([from, p.page]);
        app.selection = new Set([...before, ...idsIn(rect)]);
        app.show(null, { ...noOverlay, marquee: rect });
      },
      finish() {},
      cancel() { app.selection = before; },
    };
  }

  function dragSelection(p: Press, id: string, anchor: { kind: "part" | "junction"; id: string } | null): Gesture {
    if (!app.selection.has(id)) app.select(p.shift ? [...app.selection, id] : [id]);
    return moveGesture(app, p.page, app.selected(), anchor);
  }

  function startGesture(p: Press): Gesture {
    const hit = p.hit;
    if (p.button === 1) return panGesture(p.client);
    switch (hit.kind) {
      case "loose": return looseEndGesture(app, hit.line, hit.which);
      case "port": {
        // A one-port part keeps one line: a drag from its port moves that line.
        const own = { part: hit.part, port: hit.port };
        const move = lineToMove(app.doc, own);
        if (move) return reconnectGesture(app, move.line, move.which, hit.at);
        return connectGesture(app, own, hit.at);
      }
      case "junction": return dragSelection(p, hit.id, { kind: "junction", id: hit.id });
      case "part": return dragSelection(p, hit.id, { kind: "part", id: hit.id });
      case "line":
        // A line that is one of several selected items moves with them. Else its segment moves.
        if (app.selection.has(hit.id) && app.selection.size > 1) return dragSelection(p, hit.id, null);
        app.select(p.shift ? [...app.selection, hit.id] : [hit.id]);
        return segmentGesture(app, hit, p.page);
      case "empty": return p.shift ? marqueeGesture(p.page) : panGesture(p.client);
    }
  }

  // --------------------------------------------------------------- clicks

  function click(p: Press): void {
    const hit = p.hit;
    if (p.button !== 0) return;
    const id = hit.kind === "part" || hit.kind === "junction" || hit.kind === "line" ? hit.id
      : hit.kind === "port" ? hit.part
      : hit.kind === "loose" ? hit.line
      : null;
    if (id === null) {
      if (!p.shift) app.select([]);
      lastClick = null;
      return;
    }
    if (!p.shift) app.select([id]);
    else app.select(app.selection.has(id) ? [...app.selection].filter((s) => s !== id) : [...app.selection, id]);

    const now = performance.now();
    const again = lastClick && hit.kind === "line" && lastClick.line === id && now - lastClick.time < DOUBLE_CLICK_MS
      && Math.hypot(p.client[0] - lastClick.client[0], p.client[1] - lastClick.client[1]) < 6;
    lastClick = hit.kind === "line" && !again ? { line: id, time: now, client: p.client } : null;
    if (again) {
      const line = findLine(app.doc, id);
      if (line && line.bends.length > 0) app.commit(resetRoute(app.doc, id));
      else app.message("This line already has the automatic route.");
    }
  }

  // ----------------------------------------------------------- armed part

  /** Show the armed part under the pointer. */
  function showArmed(p: Pointer): void {
    if (!app.armed) return;
    if (!armed || armed.part.doc !== app.doc || armed.part.type !== app.armed) armed = { part: newPart(app, app.armed), plan: null };
    armed.plan = armed.part.plan(p.page, p.alt);
    app.show(armed.plan.preview, { ...armed.plan.overlay, ghosts: [armed.part.id] });
  }

  function placeArmed(p: Pointer): void {
    showArmed(p);
    const placed = armed;
    armed = null;
    app.armed = null;
    app.show(null);
    if (placed?.plan) app.commit(placed.plan.commit(), [placed.part.id]);
  }

  // ---------------------------------------------------------------- hover

  function hover(p: Pointer): void {
    const doc = app.doc;
    const hit = hitTest(doc, p.page, app.view.scale);
    const reach = PORT_HINT_REACH / app.view.scale;
    const dots = doc.parts
      .filter((part) => inRect(p.page, grow(partBounds(part), reach)))
      .flatMap((part) => partPorts(part).map((port) => ({
        at: port.at,
        hot: hit.kind === "port" && hit.part === part.id && hit.port === port.name,
      })));
    const several = app.selection.size > 1;
    const cursor = hit.kind === "loose" || hit.kind === "port" ? "crosshair"
      : hit.kind === "part" || hit.kind === "junction" ? "move"
      : hit.kind === "line" ? (several && app.selection.has(hit.id) ? "move" : hit.horizontal ? "ns-resize" : "ew-resize")
      : "default";
    const key = cursor + JSON.stringify(dots);
    if (key === hoverKey) return;
    hoverKey = key;
    canvas.style.cursor = cursor;
    app.show(null, dots.length ? { ...noOverlay, portDots: dots } : noOverlay);
  }

  function clearHover(): void {
    hoverKey = "";
    if (!runner.running) app.show(null);
  }

  // --------------------------------------------------------------- events

  canvas.addEventListener("pointerdown", (e) => {
    // A new press replaces a press that never got its release, for example after the window lost focus.
    if (runner.running || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault();
    // The shortcuts now apply to the page, so a button must not keep the focus.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const p = runner.pointer(rawOf(e));
    capturePointer(canvas, e.pointerId);
    press = {
      pointerId: e.pointerId, button: e.button, client: p.client, page: p.page, shift: e.shiftKey,
      hit: e.button === 0 && !app.armed ? hitTest(app.doc, p.page, app.view.scale) : { kind: "empty" },
    };
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = runner.pointer(rawOf(e));
    if (app.armed && !runner.running) { canvas.style.cursor = "crosshair"; hoverKey = ""; showArmed(p); return; }
    if (press && e.pointerId === press.pointerId) {
      if (runner.running) { runner.move(rawOf(e)); return; }
      if (Math.hypot(p.client[0] - press.client[0], p.client[1] - press.client[1]) < DRAG_START) return;
      hoverKey = "";
      const gesture = startGesture(press);
      // After Escape the button is still down. The rest of that press does nothing.
      runner.begin({ ...gesture, cancel() { gesture.cancel?.(); press = null; } }, rawOf(e));
      return;
    }
    if (!press && !runner.running) hover(p);
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!press || e.pointerId !== press.pointerId) return;
    const p = press;
    press = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (runner.running) runner.end(rawOf(e));
    else if (app.armed && p.button === 0) placeArmed(runner.pointer(rawOf(e)));
    else click(p);
  });

  const abandon = (e: PointerEvent): void => {
    if (!press || e.pointerId !== press.pointerId) return;
    press = null;
    runner.cancel();
  };
  canvas.addEventListener("pointercancel", abandon);
  canvas.addEventListener("lostpointercapture", abandon);
  canvas.addEventListener("pointerleave", () => { if (!press) clearHover(); });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    if (e.shiftKey && !e.ctrlKey) {
      app.view = panBy(app.view, -(e.deltaY || e.deltaX) * unit, 0);
    } else {
      const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
      app.view = zoomAt(app.view, [e.clientX - r.left, e.clientY - r.top], factor);
    }
    hoverKey = "";
    app.invalidate();
    runner.refresh();
  }, { passive: false });
}
