import type { PartType, Port, Rect, Shape, Vec } from "../model";
import { verticalRadius } from "../model";
import { line } from "../shapes";
import { abdex, fluidPower, hydraulicsOnline, isaText, process, tubesInternational } from "./sources";

// The radius of an arc across the 60 units of the tank that rises 12 units (the roof) or 7 units (a dished end).
const ROOF = 43.5, DISH = 67.79, INLET_TIP = 26;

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
        line([0, -40], [0, INLET_TIP]),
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

/** Size the standard vessel and attach leads to its wall at the actual ports. */
export function standardTank(style: "isa" | "iso1219", b: Rect, ports: readonly Port[]): Shape[] {
  const from = tank.bounds, sx = (b.x1-b.x0)/(from.x1-from.x0), sy = (b.y1-b.y0)/(from.y1-from.y0);
  const scale = ([x,y]:Vec): Vec => [b.x0+(x-from.x0)*sx,b.y0+(y-from.y0)*sy];
  const shell = tank.symbols[style].shapes[0]!;
  if (shell.kind !== "path") throw new Error("The standard tank needs a vessel outline.");
  const shapes: Shape[] = [{...shell,start:scale(shell.start),steps:shell.steps.map(step =>
    "to" in step ? {...step,to:scale(step.to),radius:step.radius*sx,
      ...(sx !== sy && {[verticalRadius]:step.radius*sy})} : scale(step))}];
  for (const port of ports) {
    const [x,y] = port.at, [dx,dy] = port.direction;
    if (style === "iso1219") {
      const rim = scale(shell.start)[1];
      if (dy === -1) shapes.push(line(port.at,[x,scale([0,INLET_TIP])[1]]));
      else if (dx && y < rim) shapes.push(line(port.at,[x,rim]));
    } else {
      // Intersect the port with the circular dished end before stretching it.
      const offset = (x-b.x0)/sx+from.x0, depth = Math.min(y-b.y0,b.y1-y)/sy;
      const inset = dy ? sy*(DISH-Math.sqrt(DISH*DISH-offset*offset))
        : depth < shell.start[1]-from.y0 ? sx*(from.x1-Math.sqrt(depth*(2*DISH-depth))) : 0;
      if (inset > 0.001) shapes.push(line(port.at,[x-dx*inset,y-dy*inset]));
    }
  }
  return shapes;
}
