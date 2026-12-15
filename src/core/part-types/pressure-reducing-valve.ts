import type { PartType, Shape } from "../model";
import { arrow, arrowHead, box, dashed, line, polygon, spring } from "../shapes";
import { hansaFlex, isaRegulator, isaRegulatorTag, schmitter } from "./sources";

// Leave a length of pipe on both sides of the body for the pressure tap and flow arrow.
const body: Shape[] = [
  box(-20, -0.5, -10, 0.5, "ink"), box(10, -0.5, 20, 0.5, "ink"),
  polygon("panel", [-10, -6], [0, 0], [-10, 6]),
  polygon("panel", [10, -6], [0, 0], [10, 6]),
  line([0, 0], [0, -10]),
  { kind: "path", start: [-7, -10], steps: [{ to: [7, -10], radius: 7, clockwise: true }], closed: true, fill: "panel" },
];

export const pressureReducingValve: PartType = {
  type: "pressure-reducing-valve", name: "Pressure reducing valve", letters: "PRV", group: "valves",
  bounds: { x0: -20, y0: -27, x1: 20, y1: 15 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  symbols: {
    custom: {
      status: "own design", sources: [],
      shapes: [...body, spring([0, -17], [0, -27], 4, 3.5), line([7, -10], [16, -10], [16, 0])],
    },
    iso1219: {
      status: "not checked against the standard", sources: [schmitter, hansaFlex],
      note: "Both ISO 1219 guides show a direct-acting two-way valve. The arrow joins the ports in the normal position. "
        + "Outlet pressure acts against the adjustable spring. The small tank symbol shows the spring chamber drain. "
        + "The ISO 1219-1 drawing itself was not checked.",
      shapes: [
        line([-20, 0], [-8, 0]), line([8, 0], [20, 0]),
        box(-8, -8, 8, 8, "panel"), ...arrow([-8, 0], [8, 0], 5, 4),
        dashed([16, 0], [16, 15], [0, 15], [0, 8]),
        spring([0, -8], [0, -20], 4, 3.5), ...arrow([-6, -10], [7, -21], 4, 3),
        dashed([0, -20], [0, -25], [-13, -25], [-13, -18]),
        line([-17, -20], [-17, -17], [-9, -17], [-9, -20]),
      ],
    },
    isa: {
      status: "compared with ISA-5.1-2009", sources: [isaRegulator, isaRegulatorTag],
      note: "Table 5.4.3, item 11 shows a pressure reducing regulator with an external tap. "
        + "The sensing line joins the top of the diaphragm to the downstream pipe. The inlet arrow shows flow direction. "
        + "The drawing was checked against the 2009 edition only.",
      shapes: [...body, arrowHead([-11, 0], [1, 0], 4, 4), line([0, -17], [0, -23], [16, -23], [16, 0])],
    },
  },
};
