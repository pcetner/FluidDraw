import type { Document, Port, Rect, Vec } from "./model";
import { ANGLES, add, dot, grow, rectOf, rectsOverlap, rotate, routeBetween, same, scale, snapPoint, sub } from "./geometry";
import { fileCoordinate, MAX_COORDINATE } from "./file";
import { noteBounds } from "./notes";
import type { Names } from "./names";
import { partNames } from "./names";
import type { Link, Site } from "./layout-graph";
import { instrumentTap, layoutGraph, runs, sideReturn, sizeSite, systems } from "./layout-graph";

const GAP = 50;
export const shifted = (p: Vec,d: Vec): Vec => [fileCoordinate(p[0]+d[0]),fileCoordinate(p[1]+d[1])];
const up = (value: number) => Math.ceil(value / 10) * 10;
const offset = (s: Site, port?: Port): Vec => port ? rotate(port.at, s.angle) : [0,0];
const shift = (b: Rect, [x,y]: Vec): Rect => ({x0:b.x0+x, y0:b.y0+y, x1:b.x1+x, y1:b.y1+y});

function tapOffset(tap: Link): Vec {
  const host = tap.start, gauge = tap.end, anchor = offset(host,tap.outlet);
  const stem = offset(gauge,tap.inlet), dir = tap.outlet && rotate(tap.outlet.direction,host.angle);
  const dx = dir?.[0] ?? 0, half = Math.max(-gauge.box.x0,gauge.box.x1);
  // Approach a bottom nozzle around the side of the vessel.
  const x = dir?.[1] === 1 ? host.body.x1+GAP+half : anchor[0]+dx*(GAP+half);
  return [x-stem[0],Math.min(anchor[1],host.box.y0)-GAP-stem[1]];
}

function gridTracks(order: Site[], axis: 0 | 1) {
  const tracks: {before:number; after:number; at:number}[] = [];
  for (const s of order) {
    if (instrumentTap(s)) continue;
    const i = axis === 0 ? s.column : s.row;
    const track = tracks[i] ??= {before:0, after:0, at:0};
    track.before = Math.max(track.before, axis === 0 ? -s.box.x0 : -s.box.y0);
    if (axis === 1) for (const e of s.outgoing) {
      if (instrumentTap(e.end) === e) track.before = Math.max(track.before,-tapOffset(e)[1]-e.end.box.y0);
    }
    track.after = Math.max(track.after, axis === 0 ? s.box.x1 : s.box.y1);
  }
  let edge: number | undefined;
  for (const t of tracks) {
    if (!t) continue;
    t.at = edge === undefined ? 0 : up(edge + GAP + t.before);
    edge = t.at + t.after;
  }
  return tracks;
}

function planSystem(group: Site[], doc: Document, names?: ReadonlyMap<string,string>) {
  const order = runs(group);
  for (const s of order) sizeSite(s, doc, names?.get(s.id));
  const columns = gridTracks(order,0), rows = gridTracks(order,1);
  for (const s of order) {
    const tap = instrumentTap(s);
    if (tap) {
      s.at = snapPoint(add(tap.start.at,tapOffset(tap)));
      continue;
    }
    const x = columns[s.column]!.at, y = rows[s.row]!.at;
    s.at = [x,y];
    const side = sideReturn(s);
    if (side) {
      const {edge,dx} = side, host = edge.start;
      const a = add(host.at,offset(host,edge.outlet)), b = offset(s,edge.inlet);
      s.at = snapPoint([a[0]+dx*GAP+(dx > 0 ? -s.box.x0 : -s.box.x1),a[1]-b[1]]);
      continue;
    }
    const prior = s.incoming.find(e => !e.feedback && e.start.row === s.row && !instrumentTap(e.start));
    if (!prior) continue;
    const other = prior.start, a = offset(other,prior.outlet), b = offset(s,prior.inlet);
    const dir = prior.outlet && rotate(prior.outlet.direction,other.angle);
    const inlet = prior.inlet && rotate(prior.inlet.direction,s.angle);
    if (s.type === "tank" && other.type === "tank" && dir?.[1] && inlet?.[1] === -dir[1]) {
      const dy = dir[1] > 0 ? other.box.y1 - s.box.y0 + GAP : other.box.y0 - s.box.y1 - GAP;
      s.at = snapPoint([other.at[0]+a[0]-b[0], other.at[1]+dy]);
    } else {
      s.at = snapPoint([x+other.at[0]-columns[other.column]!.at, other.at[1]+a[1]-b[1]]);
    }
  }
  return order;
}

/** Propagate the displacement of each anchor along its pipes. Where two
 * fronts meet, a part takes the average of their proposed positions. */
