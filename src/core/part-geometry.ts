import type { Angle, Part, PartType, Port, Rect, Shape, Side, TankGeometry, TankPort, Vec } from "./model";
import { line, text, transformShape } from "./shapes";
import { array, boolean, choice, number, object, optional, string } from "./schema";
import { tankLooks, usesTankLook, vessel } from "./tank-looks";
import { standardTank } from "./part-types/tank";
import { unitsFor } from "./units";
import { hoseShapes } from "./part-types/water-system";

export const sides = ["top", "bottom", "left", "right"] as const;
const use = choice(["holds-water", "washed"]);
export const tankSchema = object({ width: number, height: number, shape: choice(Object.keys(tankLooks) as TankGeometry["shape"][]),
  useLook:optional(boolean), doubleWall:optional(boolean), capacity:optional({...string, json:{...string.json,
    description:`Give a volume in ${unitsFor("capacity").map(u => u.id).join(", ")}. A bare number uses US gallons.`}}), showCapacity:optional(boolean),
  holdsLiquid:optional({...boolean, json:{...boolean.json, description:"False for a vessel that drains at once."}}),
  use: optional({...use, json:{...use.json, description:"An earlier form of holdsLiquid. Read only."}}), ports: array(object({ name: string, side: choice(sides), place: number })) });
export const defaultTank: TankGeometry = { width: 6, height: 8, shape: "vertical",
  ports: sides.map(side => ({ name: side, side, place: 0 })) };

/** The original symbol has its outlets two grid steps below its center. */
export const legacyTank: TankGeometry = {...defaultTank, ports:defaultTank.ports.map(p =>
  p.side === "left" || p.side === "right" ? {...p,place:2} : p)};

export function tankBounds(t: TankGeometry): Rect {
  const x0 = -10 * Math.floor(t.width / 2), y0 = -10 * Math.floor(t.height / 2);
  return { x0, y0, x1: x0 + t.width * 10, y1: y0 + t.height * 10 };
}
const verticalSide = (side: Side) => side === "left" || side === "right";

export function clampPlace(b: Rect, side: Side, place: number): number {
  const vertical = verticalSide(side);
  return Math.max((vertical ? b.y0 : b.x0) / 10, Math.min((vertical ? b.y1 : b.x1) / 10, Math.round(place)));
}

export function tankPort(b: Rect, port: TankPort): Port {
  const { side, name } = port, pos = port.place * 10;
  switch (side) {
    case "top": return { name, at: [pos, b.y0], direction: [0, -1] };
    case "bottom": return { name, at: [pos, b.y1], direction: [0, 1] };
    case "left": return { name, at: [b.x0, pos], direction: [-1, 0] };
    case "right": return { name, at: [b.x1, pos], direction: [1, 0] };
  }
}

export function nextTankPort(tank: TankGeometry): TankPort | undefined {
  const bounds = tankBounds(tank);
  const occupied = new Set(tank.ports.map(p => tankPort(bounds,p).at.join(",")));
  let number = 1;
  while (tank.ports.some(p => p.name === "port " + number)) number++;
  for (const side of sides) {
    for (let place = clampPlace(bounds,side,-Infinity); place <= clampPlace(bounds,side,Infinity); place++) {
      const port = {name:"port " + number,side,place};
      if (!occupied.has(tankPort(bounds,port).at.join(","))) return port;
    }
  }
  return undefined;
}

export function checkTank(t: TankGeometry): void {
  if (![t.width, t.height].every(n => Number.isInteger(n) && n >= 2 && n <= 1000))
    throw new Error("Use a tank width and height of 2 to 1000 grid steps.");
  const b = tankBounds(t), names = new Set<string>();
  if (t.ports.length > 64) throw new Error("Use at most 64 tank ports.");
  for (const p of t.ports) {
    if (!p.name.trim() || p.name !== p.name.trim() || p.name.length > 64 || /[\x00-\x1f]/.test(p.name) || names.has(p.name))
      throw new Error("Give each tank port a distinct name of 1 to 64 visible characters.");
    names.add(p.name);
    if (p.place !== clampPlace(b, p.side, p.place)) throw new Error("Place each tank port on a grid point along its side.");
  }
}

export function nearestTankPort(tank: TankGeometry, name: string, point: Vec): TankPort {
  const b = tankBounds(tank);
  const current = tank.ports.find(p => p.name === name)?.side;
  return sides.map(side => {
    const place = clampPlace(b, side, point[verticalSide(side) ? 1 : 0] / 10);
    const port = { name, side, place }, { at } = tankPort(b, port);
    return { port, distance: Math.hypot(point[0]-at[0], point[1]-at[1]) };
  }).sort((a,b) => a.distance - b.distance || Number(b.port.side === current) - Number(a.port.side === current))[0]!.port;
}

