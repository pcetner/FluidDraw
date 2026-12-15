import type { PartType, PartSymbol, Shape } from "../model";
import { box, line } from "../shapes";

/** A small tank with rounded ends. Its center line is at x. */
const tank = (x: number): Shape => ({ kind: "path", start: [x - 12, 25], closed: true, fill: "panel",
  steps: [{ to: [x + 12, 25], radius: 14, clockwise: true }, [x + 12, 82], { to: [x - 12, 82], radius: 14, clockwise: true }] });

// One head joins the two tanks, because the softener is one unit.
const symbol: PartSymbol = {
  status: "own design", sources: [],
  shapes: [line([-30, 0], [-27, 0]), line([27, 0], [30, 0]),
    line([-15, 8], [-15, 18]), line([15, 8], [15, 18]), tank(-15), tank(15), box(-27, -8, 27, 8, "panel")],
};
const standard: PartSymbol = { ...symbol, uses: "custom", status: "not checked against the standard",
  note: "FluidDraw uses its own design for this symbol." };

export const waterSoftener: PartType = {
  type: "water-softener", name: "Water softener", letters: "SF", group: "treatment",
  bounds: { x0: -30, y0: -10, x1: 30, y1: 90 },
  ports: [
    { name: "in", at: [-30, 0], direction: [-1, 0] },
    { name: "out", at: [30, 0], direction: [1, 0] },
  ],
  symbols: { custom: symbol, isa: standard, iso1219: standard },
};
