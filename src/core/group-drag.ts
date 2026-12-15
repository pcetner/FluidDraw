// Move several parts as one group: the junctions between them go along, and the pipes to other parts stay straight
// where the junction or the tank port at their other end can slide.
import { linesAt, sameEnd } from "./connect";
import { moveItems } from "./edit";
import { endPosition, partPort, rotate, same, add, sub, turn } from "./geometry";
import { builtInType, findJunction, findPart, isJunctionEnd, isPortEnd, type Document, type End, type Selection, type Vec } from "./model";
import { configurePart } from "./part-settings";
import { legacyTank, nearestTankPort } from "./part-geometry";
import { lineRoute } from "./route";
import { slideJunction, teeAt } from "./slide";

/** The selection with each junction that has all its pipes but one to items of the selection. One part alone takes nothing along. */
export function withJunctions(doc: Document, sel: Selection): Selection {
  if (sel.parts.length+sel.junctions.length < 2) return sel;
  const parts = new Set(sel.parts), junctions = new Set(sel.junctions);
  const held = (end: End) => isPortEnd(end) ? parts.has(end.part) : isJunctionEnd(end) && junctions.has(end.junction);
  for (let more = true; more;) {
    more = false;
    for (const {id} of doc.junctions) if (!junctions.has(id)) {
      const lines = linesAt(doc,{junction:id});
      const tied = lines.filter(l => held(sameEnd(l.from,{junction:id}) ? l.to : l.from)).length;
      if (tied >= 2 && tied >= lines.length-1) { junctions.add(id); more = true; }
    }
  }
  return junctions.size === sel.junctions.length ? sel : {...sel,junctions:[...junctions]};
}

/** True if the two ends of a line are on items of the selection. */
export function between(doc: Document, sel: Selection, lineId: string): boolean {
  const line = doc.lines.find(l => l.id === lineId);
  const held = (end: End) => isPortEnd(end) ? sel.parts.includes(end.part) : isJunctionEnd(end) && sel.junctions.includes(end.junction);
  return !!line && held(line.from) && held(line.to);
}

/** Move a group by one offset. `sel` is the result of `withJunctions`. */
export function moveGroup(doc: Document, sel: Selection, delta: Vec): Document {
  if (sel.parts.length+sel.junctions.length < 2 || !delta[0] && !delta[1]) return moveItems(doc,sel,delta);
  const parts = new Set(sel.parts), junctions = new Set(sel.junctions);
  const held = (end: End) => isPortEnd(end) ? parts.has(end.part) : isJunctionEnd(end) && junctions.has(end.junction);
  let next = doc;
  for (const line of doc.lines) {
    if (held(line.from) === held(line.to)) continue;
    const far = held(line.from) ? line.to : line.from, route = lineRoute(doc,line);
    if (route.length !== 2) continue;
    const step: Vec = route[0]![1] === route[1]![1] ? [0,delta[1]] : [delta[0],0];
    const at = endPosition(doc,far);
    if (!at || !step[0] && !step[1]) continue;
    const target = add(at,step);
    if (isJunctionEnd(far)) {
      const tee = teeAt(next,far.junction);
      // Only the pipe across the run slides. A gauge at the tee is a branch too, and it stays.
      if (tee?.branch.id !== line.id || tee.tapped) continue;
      const slid = slideJunction(next,far.junction,target,true);
      if (slid && same(findJunction(slid,far.junction)!.at,target)) next = slid;
    } else if (isPortEnd(far)) {
      const part = findPart(next,far.part);
      if (!part || builtInType(part.type,doc) !== "tank" || linesAt(doc,far).length !== 1) continue;
      const tank = part.tank ?? legacyTank, local = rotate(sub(target,part.at),turn(0,-part.angle));
      const port = nearestTankPort(tank,far.port,part.mirrored ? [-local[0],local[1]] : local);
      const old = tank.ports.find(p => p.name === far.port);
      if (port.side !== old?.side || tank.ports.some(p => p !== old && p.side === port.side && p.place === port.place)) continue;
      const moved = configurePart(next,part,{tank:{...tank,ports:tank.ports.map(p => p === old ? port : p)}}).doc;
      const place = partPort(findPart(moved,part.id)!,far.port,moved);
      if (place && same(place.at,target)) next = moved;
    }
  }
  return moveItems(next,sel,delta);
}
