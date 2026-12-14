import type { PartType, Shape } from "../model";
import { circle, line, polygon } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, projectMaterialsCommon, tubesInternational } from "./sources";

// A sideways "z": two bars, and a line from the dot at the inlet bar to the far end of the outlet bar.
const zed: readonly Shape[] = [
  line([-20, 0], [-12, 0]), line([12, 0], [20, 0]),
  line([-12, -9], [-12, 9]), line([12, -9], [12, 9]),
  line([-12, -9], [12, 9]),
  circle([-12, -9], 2.5, "ink"),
];

// A triangle that points along the flow, and a bar that stops the flow back.
const arrowAndBar: readonly Shape[] = [
  line([-20, 0], [-14, 0]), line([14, 0], [20, 0]),
  polygon("panel", [-14, -11], [14, 0], [-14, 11]),
  line([14, -12], [14, 12]),
];

export const checkValve: PartType = {
  type: "check-valve",
  name: "Check valve",
  group: "valves",
  bounds: { x0: -20, y0: -12, x1: 20, y1: 12 },
  // The fluid goes from "in" to "out" only.
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  symbols: {
    custom: { status: "own design", sources: [], shapes: zed },
    // A ball on a seat. The flow lifts the ball off the seat.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, tubesInternational, hydraulicsOnline, hansaFlex, fluidPower.checkValve],
      note: "The sources agree on the ball and the seat. One source draws the mirror image. FluidDraw draws the valve without a spring.",
      shapes: [
        line([-20, 0], [-10, 0]), line([7, 0], [20, 0]),
        line([0, -10], [-10, 0], [0, 10]),
        circle([0, 0], 7, "panel"),
      ],
    },
    isa: {
      status: "not checked against the standard",
      sources: [isaText, projectMaterialsCommon, process.checkValve],
      note: "The symbol tables of ISA-5.1 name no check valve. The other sources disagree. One text says a triangle with a line. The ISO 10628-2 drawing on Wikimedia Commons is a valve body "
        + "with a small black dot at one corner. FluidDraw draws the simpler form.",
      shapes: arrowAndBar,
    },
  },
};
