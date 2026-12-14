// Step 5: where the name of a part goes on the drawing, and the text of a
// comparison (item 5 of the interface review).

import { describe, expect, it } from "vitest";
import type { Document, End, Line, Rect } from "../src/core/model";
import { partBounds, rectsOverlap } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import type { Label, LabelMemory, Wanted } from "../src/editor/labels";
import { nameAt, placeLabels, sideBox } from "../src/editor/labels";
import { hitTest } from "../src/editor/hit";
import { doc, part } from "./helpers";

const line = (id: string, from: End, to: End): Line => ({ id, from, to, bends: [] });
const want = (d: Document, id: string, kind: Wanted["kind"] = "name", text = "WBV-001"): Wanted =>
  ({ part: d.parts.find((p) => p.id === id)!, kind, text, width: text.length * 7, height: 13 });
const sides = (labels: readonly Label[]): string[] => labels.map((label) => `${label.part} ${label.kind} ${label.side}`);

/** True if a box covers a point of a line of the document. */
function onLine(d: Document, box: Rect): boolean {
  return d.lines.some((l) => {
    const route = lineRoute(d, l);
    return route.slice(1).some((q, i) => {
      const p = route[i]!;
      return rectsOverlap(box, { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) });
    });
  });
}

describe("step 5: the place of a name on the drawing", () => {
  it("is below a part that has nothing below it, in the middle and clear of the body", () => {
    const d = doc({ parts: [part("v", "ball-valve", [100, 100])] });
    const [label] = placeLabels(d, [want(d, "v")]);
    expect(label).toMatchObject({ part: "v", kind: "name", side: "below", text: "WBV-001" });
    const body = partBounds(d.parts[0]!);
    expect(label!.box.y0).toBeGreaterThan(body.y1);
    expect((label!.box.x0 + label!.box.x1) / 2).toBe(100);
  });

  it("goes above when a line leaves the part downwards, and beside a part with lines above and below", () => {
    // A gauge has its port below. A turned valve has its ports above and below.
    const d = doc({
      parts: [part("g", "pressure-gauge", [0, 0]), part("v", "ball-valve", [300, 0], 90)],
      lines: [
        line("l1", { part: "g", port: "process" }, { point: [0, 120] }),
        line("l2", { part: "v", port: "a" }, { point: [300, -120] }),
        line("l3", { part: "v", port: "b" }, { point: [300, 120] }),
      ],
    });
    const labels = placeLabels(d, [want(d, "g"), want(d, "v")]);
    expect(sides(labels)).toEqual(["g name above", "v name right"]);
    for (const label of labels) expect(onLine(d, label.box)).toBe(false);
  });

  it("keeps clear of the body of another part and of another name", () => {
    // A second part is just below the first, so the name of the first cannot be below. The name of the
    // second has a part above it and a part below it: it goes beside its part.
    const d = doc({ parts: [part("a", "ball-valve", [0, 0]), part("b", "pump", [0, 40]), part("c", "ball-valve", [0, 80])] });
    const labels = placeLabels(d, [want(d, "a"), want(d, "b"), want(d, "c")]);
    expect(sides(labels)).toEqual(["a name above", "b name right", "c name below"]);
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) expect(rectsOverlap(a.box, b.box)).toBe(false);
      for (const p of d.parts) if (p.id !== a.part) expect(rectsOverlap(a.box, partBounds(p))).toBe(false);
    }
  });

  it("keeps its side while that side is clear, and goes back below only when below is clear with room", () => {
    const valve = part("v", "ball-valve", [0, 0]);
    const body = partBounds(valve);
    // The name below the valve is from `body.y1 + 4` to `body.y1 + 17`. A line runs through it.
    const lineAt = (y: number): Document => doc({ parts: [valve], lines: [line("l1", { point: [-100, y] }, { point: [100, y] })] });
    const memory: LabelMemory = new Map();
    const side = (d: Document, m?: LabelMemory): string[] => sides(placeLabels(d, [want(d, "v")], m));
    expect(side(lineAt(body.y1 + 10), memory)).toEqual(["v name above"]);
    // The line moves down, just clear of the place below. The name stays above, where it was.
    expect(side(lineAt(body.y1 + 22), memory)).toEqual(["v name above"]);
    // Without a memory, the name is below at once, so the two answers differ only in this narrow band.
    expect(side(lineAt(body.y1 + 22))).toEqual(["v name below"]);
    // The line moves back and forth near the border: the name does not jump.
    for (const y of [20, 23, 19, 24, 18, 22]) expect(side(lineAt(body.y1 + y), memory)).toEqual(["v name above"]);
    // The line is far away: the name goes back below.
    expect(side(lineAt(body.y1 + 40), memory)).toEqual(["v name below"]);
    // The side that it has is not clear any more: it moves.
    const pumpBelow = doc({ parts: [valve, part("p", "pump", [0, 40])] });
    expect(side(pumpBelow, memory)).toEqual(["v name above"]);
    // A part that is gone leaves no memory.
    placeLabels(doc({ parts: [valve] }), [], memory);
    expect(memory.size).toBe(0);
  });

  it("keeps the port of a part free, so a gauge has its name above", () => {
    const d = doc({ parts: [part("g", "pressure-gauge", [0, 0])] });
    expect(sides(placeLabels(d, [want(d, "g")]))).toEqual(["g name above"]);
  });

  it("puts the change of a comparison on a side of the part that has no line, and not on the name", () => {
    // Item 5 of the review: a turned ball valve with a pipe that enters it from above.
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0], 90), part("h", "ball-valve", [300, 0])],
      lines: [
        line("l1", { part: "v", port: "a" }, { point: [0, -150] }),
        line("l2", { part: "h", port: "a" }, { point: [150, 0] }),
        line("l3", { part: "h", port: "b" }, { point: [450, 0] }),
      ],
    });
    const labels = placeLabels(d, [
      want(d, "v"), want(d, "h"), want(d, "v", "change", "Closed to open"), want(d, "h", "change", "Open to closed"),
    ]);
    // The turned valve has its ports above and below, so its name is beside it, and the change on the other side.
    expect(sides(labels)).toEqual(["v name right", "h name below", "v change left", "h change above"]);
    for (const label of labels) expect(onLine(d, label.box)).toBe(false);
    for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1)) expect(rectsOverlap(a.box, b.box)).toBe(false);
  });

  it("takes the side with the least under it when no side is clear", () => {
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0]), part("up", "pump", [0, -40]), part("down", "pump", [0, 40])],
      lines: [line("l1", { part: "v", port: "a" }, { point: [-200, 0] }), line("l2", { part: "v", port: "b" }, { point: [200, 0] })],
    });
    const [label] = placeLabels(d, [want(d, "v")]);
    // A line under the text is less bad than the body of a part.
    expect(["right", "left"]).toContain(label!.side);
  });

  it("gives the box of each side", () => {
    const body = { x0: -20, y0: -10, x1: 20, y1: 10 };
    expect(sideBox(body, "below", 40, 12, 4)).toEqual({ x0: -20, y0: 14, x1: 20, y1: 26 });
    expect(sideBox(body, "above", 40, 12, 4)).toEqual({ x0: -20, y0: -26, x1: 20, y1: -14 });
    expect(sideBox(body, "right", 40, 12, 4)).toEqual({ x0: 24, y0: -6, x1: 64, y1: 6 });
    expect(sideBox(body, "left", 40, 12, 4)).toEqual({ x0: -64, y0: -6, x1: -24, y1: 6 });
  });

  it("selects the part with a click on its name, and a line under the name comes first", () => {
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0])],
      lines: [line("l1", { point: [-100, 30] }, { point: [100, 30] })],
    });
    const labels: Label[] = [{ part: "v", kind: "name", text: "WBV-001", side: "below", box: { x0: -25, y0: 14, x1: 25, y1: 27 } }];
    expect(nameAt(labels, [0, 20], 0)).toBe("v");
    expect(nameAt(labels, [0, 40], 0)).toBeUndefined();
    expect(nameAt([{ ...labels[0]!, kind: "change" }], [0, 20], 0)).toBeUndefined();
    expect(hitTest(d, [0, 16], 1, labels)).toEqual({ kind: "part", id: "v" });
    expect(hitTest(d, [0, 27], 1, labels)).toMatchObject({ kind: "line", id: "l1" });
    expect(hitTest(d, [0, 16], 1)).toEqual({ kind: "empty" });
    // A name of a part that is gone selects nothing.
    expect(hitTest(d, [0, 16], 1, [{ ...labels[0]!, part: "gone" }])).toEqual({ kind: "empty" });
  });
});
