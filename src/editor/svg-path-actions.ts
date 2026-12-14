// Convert path commands in their local coordinate system. Preserve circular arcs under a
// similarity transform. Approximate an ellipse by short circular arcs through its outline.
import type { Fill, Shape, Step, Vec } from "../core/model";
import { add, distance, same, sub } from "../core/geometry";
import { throughArc } from "./symbol-geometry-actions";

export const numeric = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
export function numbers(text: string): number[] {
  let i = 0;
  const result: number[] = [];
  while (i < text.length) {
    if (/[\s,]/.test(text[i]!)) { i++; continue; }
    numeric.lastIndex = i;
    const m = numeric.exec(text);
    if (!m || !Number.isFinite(+m[0])) throw new Error("A coordinate is missing or is too large.");
    result.push(+m[0]);
    i = numeric.lastIndex;
  }
  return result;
}

export type Matrix = readonly [number,number,number,number,number,number];
export const identity: Matrix = [1,0,0,1,0,0];
export const apply = ([a,b,c,d,e,f]: Matrix, [x,y]: Vec): Vec => [a*x+c*y+e, b*x+d*y+f];
const multiply = ([a,b,c,d,e,f]: Matrix, [g,h,i,j,k,l]: Matrix): Matrix =>
  [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];

export function transforms(text: string, parent: Matrix): Matrix {
  const token = /[\s,]*([A-Za-z]+)\s*\(([^()]*)\)/y;
  let i = 0, m = parent;
  while (i < text.trimEnd().length) {
    token.lastIndex = i;
    const hit = token.exec(text);
    if (!hit) throw new Error("A transform is incomplete.");
    const n = numbers(hit[2]!), [a=0,b=0,c=0] = n;
    const angle = a*Math.PI/180, cos = Math.cos(angle), sin = Math.sin(angle);
    let next: Matrix;
    switch (hit[1]) {
      case "matrix": if (n.length !== 6) throw new Error("A matrix needs six numbers.");
        next = [a,b,c,n[3]!,n[4]!,n[5]!]; break;
      case "translate": case "scale":
        if (!n.length || n.length > 2) throw new Error("A scale or translation needs one or two numbers.");
        next = hit[1] === "scale" ? [a,0,0,n[1] ?? a,0,0] : [1,0,0,1,a,b]; break;
      case "rotate":
        if (n.length !== 1 && n.length !== 3) throw new Error("A rotation needs an angle and an optional center.");
        next = [cos,sin,-sin,cos,b-b*cos+c*sin,c-b*sin-c*cos]; break;
      case "skewX": case "skewY":
        if (n.length !== 1) throw new Error("A skew needs one angle.");
        next = hit[1] === "skewX" ? [1,0,Math.tan(angle),1,0,0] : [1,Math.tan(angle),0,1,0,0]; break;
      default: throw new Error("The transform is not supported.");
    }
    m = multiply(m, next);
    if (m.some(n => !Number.isFinite(n))) throw new Error("A transform is too large.");
    i = token.lastIndex;
  }
  return m;
}

export class PictureLimit extends Error {}
export function ellipseSteps(map: (t: number) => Vec, start: number, sweep: number, pieces: number): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < pieces; i++) {
    const a = map(start + sweep*i/pieces), b = map(start + sweep*(i+1)/pieces);
    const arc = throughArc(a,b,map(start + sweep*(i+0.5)/pieces));
    if (arc?.kind === "path") steps.push(...arc.steps);
    else steps.push(b);
  }
  return steps;
}

