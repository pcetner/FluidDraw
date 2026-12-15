import type { Angle, Document, Part, PartType, StyleId } from "./model";
import { outline } from "./shapes";
import { rectOf, rotate } from "./geometry";
import type { Fluid } from "./names";
import { findFluid, fluidColor } from "./names";
import { cssToken } from "./drawing-colors";
import { symbolOf } from "./parts";
import { linesByEnd, portKey } from "./connect";
import { usesTankLook } from "./tank-looks";

/** Use the same shell the symbol draws, including its mirror and its inner wall. */
export function tankInterior(part: Part, type: PartType, style: StyleId, doc: Document, angle: Angle) {
  const shapes = symbolOf(type,style).shapes;
  const replacement = doc.library?.symbols.some(s => s.type === part.type && s.style === style) ?? false;
  const t = part.tank, vessel = style === "custom" && t && usesTankLook(t,replacement);
  let shellIndex = vessel && t.doubleWall ? 1 : 0;
  if (replacement && !vessel) {
    // A library symbol may put a lead or text before the vessel outline.
    let largest = 0;
    shapes.forEach((s,i) => {
      if (s.kind === "text" || (s.kind === "polyline" && s.points.length < 3)) return;
      const b = rectOf(outline(s)), area = (b.x1-b.x0)*(b.y1-b.y0);
      if (area > largest) {shellIndex=i; largest=area;}
    });
    if (!largest) return undefined;
  }
  const shell = shapes[shellIndex];
  if (!shell) return undefined;
  const bounds = rectOf(outline(shell).map(point => rotate(point,angle)));
  let decoration = -1;
  if (vessel && t.holdsLiquid !== false) decoration = shapes.length-1;
  else if (style === "custom" && !vessel) {
    // A replacement symbol can retain the original horizontal level mark.
    const b = type.bounds, y = b.y0+(b.y1-b.y0)*0.4;
    decoration = shapes.findIndex(s => s.kind === "polyline" && s.points.length === 2 &&
      s.points.every(p => Math.abs(p[1]-y)<1e-6) && Math.abs(Math.abs(s.points[0]![0]-s.points[1]![0])-(b.x1-b.x0))<1e-6);
  }
  return {shell,shellIndex,bounds,decoration};
}

/** Count each connected pipe once. Air and nitrogen are the gases in the supplied fluid list. */
export function tankLiquid(doc: Document, part: Part, type: PartType): string | undefined {
  const index = linesByEnd(doc), counts = new Map<string,number>(), seen = new Set<string>();
  for (const port of type.ports) for (const line of index.get(portKey(part.id,port.name)) ?? []) {
    if (!line.fluid || line.fluid === "air" || line.fluid === "nitrogen" || seen.has(line.id)) continue;
    seen.add(line.id);
    counts.set(line.fluid,(counts.get(line.fluid) ?? 0)+1);
  }
  let best: string | undefined, most = 0;
  for (const [id,count] of counts) if (count > most) {best=id; most=count;}
  return best;
}

export function liquidColor(doc: Document, part: Part, type: PartType, fluids: readonly Fluid[], token = cssToken) {
  const fluid = findFluid(fluids,tankLiquid(doc,part,type) ?? "water");
  return fluidColor(fluid,token("water"),token("air"),token) ?? token(fluid?.color === "ink" ? "ink" : "water");
}