function anchorOffsets(group: Site[]) {
  const offsets = new Map<Site,Vec>();
  let front = group.filter(s => s.fixed);
  for (const s of front) offsets.set(s,sub(s.fixed!,s.at));
  while (front.length) {
    const proposals = new Map<Site,Vec[]>();
    for (const s of front) for (const edge of [...s.incoming, ...s.outgoing]) {
      if (edge.feedback) continue;
      const neighbor = edge.start === s ? edge.end : edge.start;
      if (offsets.has(neighbor)) continue;
      const list = proposals.get(neighbor) ?? [];
      list.push(offsets.get(s)!);
      proposals.set(neighbor,list);
    }
    front = [...proposals.keys()];
    for (const [s,list] of proposals) {
      const sum = list.reduce(add);
      offsets.set(s,[sum[0]/list.length,sum[1]/list.length]);
    }
  }
  return offsets;
}

/** Follow a rotated fixed port along the adjoining inline run. Translating a
 * horizontal plan alone would put a bend beside every vertical supply. */
function followFixedPorts(group: Site[], doc: Document, labels?: ReadonlyMap<string,string>) {
  const front = group.filter(s => s.fixed), aligned = new Set<Site>();
  for (const host of front) for (const e of [...host.outgoing,...host.incoming]) {
    const forward = e.start === host, s = forward ? e.end : e.start;
    const nozzle = forward ? e.outlet : e.inlet, port = forward ? e.inlet : e.outlet;
    if (s.fixed || aligned.has(s) || e.feedback || !nozzle || !port || s.ports.length !== 2 || s.type === "tank") continue;
    const other = s.ports.find(p => p !== port);
    if (!other || !same(other.direction,scale(port.direction,-1))) continue;
    const direction = rotate(nozzle.direction,host.angle), opposite = scale(direction,-1);
    if (!aligned.has(host) && same(rotate(port.direction,s.angle),opposite)) continue;
    const angle = ANGLES.find(a => same(rotate(port.direction,a),opposite))!;
    sizeSite(s,doc,labels?.get(s.id),angle);
    const at = add(host.at,offset(host,nozzle));
    s.at = snapPoint(sub(add(at,scale(direction,GAP)),offset(s,port)));
    aligned.add(s);
    front.push(s);
  }
  for (const s of group) {
    if (s.fixed || s.type === "tank" || s.ports.length !== 2 || s.incoming.length !== 1 || s.outgoing.length !== 1) continue;
    const inlet = s.incoming[0]!, outlet = s.outgoing[0]!, a = inlet.start, b = outlet.end;
    if (!a.fixed || !b.fixed || !inlet.outlet || !inlet.inlet || !outlet.inlet || !outlet.outlet) continue;
    const dir = rotate(inlet.outlet.direction,a.angle);
    if (!same(dir,scale(rotate(outlet.inlet.direction,b.angle),-1)) ||
      !same(inlet.inlet.direction,scale(outlet.outlet.direction,-1))) continue;
    const from = add(a.at,offset(a,inlet.outlet)), to = add(b.at,offset(b,outlet.inlet));
    if (dot(sub(to,from),dir) >= 0) continue;
    // The fixed nozzles point away from each other. Put the intervening
    // part on the return, clear of any pinned pipe between the two anchors.
    sizeSite(s,doc,labels?.get(s.id),ANGLES.find(r => same(rotate(inlet.inlet!.direction,r),dir)));
    const horizontal = dir[0] !== 0, across = horizontal ? 1 : 0;
    let edge = Math.max(a.at[across]+(horizontal ? a.box.y1 : a.box.x1), b.at[across]+(horizontal ? b.box.y1 : b.box.x1));
    for (const l of doc.lines) if (l.bends.length && "part" in l.from && "part" in l.to &&
      (l.from.part === a.id && l.to.part === b.id || l.from.part === b.id && l.to.part === a.id)) {
      for (const bend of l.bends) edge = Math.max(edge,bend[across]);
    }
    const middle = (from[1-across]!+to[1-across]!)/2;
    s.at = snapPoint(horizontal ? [middle,edge+GAP-s.box.y0] : [edge+GAP-s.box.x0,middle]);
  }
}

interface Obstacle extends Rect { point?: boolean }

/** Keep the preferred alignment if possible. Each candidate skips a whole
 * obstacle, including large notes and off-grid fixed parts. */
function clearPosition(wanted: Vec, box: Rect, obstacles: Obstacle[], body = box): Vec {
  const limit = (v: number) => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE,v));
  const at = snapPoint([limit(wanted[0]),limit(wanted[1])]);
  const fits = (p: Vec) => {
    if (Math.abs(p[0]) > MAX_COORDINATE || Math.abs(p[1]) > MAX_COORDINATE) return false;
    const bounds = shift(box,p), symbol = shift(body,p);
    return !obstacles.some(r => rectsOverlap(r,r.point ? symbol : bounds));
  };
  if (fits(at)) return at;
  const here = shift(box,at), candidates: Vec[] = [];
  for (const r of obstacles) {
    if (r.y1 >= here.y0 && r.y0 <= here.y1) {
      candidates.push([up(r.x1-box.x0+10),at[1]], [-up(box.x1-r.x0+10),at[1]]);
    }
    if (r.x1 >= here.x0 && r.x0 <= here.x1) {
      candidates.push([at[0],up(r.y1-box.y0+10)], [at[0],-up(box.y1-r.y0+10)]);
    }
  }
  candidates.sort((a,b) => Math.abs(a[0]-at[0])+Math.abs(a[1]-at[1]) - Math.abs(b[0]-at[0])-Math.abs(b[1]-at[1]));
  const free = candidates.find(fits);
  if (free) return free;
  // A note can cover an entire axis at the file boundary.
  for (const [x] of candidates) for (const [,y] of candidates) if (fits([x,y])) return [x,y];
  throw new Error("There is no room for the layout inside the drawing limits.");
}

