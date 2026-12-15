// The layout of the page as numbers: the room that Fit leaves for the bars
// and panels, the zoom steps, where a menu goes, and what Esc closes first.

import { describe, expect, it } from "vitest";
import type { EscStep } from "../src/editor/layout";
import {
  EDGE, ESC_ORDER, SIDE_WIDTH, TOP_BAR, ZOOM_STEP, centreView, clearOf, escStep, fitRoom, fitView, freeCentre, libraryWidth, placeMenu,
  zoomStep, zoomText,
} from "../src/editor/layout";
import { toScreen } from "../src/editor/view";

const wide = { width: 1440, hidden: false, library: true };

describe("the room that Fit leaves", () => {
  it("keeps the drawing clear of the top bar, the library, the properties panel and the states bar", () => {
    const room = fitRoom(wide);
    expect(room.top).toBeGreaterThan(TOP_BAR);
    expect(room.left).toBeGreaterThan(EDGE + libraryWidth(wide.width));
    expect(room.right).toBeGreaterThan(EDGE + SIDE_WIDTH);
    expect(room.bottom).toBeGreaterThanOrEqual(10 + 42 + 10);
  });

  it("gives the room of the library back when the library is hidden", () => {
    expect(fitRoom({ ...wide, library: false }).left).toBeLessThan(40);
    expect(fitRoom({ ...wide, library: false }).right).toBe(fitRoom(wide).right);
  });

  it("leaves no room for the properties panel in a narrow window, where the panel covers the drawing", () => {
    expect(fitRoom({ ...wide, width: 800 }).right).toBe(20);
    expect(fitRoom({ ...wide, width: 1024 }).right).toBe(fitRoom(wide).right);
  });

  it("has a narrow library and a higher states bar in a small window", () => {
    const small = fitRoom({ ...wide, width: 700 });
    expect(small.left).toBeLessThan(fitRoom(wide).left);
    expect(small.bottom).toBeGreaterThan(fitRoom(wide).bottom);
  });

  it("is the same on every side after Ctrl+\\ hid the bars", () => {
    expect(fitRoom({ ...wide, hidden: true })).toEqual({ left: 40, top: 40, right: 40, bottom: 40 });
  });

  it("fits a drawing into the free part of the window", () => {
    const size = { w: 1440, h: 900 };
    for (const bars of [wide, { ...wide, library: false }, { ...wide, hidden: true }, { ...wide, width: 1024 }]) {
      const room = fitRoom(bars);
      for (const bounds of [{ x0: -400, y0: -100, x1: 900, y1: 300 }, { x0: 0, y0: 0, x1: 40, y1: 900 }, { x0: 0, y0: 0, x1: 20, y1: 20 }]) {
        const view = fitView(bounds, size, room);
        const a = toScreen(view, [bounds.x0, bounds.y0]), b = toScreen(view, [bounds.x1, bounds.y1]);
        expect(a[0]).toBeGreaterThanOrEqual(room.left);
        expect(a[1]).toBeGreaterThanOrEqual(room.top);
        expect(b[0]).toBeLessThanOrEqual(size.w - room.right);
        expect(b[1]).toBeLessThanOrEqual(size.h - room.bottom);
        // The drawing is in the middle of the free part.
        const centre = freeCentre(size, room);
        expect((a[0] + b[0]) / 2).toBeCloseTo(centre[0]);
        expect((a[1] + b[1]) / 2).toBeCloseTo(centre[1]);
        expect(view.scale).toBeLessThanOrEqual(2);
      }
    }
  });

  it("puts the origin of an empty page in the middle of the free part, at scale 1", () => {
    const size = { w: 1440, h: 900 }, room = fitRoom(wide);
    const view = fitView(undefined, size, room);
    expect(view.scale).toBe(1);
    expect(toScreen(view, [0, 0])).toEqual(freeCentre(size, room).map(Math.round));
  });

  it("still gives a view when the window is smaller than the panels", () => {
    const view = fitView({ x0: 0, y0: 0, x1: 500, y1: 500 }, { w: 300, h: 200 }, fitRoom(wide));
    expect(Number.isFinite(view.scale) && view.scale > 0).toBe(true);
  });
});

describe("zoom and centre", () => {
  const size = { w: 1440, h: 900 }, room = fitRoom(wide);

  it("zooms by one step around the middle of the free part", () => {
    const view = { scale: 1, x: 100, y: 50 };
    const centre = freeCentre(size, room);
    const inside = zoomStep(view, 1, size, room);
    expect(inside.scale).toBeCloseTo(ZOOM_STEP);
    // The page point in the middle stays in the middle.
    const before = [(centre[0] - view.x) / view.scale, (centre[1] - view.y) / view.scale] as const;
    expect(toScreen(inside, before)[0]).toBeCloseTo(centre[0]);
    expect(toScreen(inside, before)[1]).toBeCloseTo(centre[1]);
    const back = zoomStep(inside, -1, size, room);
    expect(back.scale).toBeCloseTo(1);
    expect(back.x).toBeCloseTo(view.x);
  });

  it("stops at the largest and the smallest scale", () => {
    let view = { scale: 1, x: 0, y: 0 };
    for (let i = 0; i < 40; i++) view = zoomStep(view, 1, size, room);
    expect(view.scale).toBe(8);
    for (let i = 0; i < 80; i++) view = zoomStep(view, -1, size, room);
    expect(view.scale).toBe(0.2);
  });

  it("writes the zoom as a whole percentage", () => {
    expect(zoomText({ scale: 1.2549, x: 0, y: 0 })).toBe("125%");
    expect(zoomText({ scale: 2, x: 0, y: 0 })).toBe("200%");
  });

  it("puts a page point in the middle of the free part and keeps the zoom", () => {
    const view = centreView({ scale: 1.5, x: 0, y: 0 }, [200, -40], size, room);
    expect(view.scale).toBe(1.5);
    expect(toScreen(view, [200, -40])).toEqual(freeCentre(size, room));
  });
});

