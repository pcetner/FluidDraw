// The lines that a name must not cross: the edges of rectangles and ellipses, and the outline that
// the page draws around an open section.
import { grow, rectOf } from "./geometry";
import type { Document, DrawingNote, Rect, Vec } from "./model";
import { drawingTextWidth, noteBounds } from "./notes";
import { openOutline } from "./section-drawing";
import { sectionLayout, sectionSource, visibleFootprint } from "./section";

/** Strips along the edge of a shape. `clear` is the free space beside the edge. */
export function noteEdge(n: DrawingNote, clear = 2): Rect[] {
  const {x0,y0,x1,y1} = noteBounds(n), cx = (x0+x1)/2, cy = (y0+y1)/2, steps = 32;
  const points: Vec[] = n.kind === "ellipse"
    ? Array.from({length:steps+1},(_,i) => { const t = i*2*Math.PI/steps; return [cx+(x1-x0)/2*Math.cos(t),cy+(y1-y0)/2*Math.sin(t)]; })
    : [[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]];
  return points.slice(1).map((q,i) => grow(rectOf([points[i]!,q]),clear+n.weight/2));
}

export function outlineBoxes(doc: Document, clear = 2): Rect[] {
  const out = (doc.notes ?? []).flatMap(n => (n.kind === "rectangle" || n.kind === "ellipse") && !n.noOutline ? noteEdge(n,clear) : []);
  const source = sectionSource(doc) ?? doc;
  if (source.sections?.some(s => !s.collapsed && !s.outline)) for (const info of sectionLayout(source).sections.values()) {
    if (info.section.collapsed || info.section.outline) continue;
    const r = visibleFootprint(doc,info);
    const points: Vec[] = [[r.x0,r.y0],[r.x1,r.y0],[r.x1,r.y1],[r.x0,r.y1],[r.x0,r.y0]];
    out.push(...points.slice(1).map((q,i) => grow(rectOf([points[i]!,q]),clear+.5)));
    for (const {attrs,text} of openOutline({...info,footprint:r})) if (text) {
      const x = Number(attrs.x), y = Number(attrs.y), size = Number(attrs["font-size"]);
      out.push({x0:x,x1:x+drawingTextWidth(text,size),y0:y-size,y1:y+size*.2});
    }
  }
  return out;
}