function extent(sites: Site[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of sites) {
    const b = shift(s.box,s.at);
    x0 = Math.min(x0,b.x0); y0 = Math.min(y0,b.y0);
    x1 = Math.max(x1,b.x1); y1 = Math.max(y1,b.y1);
  }
  return {x0,y0,x1,y1};
}

export function placeSites(sites: Map<string,Site>,doc: Document,occupied: Obstacle[],selected?: ReadonlySet<string>,
  labels?: ReadonlyMap<string,string>) {
  const groups = systems(sites.values()).filter(g => g.some(s => !s.fixed));
  if (selected) for (const l of doc.lines) {
    if (!l.bends.length || [l.from,l.to].some(end => "part" in end && selected.has(end.part))) continue;
    const pipe = routeBetween(doc,l.from,l.to,l.bends);
    for (let i=1; i<pipe.length; i++) occupied.push(grow(rectOf([pipe[i-1]!,pipe[i]!]),2));
  }
  for (const s of sites.values()) if (s.fixed) {
    sizeSite(s,doc,labels?.get(s.id));
    occupied.push({...grow(shift(s.box,s.fixed),5),point:!s.part});
  }
  // Lay out anchored systems first. Pack independent systems on shelves.
  groups.sort((a,b) => Number(b.some(s => s.fixed)) - Number(a.some(s => s.fixed)));
  const wrap = Math.max(680, Math.sqrt(sites.size)*120);
  const fixed = [...sites.values()].filter(s => s.fixed);
  for (const s of fixed) s.at = s.fixed!;
  const anchors = fixed.length ? extent(fixed) : undefined;
  const left = anchors ? up(anchors.x0) : 0;
  let right = left, top = anchors ? up(anchors.y1+100) : 0, bottom = top;
  for (const group of groups) {
    const order = planSystem(group,doc,labels), offsets = anchorOffsets(group);
    let delta: Vec = [0,0];
    if (!offsets.size) {
      const b = extent(group);
      if (right > left && right+b.x1-b.x0 > left+wrap) { right = left; top = bottom + 100; }
      delta = clearPosition([right-b.x0,top-b.y0],b,occupied);
    } else {
      for (const s of order) s.at = s.fixed ?? add(s.at,offsets.get(s)!);
      followFixedPorts(order,doc,labels);
    }
    for (const s of order) {
      if (s.fixed) { s.at = s.fixed; continue; }
      const tap = instrumentTap(s);
      const wanted = tap ? add(tap.start.at,tapOffset(tap)) : add(s.at,delta);
      s.at = clearPosition(wanted,s.box,occupied,s.body);
      occupied.push({...grow(shift(s.box,s.at),5),point:!s.part});
    }
    const placed = extent(group);
    if (!offsets.size) right = up(placed.x1+100);
    bottom = Math.max(bottom,placed.y1);
    if (offsets.size) top = bottom+100;
  }
}

/** With a selection, only those parts can move. Loose ends and notes are
 * always anchors. A whole-drawing layout can also move pipe junctions. */
export function layout(doc: Document, selected?: ReadonlySet<string>, names?: Names): Document {
  if (!doc.parts.length || selected?.size === 0) return doc;
  const sites = layoutGraph(doc,selected), labels = names && partNames(doc,names);
  const occupied: Obstacle[] = (doc.notes ?? []).map(n => grow(noteBounds(n),n.weight/2+5));
  placeSites(sites,doc,occupied,selected,labels);
  const moved = new Set<string>();
  const parts = doc.parts.map(p => {
    const s = sites.get(p.id)!;
    if (s.fixed || same(s.at,p.at) && s.angle === p.angle) return p;
    moved.add(p.id);
    return {...p, at:s.at, angle:s.angle};
  });
  const junctions = doc.junctions.map(j => {
    const s = sites.get(j.id)!;
    return s.fixed || same(s.at,j.at) ? j : {...j,at:s.at};
  });
  if (!moved.size && junctions.every((j,i) => j === doc.junctions[i])) return doc;
  const lines = doc.lines.map(l => l.bends.length && [l.from,l.to].some(e => "part" in e && moved.has(e.part))
    ? {...l,bends:[]} : l);
  return {...doc,parts,junctions,lines};
}

export function placedMessage(count: number) {
  return `Placed ${count} ${count === 1 ? "part" : "parts"} that had no position.`;
}
