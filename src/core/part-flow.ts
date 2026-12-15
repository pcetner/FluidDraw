// The path of the fluid through a tank or a hose, from a port where it enters to a port where it leaves.
import type { Straight } from "./crossings";
import type { FlowResult } from "./flow";
import { add, distance, rectOf, rotate, same, scale, simplify, turn } from "./geometry";
import type { Angle, Document, Part, PartType, Shape, StyleId, Vec } from "./model";
import { builtInType } from "./model";
import { partType, symbolOf } from "./parts";
import { isDrawn, stepTo } from "./shapes";

export interface PartStream {
  readonly inlet: string;
  readonly outlet: string;
  /** An open shape in the coordinates of the part. With `reversed`, the fluid goes from its end to its start. */
  readonly shape: Shape;
  readonly reversed: boolean;
  /** The pieces that can have an arrow, in the direction of the flow. */
  readonly straights: readonly Straight[];
}
type Flow = FlowResult["parts"][string];

const INSET = 30, SHORTEST = 40;

/** The fluid falls down the page, so `angle` is the angle of the part on the page. `position` is the one that the symbol shows. */
export function partStreams(doc: Document, part: Part, flow: Flow | undefined, style: StyleId, position?: string, angle: Angle = part.angle): PartStream[] {
  const ports = flow && Object.values(flow);
  if (!ports?.includes("in") || !ports.includes("out")) return [];
  const type = partType(part,doc);
  return builtInType(part.type,doc) === "tank" ? throughTank(type,flow!,angle) : alongSymbol(type,flow!,style,position);
}

/** A symbol that is one open line between two ports, such as a hose. */
function alongSymbol(type: PartType, flow: Flow, style: StyleId, position: string | undefined): PartStream[] {
  const shape = symbolOf(type,style).shapes.filter(s => isDrawn(s,type,position)).at(-1);
  if (shape?.kind !== "polyline" && shape?.kind !== "path" || shape.kind === "path" && shape.closed) return [];
  const points = shape.kind === "polyline" ? shape.points : [shape.start,...shape.steps.map(stepTo)];
  const [a,b] = [points[0]!,points.at(-1)!].map(at => type.ports.find(p => same(p.at,at))?.name);
  if (!a || !b || a === b) return [];
  const reversed = flow[a] === "out" && flow[b] === "in";
  if (!reversed && !(flow[a] === "in" && flow[b] === "out")) return [];
  const along = simplify(reversed ? [...points].reverse() : points);
  return [{inlet:reversed ? b : a,outlet:reversed ? a : b,shape,reversed,
    straights:along.slice(1).map((to,i) => ({segment:i,from:along[i]!,to})).filter(s => distance(s.from,s.to) >= SHORTEST)}];
}

/** The capacity can be at the middle of the tank, so a long piece has its arrows on both sides of its middle. */
function halves(from: Vec, to: Vec): Straight[] {
  if (distance(from,to) < 100) return [{segment:0,from,to}];
  const middle: Vec = [(from[0]+to[0])/2,(from[1]+to[1])/2];
  return [{segment:0,from,to:middle},{segment:1,from:middle,to}];
}

function throughTank(type: PartType, flow: Flow, angle: Angle): PartStream[] {
  const {x0,y0,x1,y1} = type.bounds, box = rectOf([rotate([x0,y0],angle),rotate([x1,y1],angle)]);
  const ports = type.ports.map(p => ({name:p.name,at:rotate(p.at,angle),direction:rotate(p.direction,angle)}));
  const inlets = ports.filter(p => flow[p.name] === "in"), outlets = ports.filter(p => flow[p.name] === "out");
  if (!inlets.length || !outlets.length) return [];
  const nearest = (p: typeof ports[number], others: typeof ports) =>
    others.reduce((a,b) => distance(p.at,b.at) < distance(p.at,a.at) ? b : a);
  const pairs = inlets.map(p => [p,nearest(p,outlets)] as const);
  for (const p of outlets) if (!pairs.some(([,to]) => to === p)) pairs.push([nearest(p,inlets),p]);
  const inset = ({at,direction:d}: typeof ports[number]): Vec => {
    const depth = Math.min(INSET,(d[0] ? box.x1-box.x0 : box.y1-box.y0)/3);
    return add(at,scale(d,-depth));
  };
  const back = turn(0,-angle);
  return pairs.map(([from,to]) => {
    const a = inset(from), b = inset(to);
    // Fall first and then go across. An outlet above the inlet is reached by going across first.
    const corner: Vec = b[1] >= a[1] ? [a[0],b[1]] : [b[0],a[1]];
    const points = simplify([from.at,a,corner,b,to.at]).map(p => rotate(p,back));
    return {inlet:from.name,outlet:to.name,shape:{kind:"polyline",points},reversed:false,
      straights:points.slice(1).flatMap((p,i) => halves(points[i]!,p))};
  });
}
