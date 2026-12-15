// Remove strips of empty grid squares. Work in one direction at a time.
// A row stands for a whole band in which the obstacles do not change.
import type { CloseUp, Document, Rect, Vec } from "./model";
import { GRID, partBounds, rectsOverlap, snapPoint, sub } from "./geometry";
import { placeLabels, wantedNames } from "./labels";
import { BUILT_IN_FLUIDS, NEW_DRAWING_NAMING, partNames } from "./names";
import { noteBounds } from "./notes";
import { lineRoute } from "./route";

type Point = [number,number];
interface Span { lo: number; hi: number }
interface Wall extends Span { top: number; bottom: number }
interface Gap extends Span { above: boolean; below: boolean }
interface Row {
  gaps: Gap[];
  targets: Span[];
  points: Point[];
}
const length = (a: Span) => a.hi-a.lo+1;
const overlap = (a: Span,b: Span) => Math.min(a.hi,b.hi)-Math.max(a.lo,b.lo)+1;
const byStart = (a: Span,b: Span) => a.lo-b.lo;
const first = (x: number) => Math.ceil(x/GRID+.5);
const last = (x: number) => Math.floor(x/GRID-.5);

/** Free grid columns between padded obstacles, including the ways around the outside. */
function gaps(walls: Span[]): Gap[] {
  const out: Gap[] = [];
  let lo = -Infinity;
  for (const w of walls.sort(byStart)) {
    if (lo < w.lo) out.push({lo,hi:w.lo-1,above:true,below:true});
    lo = Math.max(lo,w.hi+1);
  }
  out.push({lo,hi:Infinity,above:true,below:true});
  return out;
}

/** Link reachable gaps in adjacent rows. A step sideways must fit in a single
 * gap. The common columns are where the path crosses from one row to the next. */
function link(row: Row, previous: Row, side: "above" | "below") {
  let i = 0;
  for (const gap of row.gaps) {
    gap[side] = false;
    if (gap.lo > gap.hi) continue;
    while (previous.gaps[i]!.hi < gap.lo) i++;
    for (let j = i; j < previous.gaps.length; j++) {
      const other = previous.gaps[j]!;
      if (other.lo > gap.hi) break;
      if (other[side] && overlap(gap,other) > 0) { gap[side] = true; break; }
    }
  }
}

/** Take adjacent seams together where the whole path has room for them. */
function carve(rows: Row[], axis: 0 | 1): boolean {
  const end = rows.length-1;
  for (let i = 1; i <= end; i++) link(rows[i]!,rows[i-1]!,"above");
  let width = 0, start = 0, column = 0, seed: Gap | undefined;
  for (let i = end; i >= 0; i--) {
    const row = rows[i]!;
    if (i < end) link(row,rows[i+1]!,"below");
    for (const target of row.targets) for (const gap of row.gaps) {
      if (!gap.above || !gap.below) continue;
      // An outside path can continue a seam, but cannot by itself close a gap.
      if (!Number.isFinite(gap.lo) || !Number.isFinite(gap.hi)) continue;
      const n = overlap(target,gap);
      if (n > width) {
        start = i; seed = gap; width = n; column = Math.max(target.lo,gap.lo);
      }
    }
  }
  if (!seed) return false;
  // Continue straight wherever possible, otherwise use the nearest reachable
  // opening. In particular, a blank row need not move a distant group.
  const path: Gap[] = [];
  path[start] = seed;
  for (const side of ["above","below"] as const) {
    const step = side === "above" ? -1 : 1;
    let g = seed, x = column;
    for (let i = start+step; i >= 0 && i <= end; i += step) {
      let best = Infinity;
      for (const next of rows[i]!.gaps) {
        if (next.lo > g.hi) break;
        if (!next[side] || overlap(g,next) <= 0) continue;
        const distance = Math.max(0,next.lo-x,x-next.hi);
        if (distance < best) { best = distance; path[i] = next; }
        if (distance === 0) break;
      }
      const next = path[i]!;
      width = Math.min(width,overlap(g,next));
      x = Math.max(next.lo,Math.min(x,next.hi-width+1));
      g = next;
    }
  }
  function cut(row: Row, gap: Gap, x: number) {
    // The path may turn inside this gap. All its columns separate the same items.
    const left = (x-.5)*GRID;
    for (const p of row.points) if (p[axis] > left) p[axis] -= width*GRID;
    for (const t of row.targets) {
      t.lo -= Math.min(width,Math.max(0,t.lo-x));
      t.hi -= Math.min(width,Math.max(0,t.hi+1-x));
    }
    for (let i = row.gaps.length-1; i >= 0; i--) {
      const other = row.gaps[i]!;
      other.hi -= width;
      if (other === gap) break;
      other.lo -= width;
    }
  }
  for (const step of [-1,1]) {
    let x = column;
    for (let i = start+step; i >= 0 && i <= end; i += step) {
      const next = path[i]!;
      x = Math.max(next.lo,Math.min(x,next.hi-width+1));
      cut(rows[i]!,next,x);
    }
  }
  cut(rows[start]!,seed,column);
  return true;
}

