import type { PartType } from "../model";
import { circle, line, only, polygon, turnArrow } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, tubesInternational } from "./sources";

const H = Math.sqrt(3) * 10; // half the base of the triangle

export const isLiquidPump = (type: string | undefined) => type === "pump" || type === "aodd-pump";

export const pump: PartType = {
  type: "pump",
  name: "Pump",
  group: "pumps-tanks",
  bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  positions: [
    { id: "running", name: "Running", role: "go" },
    { id: "stopped", name: "Stopped", role: "stop" },
  ],
  symbols: {
    // Running: a filled triangle. Stopped: a hollow triangle.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        circle([0, 0], 20, "body"),
        { kind: "polygon", points: [[-10, -H], [20, 0], [-10, H]], fill: "none", fillIn: { running: "ink" } },
      ],
    },
    // The small solid triangle points out of the circle at the outlet. Running: an arrow that turns.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.pump],
      note: "The sources agree on the circle and the solid triangle. Some add a shaft or a case drain, which FluidDraw leaves out. "
        + "The arrow that shows a running pump is from FluidDraw.",
      shapes: [
        circle([0, 0], 20, "body"),
        polygon("ink", [20, 0], [9, -6.5], [9, 6.5]),
        ...only(["running"], ...turnArrow([-6, 0], 7, 150, 390)),
      ],
    },
    // Two lines from the top and the bottom of the circle to the outlet. Running: an arrow that turns.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.pump, process.pumpOld],
      note: "The symbol tables of ISA-5.1 have no symbol for a pump, because ISA-5.1 covers instruments and control valves. This is the general pump of the ISO 10628-2 drawings on Wikimedia Commons. Pump lists in the ISA style often show a "
        + "circle with a discharge nozzle on top, which no opened source confirmed. The arrow that shows a running pump is from FluidDraw.",
      shapes: [
        circle([0, 0], 20, "body"),
        line([0, -20], [20, 0], [0, 20]),
        ...only(["running"], ...turnArrow([-7, 0], 7, 150, 390)),
      ],
    },
  },
};
