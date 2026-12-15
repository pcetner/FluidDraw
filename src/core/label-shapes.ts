import type { Document, Part, PartType, Rect, Shape, StyleId, Vec } from "./model";
import { rectOf, rotate } from "./geometry";
import { partType } from "./parts";
import { outline } from "./shapes";

// A single box around the wye's filled outline would also fill its empty
// corners. Bound the polygon between successive vertex heights. Include
// both ends of every edge in the strip, so the fill is always protected.
function strips(points: readonly Vec[]): Rect[] {
  const ys = [...new Set(points.map(p => p[1]))].sort((a,b) => a-b);
  return ys.slice(1).map((y1,i) => {
    const y0 = ys[i]!;
    let x0 = Infinity, x1 = -Infinity;
    for (const [j,a] of points.entries()) {
      const b = points[(j+1)%points.length]!;
      if (Math.min(a[1],b[1]) >= y1 || Math.max(a[1],b[1]) <= y0) continue;
      const slope = (b[0]-a[0])/(b[1]-a[1]);
      const lo = a[0]+(y0-a[1])*slope, hi = a[0]+(y1-a[1])*slope;
      x0 = Math.min(x0,lo,hi);
      x1 = Math.max(x1,lo,hi);
    }
    return {x0,x1,y0,y1};
  });
}

function boxes(shape: Shape, angle: Part["angle"]): Rect[] {
  if (shape.kind === "text") {
    // Symbol lettering stays horizontal when the body turns.
    return [rectOf(outline({...shape,at:rotate(shape.at,angle)}))];
  }
  if (shape.kind === "polygon" && shape.points.length>4) {
    return strips(shape.points).map(b => rectOf([rotate([b.x0,b.y0],angle),rotate([b.x1,b.y1],angle)]));
  }
  const points = outline(shape).map(p => rotate(p,angle));
  if (shape.kind === "polyline") return points.slice(1).map((p,i) => rectOf([points[i]!,p]));
  return [rectOf(points)];
}

const cache = new WeakMap<PartType,Map<string,Rect[]>>();
const contains = (a: Rect,b: Rect) => a.x0<=b.x0 && a.x1>=b.x1 && a.y0<=b.y0 && a.y1>=b.y1;

/** Local boxes for all positions, so switching state does not move names. */
export function labelShapes(doc: Document, part: Part, style: StyleId): Rect[] {
  // partType applies mirrors and sizing. Variable geometry needs its own key.
  const type = part.tank || part.connectorName || part.symbolSize || part.visibleLength ? partType(part,doc) : partType(part.type,doc);
  let known = cache.get(type);
  if (!known) cache.set(type,known=new Map());
  const key = style+part.angle+(part.mirrored ? "m" : "");
  const saved = known.get(key);
  if (saved) return saved;
  const shapes = partType(part,doc).symbols[style].shapes;
  const all = shapes.flatMap(s => boxes(s,part.angle));
  const result = all.filter((b,i) => !all.some((a,j) => i!==j && contains(a,b) && (j<i || !contains(b,a))));
  known.set(key,result);
  return result;
}
