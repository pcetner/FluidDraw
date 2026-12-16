import type { PartType, Shape } from "../model";
import { arrow, bowTie, box, circle, dashed, line, only, spring } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, projectMaterialsCommon, tubesInternational } from "./sources";

// A letter S across the pipe: a hook over the top, through the centre, and a hook under the bottom.
const squiggle: Shape = {
  kind: "path", start: [-4, -8], fill: "none",
  steps: [
    { to: [4, -8], radius: 4, clockwise: true }, { to: [0, 0], radius: 9, clockwise: true },
    { to: [-4, 8], radius: 9, clockwise: false }, { to: [4, 8], radius: 4, clockwise: false },
  ],
};

export const reliefValve: PartType = {
  type: "relief-valve",
  name: "Relief valve",
  group: "valves",
  bounds: { x0: -20, y0: -22, x1: 20, y1: 16 },
  // The two ports are in one line in every style, so a relief valve can go into a straight line.
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  // A relief valve is closed in normal use, so a new valve is closed. It has no normal position to choose.
  positions: [
    { id: "closed", name: "Closed", role: "stop" },
    { id: "open", name: "Open", role: "go" },
  ],
  symbols: {
    // A valve body with a squiggly line across its centre. Closed: a black centre.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        ...bowTie(),
        squiggle,
        ...only(["closed"], circle([0, 0], 3, "ink")),
      ],
    },
    // A box with an arrow, a spring above, and a dashed pilot line from the inlet. Closed: the arrow is beside the ports. Open: the arrow joins them.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.reliefValve],
      note: "Drawn without the arrow that marks an adjustable valve. The arrow of an open valve is from FluidDraw.",
      shapes: [
        line([-20, 0], [-10, 0]), line([10, 0], [20, 0]),
        dashed([-15, 0], [-15, 16], [0, 16], [0, 10]),
        box(-10, -10, 10, 10, "body"),
        spring([0, -10], [0, -22], 4, 5),
        ...only(["closed"], ...arrow([-10, 5], [10, 5])),
        ...only(["open"], ...arrow([-10, 0], [10, 0])),
      ],
    },
    // A valve body with a centre dot and a spring. Closed: a black dot. Open: a hollow dot.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.safetyValve, process.safetyValveAngle, projectMaterialsCommon],
      note: "Most sources draw an angle valve. FluidDraw keeps the ports in one line, so that they match the other styles. The hollow dot of an open valve is from FluidDraw.",
      shapes: [
        spring([0, -4], [0, -22], 4, 5),
        ...bowTie(),
        { kind: "circle", centre: [0, 0], radius: 4, fill: "panel", fillIn: { closed: "ink" } },
      ],
    },
  },
};
