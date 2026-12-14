import type { PartType } from "../model";
import { bowTie, circle, only } from "../shapes";
import { abdex, fluidPower, hydraulicsOnline, isaText, machineDesign, process, projectMaterialsCommon, tubesInternational } from "./sources";

export const ballValve: PartType = {
  type: "ball-valve",
  name: "Ball valve",
  group: "valves",
  bounds: { x0: -20, y0: -10, x1: 20, y1: 10 },
  ports: [
    { name: "a", at: [-20, 0], direction: [-1, 0] },
    { name: "b", at: [20, 0], direction: [1, 0] },
  ],
  positions: [
    { id: "open", name: "Open", role: "go", normal: "NO" },
    { id: "closed", name: "Closed", role: "stop", normal: "NC" },
  ],
  symbols: {
    // Open: a hollow centre ball. Closed: a filled centre ball.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        ...bowTie(),
        { kind: "circle", centre: [0, 0], radius: 5, fill: "panel", fillIn: { closed: "ink" } },
      ],
    },
    // Fluid power has one symbol for every shut-off valve. Closed: a black centre.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, tubesInternational, hydraulicsOnline, machineDesign, fluidPower.stopValve],
      note: "The public charts of fluid power symbols show one shut-off valve, and no ball valve of its own. Three sources draw a closed "
        + "valve with black triangles. FluidDraw keeps the triangles for the colour of the position and adds a black centre.",
      shapes: [
        ...bowTie(),
        ...only(["closed"], circle([0, 0], 4, "ink")),
      ],
    },
    // The ball is larger than in the FluidDraw style. Open: a hollow ball. Closed: a filled ball.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.ballValve, projectMaterialsCommon],
      note: "ISA-5.1 names a symbol for a ball valve. The other sources disagree on the ball: one drawing has a hollow ball, and one text says a filled ball. "
        + "FluidDraw uses the fill for the position.",
      shapes: [
        ...bowTie(),
        { kind: "circle", centre: [0, 0], radius: 7, fill: "panel", fillIn: { closed: "ink" } },
      ],
    },
  },
};
