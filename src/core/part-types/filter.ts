import type { PartType, Shape } from "../model";
import { box, dashed, line, polygon } from "../shapes";
import { abdex, fluidPower, hansaFlex, hydraulicsOnline, isaText, process, tubesInternational } from "./sources";

// A square on its corner. The dashed line across the flow is the filter medium.
const diamond: readonly Shape[] = [
  polygon("panel", [0, -20], [20, 0], [0, 20], [-20, 0]),
  dashed([0, -20], [0, 20]),
];

export const filter: PartType = {
  type: "filter",
  name: "Filter",
  group: "treatment",
  bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
    // For a gauge or a vent on top of the housing. It can stay open.
    { name: "top", at: [0, -20], direction: [0, -1] },
  ],
  symbols: {
    custom: {
      status: "own design",
      sources: [],
      note: "The FluidDraw symbol is the same drawing as the symbol of fluid power.",
      shapes: diamond,
    },
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.filter],
      note: "The sources agree.",
      shapes: diamond,
    },
    // A rectangle. The dashed line across the flow is the filter medium.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.filter, process.filterOld],
      note: "The symbol tables of ISA-5.1 have no symbol for a filter, because ISA-5.1 covers instruments and control valves. The ISO 10628-2 drawing on Wikimedia Commons has the flow from top to bottom. FluidDraw turns it, so that the flow goes "
        + "from left to right. Another drawing has the dashed line from corner to corner, and one text names other forms.",
      shapes: [
        box(-20, -12, 20, 12, "panel"),
        dashed([0, -12], [0, 12]), line([0, -20], [0, -12]),
      ],
    },
  },
};
