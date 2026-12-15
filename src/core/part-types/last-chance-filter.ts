import type { PartType, Shape } from "../model";
import { dashed, line, polygon } from "../shapes";
import { fluidPower, hydraulicsOnline, waterSources } from "./sources";

// The branch leans toward the outlet, because the flow goes into the screen.
// One outline leaves the mouth of the screen housing open to the body.
const housing: Shape[] = [
  polygon("panel", [-30, -10], [30, -10], [30, 10], [-2, 10], [16, 25],
    [7, 36], [-24, 10], [-30, 10]),
  dashed([-15, 8], [10, 29]),
  line([18, 22.5], [5, 38.5]),
];

/** A tap for a gauge or a vent. It can stay open. */
export function optionalGaugePort(type: string | undefined, port: string): boolean {
  return type === "filter" && port === "top" || type === "last-chance-filter" && (port === "inlet gauge" || port === "outlet gauge");
}

export const lastChanceFilter: PartType = {
  type: "last-chance-filter", name: "Last chance filter", letters: "LCF", group: "treatment",
  bounds: { x0: -30, y0: -10, x1: 30, y1: 39 },
  ports: [
    { name: "in", at: [-30, 0], direction: [-1, 0] },
    { name: "out", at: [30, 0], direction: [1, 0] },
    { name: "inlet gauge", at: [-20, -10], direction: [0, -1] },
    { name: "outlet gauge", at: [20, -10], direction: [0, -1] },
  ],
  symbols: {
    custom: { status: "own design", sources: [], shapes: housing },
    isa: {
      status: "not checked against the standard", sources: [waterSources.piping, waterSources.fittings],
      note: "The process piping stencil shows the Y-type strainer as a line with end bars and a capped diagonal branch. "
        + "FluidDraw turns the branch toward the outlet and adds the two gauge taps. The stencil is a drawing guide.",
      shapes: [line([-30, 0], [30, 0]), line([-30, -8], [-30, 8]), line([30, -8], [30, 8]),
        line([0, 0], [18, 18]), line([22, 14], [14, 22]),
        line([-20, 0], [-20, -10]), line([20, 0], [20, -10])],
    },
    iso1219: {
      status: "not checked against the standard", uses: "custom", sources: [hydraulicsOnline, fluidPower.filter],
      note: "The hydraulic guide shows a general filter on page 7. Neither source confirms a wye strainer "
        + "with gauge taps. FluidDraw uses its own symbol.", shapes: housing,
    },
  },
};
