// A child drawing can be turned on the page, and its texts stay upright. Place the texts on a turned copy of the
// drawing, so that they are clear of the parts and the pipes as the page shows them.
import type { Angle, Document, End, Vec } from "./model";
import { isPointEnd } from "./model";
import { rectOf, rotate, turn } from "./geometry";
import { lineRoute } from "./route";

const copies = new WeakMap<Document,Map<Angle,Document>>();

export function turnedDocument(doc: Document, angle: Angle): Document {
  if (!angle) return doc;
  let known = copies.get(doc);
  if (!known) copies.set(doc,known = new Map());
  let copy = known.get(angle);
  if (!copy) known.set(angle,copy = turned(doc,angle));
  return copy;
}

function turned(doc: Document, angle: Angle): Document {
  const at = (p: Vec) => rotate(p,angle);
  const end = (e: End): End => isPointEnd(e) ? {...e,point:at(e.point)} : e;
  // The sections of this copy are not used. Their boxes are parts already.
  const {sections:_sections,...rest} = doc;
  return {...rest,
    parts:doc.parts.map(p => ({...p,at:at(p.at),angle:turn(p.angle,angle)})),
    junctions:doc.junctions.map(j => ({...j,at:at(j.at)})),
    // The automatic route depends on the direction, so keep the route that the drawing has.
    lines:doc.lines.map(l => ({...l,from:end(l.from),to:end(l.to),bends:lineRoute(doc,l).slice(1,-1).map(at)})),
    ...(doc.notes && {notes:doc.notes.map(n => {
      const from = at(n.at), to = at([n.at[0]+n.width,n.at[1]+n.height]);
      // A line keeps its ends. Its width and height have a sign.
      if (n.kind === "line") return {...n,at:from,width:to[0]-from[0],height:to[1]-from[1]};
      const r = rectOf([from,to]);
      return {...n,at:[r.x0,r.y0] as const,width:r.x1-r.x0,height:r.y1-r.y0};
    })})};
}
