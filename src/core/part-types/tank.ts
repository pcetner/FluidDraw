import type { PartType } from "../model";
import { line } from "../shapes";
import { abdex, fluidPower, hydraulicsOnline, isaText, process, tubesInternational } from "./sources";

// The radius of an arc across the 60 units of the tank that rises 12 units (the roof) or 7 units (a dished end).
const ROOF = 43.5, DISH = 67.79;

export const tank: PartType = {
  type: "tank",
  name: "Tank",
  group: "pumps-tanks",
  bounds: { x0: -30, y0: -40, x1: 30, y1: 40 },
  // The side ports are low, where the outlet of a tank is.
  ports: [
    { name: "top", at: [0, -40], direction: [0, -1] },
    { name: "bottom", at: [0, 40], direction: [0, 1] },
    { name: "left", at: [-30, 20], direction: [-1, 0] },
    { name: "right", at: [30, 20], direction: [1, 0] },
  ],
  // A tank can hold a liquid under a gas, so no port passes its fluid on to another port.
  paths: [],
  endsPath: true,
  symbols: {
    // A vessel with a round roof and a line for the level of the liquid.
    custom: {
      status: "own design",
      sources: [],
      shapes: [
        { kind: "path", start: [-30, 40], closed: true, fill: "panel", steps: [[-30, -28], { to: [30, -28], radius: ROOF, clockwise: true }, [30, 40]] },
        line([-30, -8], [30, -8]),
      ],
    },
    // An open cup, and a line from the top port that ends in the cup.
    iso1219: {
      status: "not checked against the standard",
      sources: [abdex, hydraulicsOnline, tubesInternational, fluidPower.reservoir],
      note: "The sources agree on the open cup of a tank with a vent. The cup is 1.5 to 4 times as wide as it is high, by source. "
        + "A tank under pressure is a closed box in the sources, which FluidDraw does not have yet.",
      shapes: [
        { kind: "path", start: [-30, 0], fill: "panel", steps: [[-30, 40], [30, 40], [30, 0]] },
        line([0, -40], [0, 26]),
      ],
    },
    // A vessel with dished ends.
    isa: {
      status: "not checked against the standard",
      sources: [isaText, process.vessel, process.vesselOld],
      note: "The symbol tables of ISA-5.1 have no symbol for a tank, because ISA-5.1 covers instruments and control valves. The ISO 10628-2 drawings on Wikimedia Commons also have a plain box, an open tank and a tank with a cone roof. "
        + "FluidDraw draws the vessel with dished ends.",
      shapes: [
        {
          kind: "path", start: [-30, -33], closed: true, fill: "panel",
          steps: [{ to: [30, -33], radius: DISH, clockwise: true }, [30, 33], { to: [-30, 33], radius: DISH, clockwise: true }],
        },
      ],
    },
  },
};
