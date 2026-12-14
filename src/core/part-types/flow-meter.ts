import type { PartType, Shape } from "../model";
import { circle, line, text } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, projectMaterialsInstruments, tubesInternational, wikipediaPid } from "./sources";

// The radius of the circle, and where an arc of that radius around (0, -20) or (0, 20) meets the circle.
const R = 16, X = 12.49, Y = 10;
const stubs: readonly Shape[] = [line([-20, 0], [-R, 0]), line([R, 0], [20, 0])];

export const flowMeter: PartType = {
  type: "flow-meter",
  name: "Flow meter",
  group: "instruments",
  bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  symbols: {
    // A circle with a wave.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        ...stubs,
        circle([0, 0], R, "panel"),
        { kind: "path", start: [-10, 0], fill: "none", steps: [{ to: [0, 0], radius: 6, clockwise: true }, { to: [10, 0], radius: 6, clockwise: false }] },
      ],
    },
    // A circle with two arcs that narrow the flow path.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hansaFlex, hydraulicsOnline, tubesInternational, fluidPower.flowMeter],
      note: "The sources agree on the circle and the two arcs. They differ in the place of the ports.",
      shapes: [
        ...stubs,
        circle([0, 0], R, "panel"),
        { kind: "path", start: [-X, -Y], fill: "none", steps: [{ to: [X, -Y], radius: R, clockwise: false }] },
        { kind: "path", start: [-X, Y], fill: "none", steps: [{ to: [X, Y], radius: R, clockwise: true }] },
      ],
    },
    // An instrument circle in the line, with the letters FI: flow, indicator.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, wikipediaPid, projectMaterialsInstruments, process.instrument],
      note: "ISA-5.1 gives the letters F for flow and I for indicate. The sources give the circle and the letters of an instrument. No opened source showed the symbol of a flow meter in a line, "
        + "such as an orifice plate, so FluidDraw puts the instrument circle in the line.",
      shapes: [
        line([-20, 0], [-14, 0]), line([14, 0], [20, 0]),
        circle([0, 0], 14, "panel"),
        text([0, 0], "FI", 12),
      ],
    },
  },
};
