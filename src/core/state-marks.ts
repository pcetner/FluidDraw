// The small dot at the corner of a part that a state changes.
import { partBounds } from "./geometry";
import type { Document, Part, Rect, Vec } from "./model";
import { sectionSource } from "./section";
import type { State } from "./states";

export const MARK_R = 3;
const GAP = 3, STROKE = 1.5;

/** The middle of the dot. `px` is the size of one screen pixel in page units. */
export function markPlace(doc: Document, part: Part, px = 1): Vec {
  const b = partBounds(part,doc);
  return [b.x1+GAP*px,b.y0-GAP*px];
}

/** The dots grow in page units while the drawing is far out. Steps keep the names still during most of a zoom. */
export const markStep = (px: number): number => px <= 1 ? 1 : 2 ** (Math.ceil(Math.log2(px)*2-1e-9)/2);

/** The box of each dot that some state shows, from the corner of its part, so it also holds the dot at a smaller `px`.
 *  All states count, so that a name keeps its place when the state changes. */
export function stateMarks(doc: Document, states: readonly State[], px = 1): Rect[] {
  const changed = new Set(states.slice(1).flatMap(s => [...Object.keys(s.set),...Object.keys(s.levels ?? {})]));
  if (!changed.size) return [];
  const members = new Map(sectionSource(doc)?.sections?.map(s => [s.id,s.members]));
  return doc.parts.filter(p => changed.has(p.id) || members.get(p.id)?.some(id => changed.has(id))).map(p => {
    const b = partBounds(p,doc), edge = STROKE/2, reach = (GAP+MARK_R+edge)*px;
    return {x0:b.x1-edge,x1:b.x1+reach,y0:b.y0-reach,y1:b.y0+edge};
  });
}
