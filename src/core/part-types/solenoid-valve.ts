import type { PartType, Shape } from "../model";
import { arrow, bowTie, box, circle, line, only, spring, text } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, projectMaterialsInstruments, tamesonSolenoid, tamesonValves } from "./sources";

/** A closed flow path in a box of fluid power: a short line from each port that ends at a bar. */
const blocked = (y: number): Shape[] => [
  line([-10, y], [-4.5, y]), line([-4.5, y - 3.5], [-4.5, y + 3.5]),
  line([10, y], [4.5, y]), line([4.5, y - 3.5], [4.5, y + 3.5]),
];
/** An open flow path in a box of fluid power: an arrow from port to port. */
const through = (y: number): Shape[] => arrow([-10, y], [10, y]);

export const solenoidValve: PartType = {
  type: "solenoid-valve",
  name: "Solenoid valve",
  group: "valves",
  // The body is as high as the fluid power symbol, which is the highest of the three.
  bounds: { x0: -20, y0: -38, x1: 20, y1: 18 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  // Most solenoid valves are closed with no power, so a new valve is closed.
  positions: [
    { id: "closed", name: "Closed", role: "stop", normal: "NC" },
    { id: "open", name: "Open", role: "go", normal: "NO" },
  ],
  symbols: {
    // A valve body with a coil on a stem. Closed: a black centre.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        line([0, 0], [0, -14]),
        ...bowTie(),
        box(-8, -28, 8, -14, "panel"),
        line([-8, -14], [8, -28]),
        ...only(["closed"], circle([0, 0], 4, "ink")),
      ],
    },
    // Two boxes, the coil above and the spring below. The box at the ports shows the flow path now.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, tamesonSolenoid, hydraulicsOnline, hansaFlex, fluidPower.valve22],
      note: "A standard drawing shows the valve at rest only, and the box next to the spring is the rest position. FluidDraw puts the "
        + "flow path of the position now in the box at the ports, so the symbol does not show the normal position (NO or NC). "
        + "The sources disagree on the side of the coil and of the spring.",
      shapes: [
        line([-20, 0], [-10, 0]), line([10, 0], [20, 0]),
        box(-10, -30, 10, -10, "panel"),
        box(-10, -10, 10, 10, "body"),
        box(-7, -38, 7, -30, "panel"),
        line([-7, -30], [7, -38]),
        spring([0, 10], [0, 18], 3, 5),
        ...only(["closed"], ...blocked(0), ...through(-20)),
        ...only(["open"], ...through(0), ...blocked(-20)),
      ],
    },
    // A valve body with the letter S in a box on a stem. Closed: a black centre.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, tamesonValves, tamesonSolenoid, projectMaterialsInstruments],
      note: "The sources say in words that a solenoid valve is a valve body with a small actuator symbol on a stem. One source calls "
        + "the actuator symbol a diamond. The text of ISA-5.1 confirms the letter S, and the box around the letter is from memory. "
        + "The black centre of a closed valve is from FluidDraw.",
      shapes: [
        line([0, 0], [0, -16]),
        ...bowTie(),
        box(-8, -32, 8, -16, "panel"),
        text([0, -24], "S", 11),
        ...only(["closed"], circle([0, 0], 4, "ink")),
      ],
    },
  },
};