describe("a narrow window: the panel covers the selected part", () => {
  const panel = { x: 500, y: 54, w: 278, h: 500 };

  it("moves the drawing sideways until the part is beside the panel", () => {
    const view = { scale: 1, x: 0, y: 0 };
    const next = clearOf(view, { x0: 520, y0: 100, x1: 560, y1: 140 }, panel);
    expect(toScreen(next, [560, 140])[0]).toBe(500 - 16);
    expect(next.y).toBe(0);
    expect(next.scale).toBe(1);
  });

  it("leaves the drawing where it is if the part is clear of the panel", () => {
    const view = { scale: 1, x: 0, y: 0 };
    expect(clearOf(view, { x0: 100, y0: 100, x1: 140, y1: 140 }, panel)).toBe(view);
    // Under the panel in x, but below its lower edge.
    expect(clearOf(view, { x0: 520, y0: 600, x1: 560, y1: 640 }, panel)).toBe(view);
  });

  it("leaves the drawing where it is if the move would push the part off the screen", () => {
    const view = { scale: 1, x: 0, y: 0 };
    expect(clearOf(view, { x0: 20, y0: 100, x1: 700, y1: 140 }, panel)).toBe(view);
  });
});

describe("where a menu opens", () => {
  const win = { w: 1000, h: 700 }, size = { w: 220, h: 160 };

  it("opens under its button, at the left edge of the button", () => {
    expect(placeMenu({ x: 100, y: 8, w: 80, h: 28 }, size, win, "below")).toEqual([100, 40]);
  });

  it("opens under its button with the right edges in line", () => {
    expect(placeMenu({ x: 900, y: 8, w: 60, h: 28 }, size, win, "below-end")).toEqual([740, 40]);
  });

  it("opens above its button", () => {
    expect(placeMenu({ x: 400, y: 650, w: 28, h: 28 }, size, win, "above")).toEqual([400, 486]);
  });

  it("stays inside the window", () => {
    expect(placeMenu({ x: 950, y: 8, w: 40, h: 28 }, size, win, "below")).toEqual([770, 40]);
    expect(placeMenu({ x: -50, y: 8, w: 40, h: 28 }, size, win, "below")).toEqual([10, 40]);
    expect(placeMenu({ x: 400, y: 20, w: 28, h: 28 }, size, win, "above")).toEqual([400, 10]);
  });

  it("opens at the pointer, and upward if there is no room below", () => {
    expect(placeMenu({ x: 300, y: 200, w: 0, h: 0 }, size, win, "at")).toEqual([300, 200]);
    expect(placeMenu({ x: 300, y: 650, w: 0, h: 0 }, size, win, "at")).toEqual([300, 490]);
    expect(placeMenu({ x: 990, y: 200, w: 0, h: 0 }, size, win, "at")).toEqual([770, 200]);
  });

  it("stays at the top edge when the menu is higher than the window", () => {
    expect(placeMenu({ x: 300, y: 100, w: 0, h: 0 }, { w: 220, h: 900 }, win, "at")).toEqual([300, 10]);
  });
});

describe("what Esc closes", () => {
  const nothing: Record<EscStep, boolean> = { drag: false, menu: false, window: false, connection: false, armed: false, compare: false, selection: false };

  it("closes nothing when nothing is open", () => {
    expect(escStep(nothing)).toBeNull();
  });

  it("closes one thing at a time, in the order of the design: a menu, then a window, then what waits for a click, then the selection", () => {
    const open = { ...nothing, menu: true, window: true, connection: true, compare: true, selection: true };
    const closed: EscStep[] = [];
    for (let step = escStep(open); step !== null; step = escStep(open)) { closed.push(step); open[step] = false; }
    expect(closed).toEqual(["menu", "window", "connection", "compare", "selection"]);
  });

  it("stops a drag before everything else", () => {
    expect(escStep({ ...nothing, drag: true, menu: true, selection: true })).toBe("drag");
  });

  it("puts down the part that waits for its place before it ends the comparison", () => {
    expect(escStep({ ...nothing, armed: true, compare: true, selection: true })).toBe("armed");
    expect(escStep({ ...nothing, compare: true, selection: true })).toBe("compare");
  });

  it("has the selection last", () => {
    expect(ESC_ORDER[ESC_ORDER.length - 1]).toBe("selection");
    expect(escStep({ ...nothing, selection: true })).toBe("selection");
  });
});
