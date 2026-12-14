import { expect, test } from "vitest";
import type { Angle, Document } from "../src/core/model";
import { isOrthogonal, partPorts } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";

// A valve with a line on each side. Both lines have corners that the user fixed.
const doc = (angle: Angle, at: readonly [number, number]): Document => ({
  parts: [{ id: "v", type: "ball-valve", at, angle }],
  junctions: [],
  lines: [
    { id: "l1", from: { point: [-200, 0] }, to: { part: "v", port: "a" }, bends: [[-100, 0], [-100, 100]] },
    { id: "l2", from: { part: "v", port: "b" }, to: { point: [200, 0] }, bends: [[100, 100], [100, 0]] },
  ],
});

for (const angle of [0, 90, 180, 270] as const) {
  for (const at of [[0, 100], [0, 0], [40, -60], [0, 200]] as const) {
    test(`a fixed route leaves the ports outward at angle ${angle}, position ${at}`, () => {
      const d = doc(angle, at);
      const ports = partPorts(d.parts[0]!);
      const check = (route: readonly (readonly number[])[], name: string) => {
        const port = ports.find((p) => p.name === name)!;
        const [p, q] = route as [readonly number[], readonly number[]];
        const along = (q[0]! - p[0]!) * port.direction[0] + (q[1]! - p[1]!) * port.direction[1];
        expect(along).toBeGreaterThan(0);
      };
      const l1 = lineRoute(d, d.lines[0]!), l2 = lineRoute(d, d.lines[1]!);
      expect(isOrthogonal(l1) && isOrthogonal(l2)).toBe(true);
      check([...l1].reverse(), "a");
      check(l2, "b");
    });
  }
}