/** SVG endpoint-to-center conversion, with the required radii correction. */
function svgArc(from: Vec, to: Vec, rx: number, ry: number, degrees: number, large: boolean, cw: boolean, matrix: Matrix): Step[] {
  if (same(from,to)) return [];
  if (!rx || !ry) return [apply(matrix,to)];
  if (rx < 0 || ry < 0) throw new Error("A radius must be positive.");
  const phi = degrees*Math.PI/180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (from[0]-to[0])/2, dy = (from[1]-to[1])/2;
  const x = cos*dx+sin*dy, y = -sin*dx+cos*dy;
  const factor = Math.max(1,Math.hypot(x/rx,y/ry));
  rx *= factor; ry *= factor;
  const u = x/rx, v = y/ry, length = u*u+v*v;
  const h = (large === cw ? -1 : 1)*Math.sqrt(Math.max(0,(1-length)/length));
  const cx = h*rx*v, cy = -h*ry*u;
  const centre: Vec = [(from[0]+to[0])/2+cos*cx-sin*cy,(from[1]+to[1])/2+sin*cx+cos*cy];
  const start = Math.atan2((y-cy)/ry,(x-cx)/rx);
  let sweep = Math.atan2((-y-cy)/ry,(-x-cx)/rx)-start;
  if (cw && sweep < 0) sweep += 2*Math.PI;
  if (!cw && sweep > 0) sweep -= 2*Math.PI;
  const map = (t: number): Vec => apply(matrix,add(centre,[cos*rx*Math.cos(t)-sin*ry*Math.sin(t),sin*rx*Math.cos(t)+cos*ry*Math.sin(t)]));
  const steps = ellipseSteps(map,start,sweep,Math.max(1,Math.ceil(Math.abs(sweep)/(Math.PI/4))));
  const last = steps.at(-1);
  if (last) steps[steps.length-1] = "to" in last ? { ...last, to: apply(matrix,to) } : apply(matrix,to);
  return steps;
}

export function readPath(data: string, matrix: Matrix, fill: Fill): Shape[] {
  let i = 0, cmd = "", previous = "";
  let at: Vec = [0,0], start: Vec = at, control: Vec = at;
  let steps: Step[] = [], total = 0;
  const shapes: Shape[] = [];
  const skip = () => { while (i < data.length && /[\s,]/.test(data[i]!)) i++; };
  const num = (): number => {
    skip(); numeric.lastIndex = i;
    const m = numeric.exec(data);
    if (!m || !Number.isFinite(+m[0])) throw new Error("A path coordinate is missing or is too large.");
    i = numeric.lastIndex;
    return +m[0];
  };
  const flag = (): boolean => {
    skip();
    const c = data[i++];
    if (c !== "0" && c !== "1") throw new Error("An arc flag must be zero or one.");
    return c === "1";
  };
  const flush = (closed = false) => {
    if (steps.length) shapes.push({ kind: "path", start: apply(matrix,start), steps, fill, ...(closed && {closed}) });
    total += steps.length;
    steps = [];
  };
  for (;;) {
    skip();
    if (i >= data.length) break;
    if (/[A-Za-z]/.test(data[i]!)) cmd = data[i++]!;
    const op = cmd.toUpperCase(), relative = op !== cmd;
    if (!previous && op !== "M") throw new Error("A path must start with a move.");
    const point = (): Vec => { const p: Vec = [num(),num()]; return relative ? add(at,p) : p; };
    const straight = (to: Vec) => { steps.push(apply(matrix,to)); at = to; };
    if (op === "M") {
      flush(); start = at = point(); cmd = relative ? "l" : "L";
    } else if (op === "Z") {
      flush(true); at = start; cmd = "";
    } else if (op === "L") straight(point());
    else if (op === "H") straight([num()+(relative ? at[0] : 0),at[1]]);
    else if (op === "V") straight([at[0],num()+(relative ? at[1] : 0)]);
    else if (op === "A") {
      const rx = num(), ry = num(), angle = num(), large = flag(), cw = flag(), to = point();
      steps.push(...svgArc(at,to,rx,ry,angle,large,cw,matrix)); at = to;
    } else if (["C","S","Q","T"].includes(op)) {
      const cubic = op === "C" || op === "S";
      const reflected = (cubic ? ["C","S"] : ["Q","T"]).includes(previous) ? add(at,sub(at,control)) : at;
      const a = op === "S" || op === "T" ? reflected : point(), b = cubic ? point() : a, end = point();
      const length = distance(at,a)+distance(a,b)+distance(b,end);
      const pieces = Math.min(32,Math.max(6,Math.ceil(length/3)));
      for (let k=1; k<=pieces; k++) {
        const t = k/pieces, u = 1-t;
        const coord = (j: 0|1) => cubic ? u**3*at[j]+3*u*u*t*a[j]+3*u*t*t*b[j]+t**3*end[j]
          : u*u*at[j]+2*u*t*a[j]+t*t*end[j];
        steps.push(apply(matrix,[coord(0),coord(1)]));
      }
      control = b; at = end;
    } else throw new Error("The path contains an unsupported command.");
    if (steps.length > 256 || steps.length+total > 4096 || shapes.length > 256)
      throw new PictureLimit("The picture has too many points or shapes.");
    previous = op;
  }
  flush();
  return shapes;
}
