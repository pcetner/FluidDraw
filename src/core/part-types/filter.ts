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
      note: "Same as the fluid power symbol.",
      shapes: diamond,
    },
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hydraulicsOnline, hansaFlex, tubesInternational, fluidPower.filter],
      note: "A diamond with a dashed filter element.",
      shapes: diamond,
    },
    // A rectangle. The dashed line across the flow is the filter medium.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.filter, process.filterOld],
      note: "ISA-5.1 has no filter symbol. This one follows ISO 10628-2, turned so that flow goes from left to right.",
      shapes: [
        box(-20, -12, 20, 12, "panel"),
        dashed([0, -12], [0, 12]), line([0, -20], [0, -12]),
      ],
    },
  },
};
