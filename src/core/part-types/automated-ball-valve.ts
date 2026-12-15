import type { PartType } from "../model";
import { box, line } from "../shapes";
import { ballValve } from "./ball-valve";
import { process } from "./sources";

const square = [line([0, 0], [0, -14]), box(-8, -30, 8, -14, "panel")];
const isaActuator = {
  title: "ANSI/ISA-5.1-2009, Table 5.4.2, item 1, generic actuator",
  url: "https://learncontrolsystems.com/ISA_Standard_5-1_2009.pdf#page=50",
};

export const automatedBallValve: PartType = {
  ...ballValve, type: "automated-ball-valve", name: "Automated ball valve", letters: "ABV",
  bounds: { ...ballValve.bounds, y0: -30 },
  symbols: {
    custom: {
      status: "own design", sources: [], shapes: [...square, ...ballValve.symbols.custom.shapes],
    },
    isa: {
      status: "compared with ISA-5.1-2009", sources: [isaActuator, process.ballValve],
      note: "Table 5.4.2, item 1 shows the generic actuator as a dome on a stem. "
        + "The valve body and its position colors follow the FluidDraw ISA ball valve.",
      shapes: [line([0, 0], [0, -16]), { kind: "path", start: [-10, -16], closed: true,
        steps: [{ to: [10, -16], radius: 10, clockwise: true }], fill: "panel" }, ...ballValve.symbols.isa.shapes],
    },
    iso1219: {
      status: "not checked against the standard", sources: ballValve.symbols.iso1219.sources,
      note: "Page 7 of the hydraulic guide shows the isolation valve. Page 18 distinguishes actuators by drive type. "
        + "This part has no specified drive. The empty square is the FluidDraw actuator.",
      shapes: [...square, ...ballValve.symbols.iso1219.shapes],
    },
  },
};
