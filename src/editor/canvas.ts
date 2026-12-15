import { dragPoint } from "./snap";
// Pointer and wheel input on the drawing area: what a press starts, what a
// click selects or connects, hover marks, pan, zoom and the selection box.

import { sectionLayout, visibleFootprint } from "../core/section";
import { exitAtPoint } from "../core/section-focus";
import { collapseSections, updateSection } from "./section-actions";
import { legacyTank, nearestTankPort } from "../core/part-geometry";
import { configurePart, stretchHose } from "../core/part-settings";
import { noteBounds, replaceNote, resizeNote } from "../core/notes";
import { rotate, sub, turn } from "../core/geometry";
import type { Rect, Vec } from "../core/model";
import { builtInType, findLine } from "../core/model";
import { resetRoute } from "../core/edit";
import { grow, inRect, partBounds, partPorts, rectOf } from "../core/geometry";
import { lineRoute } from "../core/route";
import { partType } from "../core/parts";
import type { App, Overlay } from "./app";
import { noOverlay } from "./app";
import { connectGesture, lineToMove, looseEndGesture, reconnectGesture, refusals, segmentGesture } from "./drag-lines";
import type { NewPart, Plan } from "./drag-parts";
import { between, withJunctions } from "../core/group-drag";
import { moveGesture, nameGesture, newPart } from "./drag-parts";
import type { Gesture, GestureRunner, Pointer } from "./gesture";
import { capturePointer } from "./gesture";
import { insidePart, isUse } from "../core/child-geometry";
import type { Hit } from "./hit";
import { hitTest } from "./hit";
import type { Dot, Pending } from "./pending";
import { dotOf, lookAt, secondClick, startPending } from "./pending";
import type { View } from "./view";
import { panBy, zoomAt } from "./view";
import { copyTo } from "./value-actions";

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
  /** The connection that was pending at the press. */
  readonly pending: Pending | null;
  readonly copy: App["copy"];
  readonly resize?: string;
  /** The port at the end of the selected hose whose handle is under the pointer. */
  readonly hose?: string;
}

interface Raw { readonly client: Vec; readonly alt: boolean; readonly shift: boolean }

const rawOf = (e: MouseEvent): Raw => ({ client: [e.clientX, e.clientY], alt: e.altKey, shift: e.shiftKey });

export interface CanvasOptions {
  /** A double-click on a part. */
  readonly partDoubleClick?: (id: string) => void;
  /** A right-click on the drawing: what is under the pointer, and where. */
  readonly contextMenu?: (hit: Hit, pointer: Pointer) => void;
}