interface Shape { a: Point; b: Point; margin: number; edges: boolean }
function compress(axis: 0 | 1, points: Point[], shapes: Shape[], regions: Shape[]) {
  const cross = axis === 0 ? 1 : 0;
  const walls: Wall[] = [], targets: Wall[] = [];
  for (const {a,b,margin,edges} of shapes) {
    const top = Math.floor((Math.min(a[cross],b[cross])-margin)/GRID);
    const bottom = Math.ceil((Math.max(a[cross],b[cross])+margin)/GRID);
    const lo = last(Math.min(a[axis],b[axis])-margin)+1, hi = first(Math.max(a[axis],b[axis])+margin)-1;
    // Only the two parallel edges of a frame block a seam. A pipe across
    // the seam needs room at both ends but may give up its middle.
    if (edges && a[axis] !== b[axis]) {
      walls.push({lo,hi:first(Math.min(a[axis],b[axis])+margin)-1,top,bottom},
        {lo:last(Math.max(a[axis],b[axis])-margin)+1,hi,top,bottom});
    } else walls.push({lo,hi,top,bottom});
  }
  for (const {a,b} of regions) {
    const lo = first(a[axis]), hi = last(b[axis]);
    if (lo <= hi) targets.push({lo,hi,top:Math.ceil(a[cross]/GRID),bottom:Math.floor(b[cross]/GRID)});
  }
  if (!targets.length || !walls.length) return;

  // First remove all straight seams in one sweep. Merge overlapping footprints
  // so that a column through several sections is removed only once.
  const strips: Span[] = [];
  targets.sort(byStart);
  for (const g of gaps(walls)) {
    if (!Number.isFinite(g.lo) || !Number.isFinite(g.hi)) continue;
    for (const t of targets) {
      if (t.lo > g.hi) break;
      if (overlap(g,t) <= 0) continue;
      const lo = Math.max(g.lo,t.lo), hi = Math.min(g.hi,t.hi), prior = strips.at(-1);
      if (prior && prior.hi+1 >= lo) prior.hi = Math.max(prior.hi,hi);
      else strips.push({lo,hi});
    }
  }
  if (strips.length) {
    const totals = [0];
    for (const strip of strips) totals.push(totals.at(-1)!+length(strip));
    function removed(x: number) {
      let lo = 0, hi = strips.length;
      while (lo < hi) {
        const mid = (lo+hi) >>> 1;
        if (strips[mid]!.hi < x) lo = mid+1; else hi = mid;
      }
      return totals[lo]! + (lo === strips.length ? 0 : Math.max(0,x-strips[lo]!.lo));
    }
    for (const p of points) p[axis] -= GRID*removed(Math.round(p[axis]/GRID));
    for (const w of [...walls,...targets]) { w.lo -= removed(w.lo); w.hi -= removed(w.hi+1); }
    if (targets.every(t => t.lo > t.hi)) return;
  }

  // Sweep along the drawing. The number of rows depends on the number of
  // edges, even if two groups are millions of page units apart.
  const starts = new Map<number,Wall[]>(), stops = new Map<number,Wall[]>();
  const events = new Set<number>();
  for (const w of walls) {
    if (!starts.has(w.top)) starts.set(w.top,[]);
    if (!stops.has(w.bottom+1)) stops.set(w.bottom+1,[]);
    starts.get(w.top)!.push(w); stops.get(w.bottom+1)!.push(w);
    events.add(w.top); events.add(w.bottom+1);
  }
  for (const t of targets) { events.add(t.top); events.add(t.bottom+1); }
  const active = new Set<Wall>(), rows: Row[] = [];
  const boundaries = [...events].sort((a,b) => a-b);
  const byRow = new Map<number,Row>();
  for (const y of boundaries) {
    for (const w of stops.get(y) ?? []) active.delete(w);
    for (const w of starts.get(y) ?? []) active.add(w);
    const row: Row = {gaps:gaps([...active]),points:[],targets:[]};
    for (const t of targets) if (t.top <= y && y <= t.bottom) row.targets.push({lo:t.lo,hi:t.hi});
    byRow.set(y,row);
    rows.push(row);
  }
  for (const p of points) {
    const y = Math.floor(p[cross]/GRID);
    let row = byRow.get(y);
    if (!row) {
      let lo = 0, hi = boundaries.length;
      while (lo+1 < hi) {
        const mid = (lo+hi) >>> 1;
        if (boundaries[mid]! <= y) lo = mid; else hi = mid;
      }
      row = rows[lo]!;
      byRow.set(y,row);
    }
    row.points.push(p);
  }
  while (carve(rows,axis)) { /* A cut consumes at least one target column. */ }
}