export type Instance = Pick<Part,"type" | "mirrored" | "tank" | "symbolSize" | "connectorName" | "visibleLength"> & {angle?: Angle};

function fitShape(s: Shape, from: Rect, to: Rect): Shape {
  const sx = (to.x1-to.x0)/(from.x1-from.x0), sy = (to.y1-to.y0)/(from.y1-from.y0);
  return transformShape(s, ([x,y]) => [to.x0+(x-from.x0)*sx,to.y0+(y-from.y0)*sy], Math.min(sx,sy));
}

export function instanceType(base: PartType, part: Instance, original = base): PartType {
  const builtin = "id" in base ? undefined : part.type;
  let bounds = base.bounds, ports = base.ports;
  type Style = keyof PartType["symbols"];
  let draw = (style: Style): readonly Shape[] => base.symbols[style].shapes;
  if (builtin === "tank" && part.tank) {
    const t = part.tank, body = tankBounds(t);
    bounds = body;
    ports = t.ports.map(p => tankPort(body,p));
    const shapes = vessel(t,body,ports);
    draw = style => {
      const replacement = base.symbols[style] !== original.symbols[style];
      if (style === "custom" && usesTankLook(t,replacement)) return shapes;
      if (style !== "custom" && !replacement) return standardTank(style,body,ports);
      // Keep the user's drawing at the new size. The original liquid line
      // is absent in a vessel that holds no liquid, even in a symbol with additional detail.
      return base.symbols[style].shapes.filter(s => !(t.holdsLiquid === false && style === "custom"
        && JSON.stringify(s) === JSON.stringify(original.symbols.custom.shapes[1])))
        .map(s => fitShape(s,base.bounds,body));
    };
  } else if (builtin === "pressure-gauge" && part.symbolSize === "small") {
    // Scale about the process port so an attached pipe stays in place.
    const scale = 0.6, stem = ports[0]!.at[1];
    const shrink = ([x,y]: Vec): Vec => [x*scale, stem + (y-stem)*scale];
    const [x0,y0] = shrink([bounds.x0,bounds.y0]), [x1,y1] = shrink([bounds.x1,bounds.y1]);
    bounds = {x0,y0,x1,y1};
    draw = style => base.symbols[style].shapes.map(s => transformShape(s,shrink,scale));
  } else if ((builtin === "ball-valve" || builtin === "automated-ball-valve") && part.symbolSize && part.symbolSize !== "normal") {
    const k = part.symbolSize === "small" ? 0.7 : 0.45;
    draw = style => [line([-20,0],[-20*k,0]), line([20*k,0],[20,0]),
      ...base.symbols[style].shapes.map(s => transformShape(s,([x,y]) => [x*k,y*k],k))];
  } else if (builtin === "off-page-connector" && part.connectorName) {
    const label = part.connectorName, half = Math.max(30, Math.ceil((label.length*7.2+22)/20)*10);
    const upright = part.angle === 90 || part.angle === 270;
    const body = upright ? {...bounds,y0:-half,y1:half} : {...bounds,x1:-30+2*half};
    bounds = body;
    draw = style => {
      const shapes = base.symbols[style].shapes;
      const labelIndex = shapes.findIndex(s => s.kind === "text");
      const mark = text([(body.x0+body.x1)/2-4,0],label,10);
      const result = shapes.map((s,i) => i === labelIndex ? mark : fitShape(s,base.bounds,body));
      if (labelIndex < 0) result.push(mark);
      return result;
    };
  } else if (builtin === "flexible-hose" && part.visibleLength) {
    const length = part.visibleLength, end = length*5;
    bounds = {...bounds,x0:-end,x1:end};
    ports = ports.map(p => ({...p,at:[Math.sign(p.at[0])*end,0]}));
    draw = style => base.symbols[style] === original.symbols[style] ? hoseShapes(length,style !== "custom")
      : base.symbols[style].shapes.map(s => fitShape(s,base.bounds,bounds));
  } else if (!part.mirrored) return base;

  if (part.mirrored) {
    const flip = ([x,y]: Vec): Vec => [0-x,y];
    const forward = draw;
    bounds = {...bounds,x0:0-bounds.x1,x1:0-bounds.x0};
    ports = ports.map(p => ({...p,at:flip(p.at),direction:flip(p.direction)}));
    draw = style => forward(style).map(s => transformShape(s,flip,1,true));
  }
  const symbol = (style: Style) => ({...base.symbols[style],shapes:draw(style)});
  return {...base,bounds,ports,symbols:{custom:symbol("custom"),isa:symbol("isa"),iso1219:symbol("iso1219")}};
}