export function installCanvas(app: App, runner: GestureRunner, stage: HTMLElement, canvas: SVGSVGElement, options: CanvasOptions = {}): void {
  let press: Press | null = null;
  let lastClick: { id: string; time: number; client: Vec } | null = null;
  let armed: { part: NewPart; plan: Plan | null } | null = null;
  let hoverKey = "";
  let hoverDoc = app.canvasDoc;
  /** The last pointer position on the drawing area. A pending connection is drawn to it. */
  let pointer: Raw | null = null;
  /** True while a pointer with no button down is over the drawing area. */
  let hovering = false;
  let wasPending = false;
  /** What the last drawing of the pending connection used. */
  let drawn: { pointer: Raw; view: View; overlay: Overlay } | null = null;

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
    const doc = app.canvasDoc;
    return [
      ...(doc.notes ?? []).filter(n => {
        const b = noteBounds(n);
        return inRect([b.x0,b.y0],rect) && inRect([b.x1,b.y1],rect);
      }).map(n => n.id),
      ...doc.parts.filter((part) => {
        const b = partBounds(part, doc);
        return inRect([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], rect);
      }).map((part) => part.id),
      ...doc.junctions.filter((junction) => inRect(junction.at, rect)).map((junction) => junction.id),
      ...doc.lines.filter((line) => {
        const route = lineRoute(doc, line);
        return route.length > 0 && route.every((p) => inRect(p, rect));
      }).map((line) => line.id),
    ];
  }

  /** Shift-drag on the empty page: a box that adds to the selection each part whose middle is in it, and each pipe that is all in it. */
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
    if (!app.selection.has(id)) app.select([id]);
    return moveGesture(app, p.page, app.selected(app.selection,app.canvasDoc), anchor);
  }

  /** True if a press is on the selected group: a part, a port, or a pipe or junction between its parts. */
  function onGroup(hit: Hit): boolean {
    const doc = app.canvasDoc, sel = app.selected(app.selection, doc);
    if (sel.parts.length + sel.junctions.length + (sel.notes?.length ?? 0) < 2) return false;
    const group = withJunctions(doc, sel);
    switch (hit.kind) {
      case "port": return group.parts.includes(hit.part);
      case "junction": return group.junctions.includes(hit.id);
      case "line": return app.selection.has(hit.id) || between(doc, group, hit.id);
      case "loose": return app.selection.has(hit.line);
      default: return false;
    }
  }

  function startGesture(p: Press): Gesture {
    const hit = p.hit;
    if (p.button === 1 || app.childPath.length) return panGesture(p.client);
    if (p.resize) {
      const id = p.resize, base = app.doc, {box} = sectionLayout(base).sections.get(id)!;
      const center = app.canvasDoc.parts.find(part => part.id === id)!.at;
      let next = base;
      return {cursor:"nwse-resize",update(pointer) {
        const [x,y] = dragPoint(sub(pointer.page,center),pointer.alt);
        next = updateSection(base,id,{box:{at:box.at,width:Math.max(20,2*Math.abs(x)),height:Math.max(20,2*Math.abs(y))}});
        app.show(next);
      },finish() {app.commit(next,[id]);}};
    }
    if (p.hose) {
      const base = app.canvasDoc, part = base.parts.find(part => app.selection.has(part.id))!, port = p.hose;
      let next = base;
      return {cursor:part.angle % 180 ? "ns-resize" : "ew-resize",update(pointer) {
        next = stretchHose(base,part,port,pointer.page);
        app.show(next);
      },finish() {app.commit(next);}};
    }
    // Shift+drag always draws a box, also when it starts on a part or a pipe. Shift+click changes the selection.
    if (p.shift && p.button === 0 && !p.resize && !p.hose) return marqueeGesture(p.page);
    if (!p.resize && onGroup(hit)) {
      const anchor = hit.kind === "port" ? { kind: "part", id: hit.part } as const : hit.kind === "junction" ? { kind: "junction", id: hit.id } as const : null;
      return moveGesture(app, p.page, app.selected(app.selection, app.canvasDoc), anchor);
    }
    const block=hit.kind==="part" && app.canvasDoc.parts.find(part=>part.id===hit.id);
    if (block && isUse(block) && insidePart(block,p.page)) return panGesture(p.client);
    if (hit.kind === "port" && app.doc.sections?.some(s => s.id === hit.part)) {
      app.message(refusals["section-port"]); return {update(){},finish(){}};
    }
    switch (hit.kind) {
      case "note": {
        const base = app.canvasDoc, note = base.notes!.find(n => n.id === hit.id)!;
        if (hit.handle === undefined) return dragSelection(p,hit.id,null);
        const handle = hit.handle;
        let next = base;
        return {cursor:"crosshair", update(pointer) {
          next = replaceNote(base,resizeNote(note,handle,dragPoint(pointer.page,pointer.alt)));
          app.show(next);
        }, finish() { app.commit(next); }};
      }
      case "loose": return looseEndGesture(app, hit.line, hit.which);
      case "port": {
        // A one-port part keeps one line: a drag from its port moves that line.
        const base = app.canvasDoc, part = base.parts.find(p => p.id === hit.part);
        if (part && builtInType(part.type,base) === "tank" && app.selection.has(part.id)) {
      const tank = part.tank ?? legacyTank;
          let next = base;
          return {cursor:"crosshair", update(pointer) {
            const local = rotate(sub(pointer.page,part.at), turn(0,-part.angle));
            const port = nearestTankPort(tank,hit.port,part.mirrored ? [-local[0],local[1]] : local);
            next = configurePart(base,part,{tank:{...tank,ports:tank.ports.map(p => p.name === hit.port ? port : p)}}).doc;
            app.show(next);
          }, finish() {app.commit(next);}};
        }
        const own = { part: hit.part, port: hit.port };
        const move = lineToMove(app.canvasDoc, own);
        if (move) return reconnectGesture(app, move.line, move.which, hit.at);
        return connectGesture(app, own, hit.at);
      }
      case "junction": return dragSelection(p, hit.id, { kind: "junction", id: hit.id });
      case "part":
        if (hit.name && !(app.selection.size > 1 && app.selection.has(hit.id))) {
          app.select([hit.id]);
          return nameGesture(app,hit.id);
        }
        return dragSelection(p, hit.id, { kind: "part", id: hit.id });
      case "line":
        // A line that is one of several selected items moves with them. Else its segment moves.
        if (app.selection.has(hit.id) && app.selection.size > 1) return dragSelection(p, hit.id, null);
        app.select([hit.id]);
        return segmentGesture(app, hit, p.page);
      case "empty": return panGesture(p.client);
    }
  }

  // --------------------------------------------------------------- clicks

  function doubleClick(p: Press, id: string) {
    const now = performance.now();
    const again = lastClick && lastClick.id === id && now - lastClick.time < DOUBLE_CLICK_MS
      && Math.hypot(p.client[0] - lastClick.client[0], p.client[1] - lastClick.client[1]) < 6;
    lastClick = again ? null : {id,time:now,client:p.client};
    return again;
  }

  function click(p: Press, at: Pointer): void {
    const hit = p.hit;
    if (p.button !== 0) return;
    if (app.childPath.length && hit.kind!=="part") {
      app.select(hit.kind==="line" || hit.kind==="junction" ? [hit.id] : []);
      return;
    }
    if (p.copy) {
      if (app.copy === p.copy && (hit.kind === "line" || hit.kind === "loose")) copyTo(app, hit.kind === "line" ? hit.id : hit.line);
      lastClick = null;
      return;
    }
    // The connection stopped while the button was down, for example with Escape. The click does nothing more.
    if (p.pending !== app.pending) return;
    const pending = livePending();
    if (pending) {
      lastClick = null;
      // Shift+click only changes the selection.
      if (p.shift) app.cancelPending();
      else if (finishConnection(pending, at)) return;
    }
    if (hit.kind === "empty") {
      const exit = !p.shift && exitAtPoint(app.canvasDoc,p.page);
      if (exit) {
        if (doubleClick(p,"exit:"+exit.line.id)) app.goToExit?.(exit.line.id).catch(error => app.message((error as Error).message));
        return;
      }
      if (!p.shift) app.select([]);
      lastClick = null;
      return;
    }
    // A plain click on a dot starts a connection. The click that stopped one does not start the next.
    const dot = p.pending || p.shift ? null : dotOf(hit);
    if (hit.kind === "port" && app.doc.sections?.some(s => s.id === hit.part)) { app.message(refusals["section-port"]); return; }
    if (dot) startConnection(dot);
    // A plain click on a port leaves the selection as it is.
    if (hit.kind === "port" && !p.shift) { lastClick = null; return; }
    const id = hit.kind === "port" ? hit.part : hit.kind === "loose" ? hit.line : hit.id;
    if (!p.shift) app.select([id]);
    else app.select(app.selection.has(id) ? [...app.selection].filter((s) => s !== id) : [...app.selection, id]);

    // A double-click on a line gives it the automatic route. A plain double-click on a part changes its position.
    const twice = hit.kind === "line" || ((hit.kind === "part" || hit.kind === "note") && !p.shift);
    const again = twice && doubleClick(p,id);
    if (!twice) lastClick = null;
    if (again && hit.kind === "note") {
      requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("#note-text")?.focus());
    } else if (again && hit.kind === "part") {
      if (app.doc.sections?.some(s => s.id === id)) collapseSections(app,false,id);
      else options.partDoubleClick?.(id);
    } else if (again) {
      const line = findLine(app.canvasDoc, id);
      if (line && line.bends.length > 0) app.commit(resetRoute(app.canvasDoc, id));
      else app.message("This line already has the automatic route.");
    } else if (hit.kind==="part" && !p.shift) {
      const use=app.canvasDoc.parts.find(part=>part.id===id);
      if (use && isUse(use)) app.childFocus=insidePart(use,p.page);
    }
  }

  // ----------------------------------------------------- click to connect

  /** The pending connection. It stops if the document is no longer the one it started from. */
  function livePending(): Pending | null {
    if (app.pending && app.pending.doc !== app.canvasDoc) app.cancelPending();
    return app.pending;
  }

  /** The first click: the line follows the pointer from this dot until the next click. */
  function startConnection(start: Dot): void {
    app.pending = startPending(app.canvasDoc, start);
    wasPending = true;
    drawn = null;
    app.invalidate();
  }

  /** The second click. Returns true if the click did all that it does. */
  function finishConnection(pending: Pending, at: Pointer): boolean {
    const outcome = secondClick(app, pending, at);
    switch (outcome.kind) {
      case "connect":
        app.cancelPending();
        app.commit(outcome.doc, undefined, outcome.joins);
        return true;
      case "refuse":
        app.message(refusals[outcome.reason]);
        return true;
      case "none":
        return true;
      case "cancel":
        // Away from the start dot, the click goes on to select what is under it.
        app.cancelPending();
        return outcome.onStart;
    }
  }

  // Keep the page in step with the pending connection. This runs before every drawing, so the
  // pointer, the zoom, the Alt key, and anything that cleared the preview all give a new drawing.
  app.before(() => {
    const pending = livePending();
    if (!pending) {
      // A change such as opening a section moves the parts away from the marks of the last hover.
      if (!wasPending && app.overlay.portDots.length && hoverDoc !== app.canvasDoc && !app.preview && hovering && pointer && !press && !runner.running && !app.armed) {
        hoverKey = "";
        hover(runner.pointer(pointer));
      }
      if (!wasPending) return;
      // It ended. The cursor and the hover marks of the committed document come back.
      wasPending = false;
      drawn = null;
      hoverKey = "";
      canvas.style.cursor = "default";
      if (hovering && pointer && !press && !runner.running && !app.armed) hover(runner.pointer(pointer));
      return;
    }
    if (!pointer) return;
    if (drawn && drawn.pointer === pointer && drawn.view === app.view && drawn.overlay === app.overlay) return;
    const look = lookAt(app, pending, runner.pointer(pointer));
    canvas.style.cursor = "crosshair";
    app.show(look.preview, look.overlay);
    drawn = { pointer, view: app.view, overlay: look.overlay };
  });

  /** Remember the pointer. A pending connection is drawn to it on the next frame. */
  function track(raw: Raw): void {
    pointer = raw;
    if (app.pending) app.invalidate();
  }

  // ----------------------------------------------------------- armed part

  /** Show the armed part under the pointer. */
  function showArmed(p: Pointer): void {
    if (!app.armed) return;
    if (typeof app.armed === "object" && "note" in app.armed) {
      const note = {...app.armed.note, at:dragPoint(p.page,p.alt)};
      app.show({...app.canvasDoc,notes:[...app.canvasDoc.notes ?? [],note]});
      return;
    }
    const type = typeof app.armed === "string" ? app.armed : app.armed.type;
    const doc = typeof app.armed === "string" ? app.canvasDoc : app.armed.doc;
    if (!armed || armed.part.doc !== doc || armed.part.type !== type) armed = { part: newPart(app,type,doc), plan: null };
    armed.plan = armed.part.plan(p.page, p.alt);
    app.show(armed.plan.preview, { ...armed.plan.overlay, ghosts: [armed.part.id] });
  }

  function placeArmed(p: Pointer): void {
    showArmed(p);
    if (app.armed && typeof app.armed === "object" && "note" in app.armed) {
      const next = app.shown, id = app.armed.note.id;
      app.armed = null;
      app.show(null);
      app.commit(next,[id]);
      return;
    }
    const placed = armed;
    armed = null;
    app.armed = null;
    app.show(null);
    if (placed?.plan) app.commitDrop(placed.plan.commit(), [placed.part.id], [placed.part.id]);
  }

  // ---------------------------------------------------------------- hover

  function hover(p: Pointer): void {
    if (app.revisionCompare) { canvas.style.cursor = "default"; return; }
    const doc = app.canvasDoc;
    const hit = hitTest(doc, p.page, app.view.scale, app.labels, app.selection);
    const reach = PORT_HINT_REACH / app.view.scale;
    const dots = app.copy ? [] : doc.parts
      .filter((part) => inRect(p.page, grow(partBounds(part, doc), reach)))
      .flatMap((part) => partPorts(part, doc).map((port) => {
        const hot = hit.kind === "port" && hit.part === part.id && hit.port === port.name;
        const label = hot ? partType(part,doc).ports.find(p => p.name === port.name)?.displayName ?? port.name : undefined;
        return {at:port.at, hot, label};
      }));
    const several = app.selection.size > 1;
    const cursor = app.copy ? (hit.kind === "line" || hit.kind === "loose" ? "copy" : "default")
      : hit.kind === "loose" || hit.kind === "port" ? "crosshair"
      : hit.kind === "note" && hit.handle !== undefined ? "crosshair"
      : hit.kind === "note" || hit.kind === "part" || hit.kind === "junction" ? "move"
      : hit.kind === "line" ? (several && app.selection.has(hit.id) ? "move" : hit.horizontal ? "ns-resize" : "ew-resize")
      : exitAtPoint(doc,p.page) ? "pointer" : "default";
    // The item under the pointer has the colour of the selection. A port belongs to its part, and a loose end to its line.
    const under = hit.kind === "port" ? hit.part : hit.kind === "loose" ? hit.line : hit.kind === "empty" ? null : hit.id;
    const section = !app.focus && app.doc.sections?.length ? [...sectionLayout(app.doc).sections.values()].find(info =>
      !info.section.collapsed && !info.section.outline && inRect(p.page,visibleFootprint(doc,info))) : undefined;
    app.hoverSection = section?.section.id ?? null;
    hoverDoc = doc;
    const key = cursor + (under ?? "") + (app.hoverSection ?? "") + JSON.stringify(dots);
    if (key === hoverKey && app.hover === under && app.overlay.portDots.length === dots.length) return;
    hoverKey = key;
    app.hover = under;
    canvas.style.cursor = cursor;
    app.show(null, dots.length ? { ...noOverlay, portDots: dots, portNames: under ?? undefined } : noOverlay);
  }

  function clearHover(): void {
    hoverKey = "";
    app.hover = null; app.hoverSection = null;
    if (!runner.running) app.show(null); else app.invalidate();
  }

  // --------------------------------------------------------------- events

  canvas.addEventListener("keydown",e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const id = e.target instanceof Element && e.target.closest("[data-section-toggle]")?.getAttribute("data-section-toggle");
    const section = id && app.doc.sections?.find(s => s.id === id);
    if (section) { e.preventDefault(); collapseSections(app,!section.collapsed,section.id); }
  });
  canvas.addEventListener("pointerdown", (e) => {
    // A new press replaces a press that never got its release, for example after the window lost focus.
    if (runner.running || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault();
    // The shortcuts now apply to the page, so a button must not keep the focus.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const p = runner.pointer(rawOf(e));
    const target = e.target instanceof Element ? e.target : null;
    const toggle = target?.closest("[data-section-toggle]")?.getAttribute("data-section-toggle");
    const outline = target?.closest("[data-section-outline]")?.getAttribute("data-section-outline");
    if (e.button === 0 && !app.armed && (toggle || outline)) {
      const s = app.doc.sections?.find(s => s.id === (toggle ?? outline));
      if (s && toggle) collapseSections(app,!s.collapsed,s.id);
      else if (s) app.select([s.id]);
      return;
    }
    capturePointer(canvas, e.pointerId);
    press = {
      pointerId: e.pointerId, button: e.button, client: p.client, page: p.page, shift: e.shiftKey,
      hit: e.button === 0 && !app.armed ? hitTest(app.canvasDoc, p.page, app.view.scale, app.labels, app.selection) : { kind: "empty" },
      pending: livePending(), copy: app.copy, resize:target?.getAttribute("data-section-resize") ?? undefined,
      hose:target?.getAttribute("data-hose-end") ?? undefined,
    };
    track(rawOf(e));   // a tap has no hover before it
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = runner.pointer(rawOf(e));
    if (app.armed && !runner.running) { canvas.style.cursor = "crosshair"; hoverKey = ""; app.hover = null; showArmed(p); return; }
    if (!press || e.pointerId === press.pointerId) track(rawOf(e));
    if (press && e.pointerId === press.pointerId) {
      if (runner.running) { runner.move(rawOf(e)); return; }
      if (Math.hypot(p.client[0] - press.client[0], p.client[1] - press.client[1]) < DRAG_START) return;
      hoverKey = "";
      // A pan keeps the pending connection. Every other drag stops it and acts on the committed document.
      const pans = press.button === 1 || (press.hit.kind === "empty" && !press.shift);
      if (!pans) app.cancelPending();
      const gesture = press.copy ? panGesture(press.client) : startGesture(press);
      // After Escape the button is still down. The rest of that press does nothing.
      runner.begin({ ...gesture, cancel() { gesture.cancel?.(); press = null; } }, rawOf(e));
      return;
    }
    if (!press && !runner.running) {
      hovering = true;
      if (!app.pending) hover(p);
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!press || e.pointerId !== press.pointerId) return;
    const p = press;
    press = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (runner.running) runner.end(rawOf(e));
    else if (app.armed && p.button === 0) placeArmed(runner.pointer(rawOf(e)));
    else click(p, runner.pointer(rawOf(e)));
  });

  const abandon = (e: PointerEvent): void => {
    if (!press || e.pointerId !== press.pointerId) return;
    press = null;
    runner.cancel();
  };
  canvas.addEventListener("pointercancel", abandon);
  canvas.addEventListener("lostpointercapture", abandon);
  // A pending connection stays as it was when the pointer leaves.
  canvas.addEventListener("pointerleave", () => { hovering = false; if (!press && !app.pending) clearHover(); });
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    // No menu during a drag or while a part waits for its place.
    if (runner.running || press || app.armed || app.copy) return;
    const p = runner.pointer(rawOf(e));
    const id = e.target instanceof Element && e.target.closest("[data-section-outline],[data-section-toggle]");
    if (id) { options.contextMenu?.({kind:"part",id:id.getAttribute("data-section-outline") ?? id.getAttribute("data-section-toggle")!},p); return; }
    options.contextMenu?.(hitTest(app.canvasDoc, p.page, app.view.scale, app.labels, app.selection), p);
  });

  // Alt switches the snapping of a pending connection off and on with no pointer move.
  const altKey = (e: KeyboardEvent): void => {
    if (e.key !== "Alt" || !app.pending || !pointer || pointer.alt === e.altKey) return;
    track({ ...pointer, alt: e.altKey });
  };
  window.addEventListener("keydown", altKey);
  window.addEventListener("keyup", altKey);

  // The wheel zooms the drawing. Over a bar, a panel or a menu, the wheel scrolls that thing and does
  // not zoom the drawing. With Ctrl it always zooms the drawing, and never the page of the browser.
  window.addEventListener("wheel", (e) => {
    const onDrawing = e.target instanceof Node && stage.contains(e.target);
    if (!onDrawing && !e.ctrlKey) return;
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