/** Offsets from the folded but still full-size drawing. The router supplies
 * the original obstacles. Only user bends and free ends need saved offsets. */
export function closeUp(view: Document, regions: readonly Rect[], names?: ReadonlyMap<string,string>): CloseUp {
  if (!regions.length) return {};
  // A single body or a run of touching bodies cannot be split by a seam.
  // Avoid routing all the automatic lines in that case.
  if (!view.junctions.length && !view.notes?.length &&
      view.parts.every((p,i) => !i || rectsOverlap(partBounds(view.parts[i-1]!,view),partBounds(p,view))) &&
      view.lines.every(l => !l.bends.length && "part" in l.from && "part" in l.to)) return {};
  const points: Point[] = [], shapes: Shape[] = [];
  function point(p: Vec): Point {
    const copy: Point = [...p];
    points.push(copy);
    return copy;
  }
  const box = (r: Rect,margin: number,edges = false): Shape =>
    ({a:point([r.x0,r.y0]),b:point([r.x1,r.y1]),margin,edges});
  const targets = regions.map(r => box(r,0));
  const anchors = new Map<string,Point>(), frames = new Map<string,Shape>();
  names ??= partNames(view,{fluids:BUILT_IN_FLUIDS,naming:NEW_DRAWING_NAMING});
  const labels = placeLabels(view,wantedNames(view,names,14));
  const text = new Map(labels.map(l => [l.part,l.box]));
  for (const part of view.parts) {
    const b = partBounds(part,view), t = text.get(part.id);
    anchors.set(part.id,point(part.at));
    shapes.push(box(t ? {x0:Math.min(b.x0,t.x0),x1:Math.max(b.x1,t.x1),
      y0:Math.min(b.y0,t.y0),y1:Math.max(b.y1,t.y1)} : b,15));
  }
  const outlines = new Set(view.sections?.filter(s => !s.collapsed).map(s => s.outline));
  for (const n of view.notes ?? []) {
    const frame = outlines.has(n.id) && n.kind === "rectangle";
    const shape = box(noteBounds(n),frame ? 5 : 15,frame);
    anchors.set(n.id,point(n.at));
    if (frame) frames.set(n.id,shape);
    shapes.push(shape);
  }
  function dot(at: Vec) {
    const a = point(at);
    shapes.push({a,b:a,margin:10,edges:false});
    return a;
  }
  for (const j of view.junctions) anchors.set(j.id,dot(j.at));
  const routes = view.lines.map(line => {
    const path = lineRoute(view,line).map(point);
    for (let i = 1; i < path.length; i++) shapes.push({a:path[i-1]!,b:path[i]!,margin:10,edges:true});
    return {line,bends:line.bends.map(dot),from:"point" in line.from && dot(line.from.point),to:"point" in line.to && dot(line.to.point)};
  });
  compress(0,points,shapes,targets);
  compress(1,points,shapes,targets);

  const at: Record<string,Vec> = {}, size: Record<string,Vec> = {}, bends: Record<string,Vec[]> = {};
  const from: Record<string,Vec> = {}, to: Record<string,Vec> = {};
  const moved = ([x,y]: Vec) => x !== 0 || y !== 0;
  function save(map: Record<string,Vec>,id: string,d: Vec) {
    const offset = snapPoint(d);
    if (moved(offset)) map[id] = offset;
  }
  for (const item of [...view.parts,...view.junctions,...view.notes ?? []]) save(at,item.id,sub(anchors.get(item.id)!,item.at));
  for (const n of view.notes ?? []) {
    const frame = frames.get(n.id);
    if (frame) save(size,n.id,sub(sub(frame.b,frame.a),[n.width,n.height]));
  }
  for (const r of routes) {
    const {id} = r.line, offsets = r.bends.map((p,i) => snapPoint(sub(p,r.line.bends[i]!)));
    if (offsets.some(moved)) bends[id] = offsets;
    if (r.from && "point" in r.line.from) save(from,id,sub(r.from,r.line.from.point));
    if (r.to && "point" in r.line.to) save(to,id,sub(r.to,r.line.to.point));
  }
  return Object.fromEntries(Object.entries({at,size,bends,from,to}).filter(([,map]) => Object.keys(map).length));
}
