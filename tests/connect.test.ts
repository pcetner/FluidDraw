import { describe, expect, it } from "vitest";
import { linesAt, looseEnds, nets, portIsFree, sameEnd } from "../src/core/connect";
import { lineRoute } from "../src/core/geometry";
import { doc, part } from "./helpers";

describe("connectivity", () => {
  // Two lines cross at (0, 0) and are not connected there.
  const crossing = doc({
    parts: [
      part("w", "pump", [-120, 0]), part("e", "ball-valve", [120, 0]),
      part("n", "ball-valve", [0, -120], 90), part("s", "ball-valve", [0, 120], 90),
    ],
    lines: [
      { id: "we", from: { part: "w", port: "out" }, to: { part: "e", port: "a" }, bends: [] },
      { id: "ns", from: { part: "n", port: "b" }, to: { part: "s", port: "a" }, bends: [] },
    ],
  });

  it("does not connect lines that cross", () => {
    // the two routes do cross on the page
    expect(lineRoute(crossing, crossing.lines[0]!)).toEqual([[-100, 0], [100, 0]]);
    expect(lineRoute(crossing, crossing.lines[1]!)).toEqual([[0, -100], [0, 100]]);
    expect(nets(crossing)).toEqual([["e.a", "w.out"], ["n.b", "s.a"]]);
  });

  it("does not connect a free end that lies on a port, a junction or another line", () => {
    const d = doc({
      parts: crossing.parts,
      junctions: [{ id: "j", at: [0, 0] }],
      lines: [
        ...crossing.lines,
        { id: "x", from: { point: [0, 0] }, to: { point: [-100, 0] }, bends: [] },
      ],
    });
    expect(nets(d)).toEqual(nets(crossing));
    expect(linesAt(d, { junction: "j" })).toEqual([]);
    expect(linesAt(d, { part: "w", port: "out" }).map((l) => l.id)).toEqual(["we"]);
    expect(looseEnds(d).map((e) => `${e.line}.${e.which}`)).toEqual(["x.from", "x.to"]);
  });

  it("connects through a junction, and only through line ends that name it", () => {
    const d = doc({
      parts: crossing.parts,
      junctions: [{ id: "j", at: [0, 0] }],
      lines: [
        { id: "a", from: { part: "w", port: "out" }, to: { junction: "j" }, bends: [] },
        { id: "b", from: { junction: "j" }, to: { part: "e", port: "a" }, bends: [] },
        { id: "c", from: { junction: "j" }, to: { part: "s", port: "a" }, bends: [] },
        { id: "ns", from: { part: "n", port: "b" }, to: { part: "s", port: "b" }, bends: [] },
      ],
    });
    expect(nets(d)).toEqual([["e.a", "s.a", "w.out"], ["n.b", "s.b"]]);
    expect(portIsFree(d, "n", "a")).toBe(true);
    expect(portIsFree(d, "n", "b")).toBe(false);
  });

  it("treats two free points as different ends, even at one position", () => {
    expect(sameEnd({ point: [0, 0] }, { point: [0, 0] })).toBe(false);
    expect(sameEnd({ part: "a", port: "in" }, { part: "a", port: "in" })).toBe(true);
    expect(sameEnd({ part: "a", port: "in" }, { part: "a", port: "out" })).toBe(false);
    expect(sameEnd({ junction: "j" }, { junction: "j" })).toBe(true);
  });
});
