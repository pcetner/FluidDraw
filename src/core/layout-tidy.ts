import { isLiquidPump } from "./part-types/pump";
import { builtInType } from "./model";
import type { Document, End, Line, Vec } from "./model";
import type { Names } from "./names";
import { add, autoRoute, partBounds, rectOf, resolveEnd, sameRoute, simplify, snapToGrid, sub } from "./geometry";
import { MAX_COORDINATE } from "./file";
import { endpointId, LayoutGroups, shiftBox, sideOfFrame, skidFrames } from "./layout-groups";
import { improves, LayoutMeasurement, safeScore } from "./layout-score";
import { layout, shifted } from "./layout";

const zero: Vec = [0,0];
const within = (at: Vec) => at.every(v => Math.abs(v)<=MAX_COORDINATE);
type Axis = 0 | 1;
const along = (axis: Axis,n: number): Vec => axis===0 ? [n,0] : [0,n];

export function tidy(doc: Document,measure: LayoutMeasurement,selected?: ReadonlySet<string>,names?: Names) {
  const initial = {...measure.score}, groups = new LayoutGroups(doc,true), frames = skidFrames(doc);
  const parts = new Map(doc.parts.map(p => [p.id,p]));
  const junctions = new Set(doc.junctions.map(j => j.id));
  const positions = new Map([...doc.parts,...doc.junctions,...doc.notes ?? []].map(p => [p.id,p.at]));
  const offsets = new Map<string,Vec>(), waypoints = new Map<number,readonly Vec[]>();
  let evened = false;
  const adjacency = new Map<string,number[]>();
  const ends = doc.lines.map(l => [resolveEnd(doc,l.from)!,resolveEnd(doc,l.to)!] as const);
  for (const [i,l] of doc.lines.entries()) for (const e of [l.from,l.to]) {
    const id = endpointId(e);
    if (id) { if (!adjacency.has(id)) adjacency.set(id,[]); adjacency.get(id)!.push(i); }
  }
  const free = (id: string) => !selected || (!junctions.has(id) && (!parts.has(id) || selected.has(id)));
  const otherEnd = (l: Line,id: string) => endpointId(l.from)===id ? l.to : l.from;
  const position = (id: string) => shifted(positions.get(id)!,offsets.get(id) ?? zero);
  function firstStep(id: string,i: number) {
    const r = measure.route(i);
    if (r.length<2) return zero;
    return endpointId(doc.lines[i]!.from)===id ? sub(r[1]!,r[0]!) : sub(r.at(-2)!,r.at(-1)!);
  }

  // An automatic corner beside a part can follow it: the leg behind the
  // corner becomes longer or shorter, and nothing else moves.
  function cornerFollows(id: string,i: number,axis: Axis) {
    const l = doc.lines[i]!, route = measure.route(i);
    if (route.length<3 || (waypoints.get(i) ?? l.bends).length) return false;
    const r = endpointId(l.from)===id ? route : [...route].reverse();
    return r[0]![axis]===r[1]![axis] && r[1]![axis]!==r[2]![axis];
  }

  // A side stops at the header. A perpendicular drain or instrument on an
  // internal tee travels with the run, including its own downstream branches.
  function side(start: End,cut: number,axis: Axis) {
    const first = endpointId(start);
    if (!first) return;
    const across = axis===0 ? 1 : 0, queue = [{id:first,via:cut}], ids = new Set<string>();
    const forbidden = endpointId(otherEnd(doc.lines[cut]!,first)), expanded = new Set<string>();
    for (const {id,via} of queue) {
      if (ids.has(id)) continue;
      if (id===forbidden || !free(id)) return;
      ids.add(id);
      const root = groups.root(id);
      if (!expanded.has(root)) {
        expanded.add(root);
        for (const member of groups.members.get(root)!) if (member!==id) queue.push({id:member,via:cut});
      }
      const attached = adjacency.get(id) ?? [];
      const tangent = (i: number) => {
        const step = firstStep(id,i);
        return step[across]===0 ? Math.sign(step[axis]) : 0;
      };
      // A header can end at a tee with equipment on both sides. Match its
      // parallel connection at the next tee. A tap to a gauge inside a
      // drain branch has no matching equipment run there.
      const rowPorts = (tee: string) => (adjacency.get(tee) ?? []).flatMap(i => {
        const end = otherEnd(doc.lines[i]!,tee), step = firstStep(tee,i);
        return "part" in end && !step[axis] ? [parts.get(end.part)!.type+" "+Math.sign(step[across])] : [];
      });
      const headerEnd = (next: string) => {
        if (attached.length===2) return true;
        const here = rowPorts(id);
        return rowPorts(next).some(port => here.includes(port));
      };
      const sideways = junctions.has(id) && (via===cut || !tangent(via));
      const tangents = sideways ? attached.map(tangent) : [];
      const through = tangents.includes(1) && tangents.includes(-1);
      for (const i of attached) {
        if (i===cut || i===via) continue;
        const end = otherEnd(doc.lines[i]!,id), other = endpointId(end);
        if (tangent(i) && (!other || sideways && (through || "junction" in end && headerEnd(end.junction)))) continue;
        if (parts.has(id) && cornerFollows(id,i,axis)) continue;
        if (!other) return;
        if (!ids.has(other)) queue.push({id:other,via:i});
      }
    }
    return ids;
  }

  function weight(ids: Set<string>) {
    let total = 0, machines = 0;
    for (const id of ids) {
      const p = parts.get(id);
      if (p) {
        const type = builtInType(p.type,doc);
        total += type==="tank" ? 8 : isLiquidPump(type) ? 4 : 1;
        if (type==="tank" || isLiquidPump(type)) machines++;
      }
    }
    return total*(parts.size+1)+machines;
  }

  function tryMove(ids: Set<string>,by: Vec,straighten?: number,spacing = false) {
    const affected = new Set<number>();
    for (const id of ids) {
      if (!within(shifted(position(id),by))) return false;
      // The skid outlines stay. Everything stays on its side of each outline.
      const p = parts.get(id), box = p ? shiftBox(partBounds(p,doc),offsets.get(id) ?? zero) :
        junctions.has(id) ? rectOf([position(id)]) : undefined;
      if (box && frames.some(n => {
        const was = sideOfFrame(n,box);
        return was==="edge" || sideOfFrame(n,shiftBox(box,by))!==was;
      })) return false;
      for (const i of adjacency.get(id) ?? []) affected.add(i);
    }
    const routes = new Map<number,readonly Vec[]>(), bends = new Map<number,readonly Vec[]>();
    for (const i of affected) {
      const l = doc.lines[i]!, r = measure.route(i);
      const a = ids.has(endpointId(l.from) ?? ""), b = ids.has(endpointId(l.to) ?? "");
      const pins = waypoints.get(i) ?? l.bends;
      if (a && b) {
        routes.set(i,r.map(p => shifted(p,by)));
        if (pins.length) bends.set(i,pins.map(p => shifted(p,by)));
        continue;
      }
      if (r.length<2) return false;
      const head = a ? shifted(r[0]!,by) : r[0]!, tail = b ? shifted(r.at(-1)!,by) : r.at(-1)!;
      if (i===straighten) { routes.set(i,[head,tail]); if (pins.length) bends.set(i,[]); continue; }
      // Sliding a tee may shorten or lengthen the header segment. Neither
      // endpoint may pass the other endpoint or a pinned corner.
      const route = [head,...r.slice(1,-1),tail], moved = endpointId(a ? l.from : l.to)!;
      let j = a ? 0 : r.length-2;
      if (cornerFollows(moved,i,by[0] ? 0 : 1)) {
        const corner = a ? 1 : r.length-2;
        route[corner] = shifted(r[corner]!,by);
        j = a ? 1 : r.length-3;
      }
      const dx = r[j+1]![0]-r[j]![0], dy = r[j+1]![1]-r[j]![1];
      const [nx,ny] = sub(route[j+1]!,route[j]!);
      if (dx*nx+dy*ny<0 || dx*ny!==dy*nx || !nx && !ny && r.length===2) return false;
      routes.set(i,simplify(route));
    }
    const changes = measure.changes(ids,by,routes), next = measure.preview(changes,true), old = measure.score;
    if (!next || next.bends>old.bends) return false;
    const visible = next.overlaps<old.overlaps || next.obstructions<old.obstructions ||
      next.crossings<old.crossings || next.bends<old.bends;
    if (!visible && (Math.hypot(...by)<20 || (spacing ? next.length>old.length+1e-6 : old.length-next.length<20))) return false;
    for (const pins of bends.values()) if (!pins.every(within)) return false;
    measure.commit(changes,next);
    evened ||= spacing;
    for (const id of ids) offsets.set(id,add(offsets.get(id) ?? zero,by));
    for (const [i,pins] of bends) waypoints.set(i,pins);
    return true;
  }

  for (const [i,l] of doc.lines.entries()) {
    const [a,b] = ends[i]!, dir = a.dir ?? b.dir;
    if (!dir || a.dir && b.dir && (a.dir[0]!==-b.dir[0] || a.dir[1]!==-b.dir[1])) continue;
    const r = measure.route(i);
    if (r.length<=2) continue;
    const head = r[0]!, tail = r.at(-1)!, axis = dir[0] ? 1 : 0, run = axis===1 ? 0 : 1;
    const gap = tail[axis]-head[axis];
    if (!gap || Math.abs(gap)>40 && !selected || (tail[run]-head[run])*(a.dir ? dir[run] : -dir[run])<=0) continue;
    const choices = [{ids:side(l.from,i,axis),by:along(axis,gap)}, {ids:side(l.to,i,axis),by:along(axis,-gap)}]
      .flatMap(c => c.ids ? [{ids:c.ids,by:c.by,weight:weight(c.ids)}] : []).sort((a,b) => a.weight-b.weight);
    for (const c of choices) if (tryMove(c.ids,c.by,i)) break;
  }

  // Only consider the middle of an actual straight run. Equalizing these
  // two gaps keeps both ends, the total pipe length, and other rows in place.
  for (const p of doc.parts) {
    const attached = adjacency.get(p.id);
    if (!free(p.id) || attached?.length!==2 || groups.members.get(groups.root(p.id))!.length!==1) continue;
    const [u,v] = attached.map(i => measure.route(i));
    if (u!.length!==2 || v!.length!==2) continue;
    const axis = u![0]![0]===u![1]![0] ? 1 : 0, across = axis===1 ? 0 : 1;
    if (u![0]![across]!==v![0]![across] || v![0]![across]!==v![1]![across]) continue;
    const left = endpointId(otherEnd(doc.lines[attached[0]!]!,p.id)), right = endpointId(otherEnd(doc.lines[attached[1]!]!,p.id));
    if (!left || !right || !parts.has(left) || !parts.has(right)) continue;
    if (parts.get(left)!.type!==p.type || parts.get(right)!.type!==p.type) continue;
    const a = position(left)[axis], b = position(right)[axis], at = position(p.id)[axis];
    const middle = (a+b)/2, by = snapToGrid(middle)-at;
    if (Math.abs(middle-at)>=20 && Math.abs(by)<=Math.abs(a-b)/6) tryMove(new Set([p.id]),along(axis,by),undefined,true);
  }

  // Try releasing individual pinned routes using only their own score delta.
  for (const [i,l] of doc.lines.entries()) {
    if (!(waypoints.get(i) ?? l.bends).length || selected && ![l.from,l.to].some(e => "part" in e && selected.has(e.part))) continue;
    const r = measure.route(i), [a,b] = ends[i]!;
    const currentEnd = (e: typeof a,at: Vec) => ({...e,at,body:e.body && {
      x0:e.body.x0+at[0]-e.at[0],x1:e.body.x1+at[0]-e.at[0],y0:e.body.y0+at[1]-e.at[1],y1:e.body.y1+at[1]-e.at[1]}});
    const route = autoRoute(currentEnd(a,r[0]!),currentEnd(b,r.at(-1)!));
    if (sameRoute(route,r)) continue;
    const changes = measure.changes(new Set(),zero,new Map([[i,route]])), next = measure.preview(changes,true);
    if (!next || !improves(next,measure.score)) continue;
    waypoints.set(i,[]); measure.commit(changes,next);
  }

  const move = <T extends {id: string; at: Vec}>(p: T) => offsets.has(p.id) ? {...p,at:position(p.id)} : p;
  const after = !offsets.size && !waypoints.size ? doc : {...doc,parts:doc.parts.map(move),junctions:doc.junctions.map(move),
    ...(doc.notes && {notes:doc.notes.map(move)}),lines:doc.lines.map((l,i) => waypoints.has(i) ? {...l,bends:waypoints.get(i)!} : l)};
  // Automatic routing and name placement can respond to a changed neighbor.
  // Check their actual drawing once at the end of the pass.
  let best = {doc,score:initial};
  if (after!==doc) {
    const actual = measure.renderedScore(after);
    const visible = actual.bends<initial.bends || actual.overlaps<initial.overlaps ||
      actual.obstructions<initial.obstructions || actual.crossings<initial.crossings;
    const saved = initial.length-actual.length;
    const usefulLength = offsets.size ? saved>=20 && [...offsets.values()].some(d => Math.hypot(...d)>=20) : saved>1e-6;
    if (safeScore(actual,initial) && actual.bends<=initial.bends && (visible || usefulLength || evened && saved>=-1e-6))
      best = {doc:after,score:actual};
  }
  // With one selected part between fixed ports, use the existing anchored
  // planner for returns that cannot straighten by sliding along either axis.
  if (!offsets.size && (selected?.size===1 || doc.parts.length<=3) && !doc.notes?.length &&
      (initial.bends || initial.overlaps || initial.obstructions) &&
      [...groups.members.values()].every(g => g.length===1)) {
    const plan = layout(doc,selected,names), score = measure.renderedScore(plan);
    if (safeScore(score,initial) && improves(score,best.score) && (score.bends<initial.bends || score.obstructions<initial.obstructions ||
        score.overlaps<initial.overlaps || score.crossings<initial.crossings)) best = {doc:plan,score};
  }
  return best;
}
