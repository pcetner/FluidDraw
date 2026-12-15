import type { Document, End, Rect, StyleId, Vec } from "./model";
import { sameEnd } from "./connect";
import type { Names } from "./names";
import { partNames } from "./names";
import { drawingTextWidth } from "./notes";
import { nameSize, wantedNames } from "./labels";
import { drawingLabels } from "./capacity-labels";
import { grow, inRect, partBounds, rectOf, rectsOverlap, routeLength, same, sameRoute } from "./geometry";
import { lineRoute } from "./route";
import { shiftBox } from "./layout-groups";

export interface LayoutScore { overlaps: number; obstructions: number; crossings: number; bends: number; length: number }
const empty = (): LayoutScore => ({overlaps:0,obstructions:0,crossings:0,bends:0,length:0});
export const safeScore = (a: LayoutScore,b: LayoutScore) =>
  a.overlaps<=b.overlaps && a.obstructions<=b.obstructions && a.crossings<=b.crossings;
export function improves(a: LayoutScore,b: LayoutScore) {
  for (const key of ["overlaps","obstructions","crossings","bends","length"] as const) {
    if (Math.abs(a[key]-b[key])>1e-6) return a[key]<b[key];
  }
  return false;
}

interface Segment { box: Rect; horizontal: boolean; from?: End; to?: End }
interface Feature { box: Rect; body?: string; route?: readonly Vec[]; segments?: Segment[]; length?: number }
type Changes = Map<string,Feature>;

/** Index nearby features on the page. Very long pipes use a single overflow
 * list so the cost does not depend on the range of legal file coordinates. */
class Neighbors {
  private cells = new Map<string,Set<string>>();
  private wide = new Set<string>();
  constructor(private features: Changes) {}
  private cellsOf(b: Rect) {
    const left=Math.floor(b.x0/200), right=Math.floor(b.x1/200), top=Math.floor(b.y0/200), bottom=Math.floor(b.y1/200);
    if ((right-left+1)*(bottom-top+1)>64) return;
    const cells: string[] = [];
    for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) cells.push(x+","+y);
    return cells;
  }
  record(id: string,b: Rect,remove = false) {
    const cells = this.cellsOf(b);
    if (!cells) { if (remove) this.wide.delete(id); else this.wide.add(id); return; }
    for (const cell of cells) {
      if (remove) this.cells.get(cell)?.delete(id);
      else {
        if (!this.cells.has(cell)) this.cells.set(cell,new Set());
        this.cells.get(cell)!.add(id);
      }
    }
  }
  near(b: Rect): Iterable<string> {
    const cells = this.cellsOf(b);
    if (!cells) return this.features.keys();
    const near = new Set(this.wide);
    for (const cell of cells) for (const id of this.cells.get(cell) ?? []) near.add(id);
    return near;
  }
}

function pipe(doc: Document,i: number,route: readonly Vec[]): Feature {
  const l = doc.lines[i]!, segments: Segment[] = [];
  for (let j=1;j<route.length;j++) {
    const a = route[j-1]!, b = route[j]!;
    if (!same(a,b)) segments.push({box:rectOf([a,b]),horizontal:a[1]===b[1],
      from:j===1 ? l.from : undefined, to:j===route.length-1 ? l.to : undefined});
  }
  return {box:rectOf(route),route,segments,length:routeLength(route)};
}

const intersects = (a: Rect,b: Rect) => a.x0<b.x1 && b.x0<a.x1 && a.y0<b.y1 && b.y0<a.y1;
function pair(a: Feature,b: Feature,s: LayoutScore,by: number) {
  if (!rectsOverlap(a.box,b.box)) return;
  if (a.segments && b.segments) {
    for (const p of a.segments) for (const q of b.segments) {
      if (!rectsOverlap(p.box,q.box)) continue;
      if (p.horizontal!==q.horizontal && intersects(p.box,q.box)) s.crossings+=by;
      else if (p.horizontal===q.horizontal && (p.horizontal ? p.box.x0<q.box.x1 && q.box.x0<p.box.x1 :
        p.box.y0<q.box.y1 && q.box.y0<p.box.y1)) s.overlaps+=by;
      else {
        const joined = (e?: End) => e && (q.from && sameEnd(e,q.from) || q.to && sameEnd(e,q.to));
        if (!joined(p.from) && !joined(p.to)) s.overlaps+=by;
      }
    }
  } else if (a.route || b.route) {
    const [line,solid] = a.route ? [a,b] : [b,a];
    for (const p of line.segments!) {
      if (!intersects(p.box,solid.box)) continue;
      if (solid.body && (p.from && "part" in p.from && p.from.part===solid.body && inRect(line.route![0]!,grow(solid.box,-1e-7)) ||
          p.to && "part" in p.to && p.to.part===solid.body && inRect(line.route!.at(-1)!,grow(solid.box,-1e-7)))) continue;
      s.obstructions+=by;
    }
  } else if (intersects(a.box,b.box)) s.overlaps+=by;
}

/** Keep the contribution of every stationary pair. A trial only replaces
 * moved bodies, their names, and the pipes incident on the moving group. */
export class LayoutMeasurement {
  private features: Changes = new Map();
  private neighbors = new Neighbors(this.features);
  private names: ReadonlyMap<string,string>;
  private style: StyleId;
  score = empty();
  constructor(readonly doc: Document,names?: Names & {style?:StyleId}) {
    this.style = names?.style ?? "custom";
    this.names = names ? partNames(doc,names) : new Map(doc.parts.map(p => [p.id,p.name ?? p.id]));
    const insert = (id: string,f: Feature) => {
      for (const other of this.neighbors.near(f.box)) pair(f,this.features.get(other)!,this.score,1);
      this.features.set(id,f); this.neighbors.record(id,f.box);
    };
    for (const p of doc.parts) insert("body "+p.id,{box:partBounds(p,doc),body:p.id});
    for (const l of this.labels(doc)) insert("name "+l.part,{box:l.box});
    for (const [i,l] of doc.lines.entries()) {
      const f = pipe(doc,i,lineRoute(doc,l));
      insert("pipe "+i,f);
      this.score.bends += Math.max(0,f.route!.length-2);
      this.score.length += f.length!;
    }
  }
  private labels(doc: Document) {
    const size = nameSize(1);
    return drawingLabels(doc,wantedNames(doc,this.names,size,drawingTextWidth),this.style,size).filter(l => l.kind==="name");
  }
  route(i: number) { return this.features.get("pipe "+i)!.route!; }
  changes(ids: ReadonlySet<string>,by: Vec,routes: Map<number,readonly Vec[]>) {
    const changes: Changes = new Map();
    for (const id of ids) for (const key of ["body "+id,"name "+id]) {
      const f = this.features.get(key);
      if (f) changes.set(key,{...f,box:shiftBox(f.box,by)});
    }
    for (const [i,route] of routes) changes.set("pipe "+i,pipe(this.doc,i,route));
    return changes;
  }
  preview(changes: Changes): LayoutScore;
  preview(changes: Changes,protect: boolean): LayoutScore | undefined;
  preview(changes: Changes,protect = false) {
    const next = {...this.score}, seen: Changes = new Map(), placed = new Neighbors(seen);
    // A cleared collision elsewhere must not pay for running into a new
    // obstacle. Only intersecting neighbors need this per-pair comparison.
    const addPair = (id: string,a: Feature,key: string,b: Feature) => {
      if (!rectsOverlap(a.box,b.box)) return true;
      if (protect) {
        const oldA = this.features.get(id)!, oldB = this.features.get(key)!;
        if (a.body && b.body && !rectsOverlap(oldA.box,oldB.box)) return false;
        const was = empty(), now = empty();
        pair(oldA,oldB,was,1); pair(a,b,now,1);
        if (!safeScore(now,was)) return false;
        next.overlaps+=now.overlaps; next.obstructions+=now.obstructions; next.crossings+=now.crossings;
      } else pair(a,b,next,1);
      return true;
    };
    for (const [key,f] of changes) {
      const old = this.features.get(key)!;
      if (f.route) {
        next.length += f.length!-old.length!;
        next.bends += Math.max(0,f.route.length-2)-Math.max(0,old.route!.length-2);
      }
      for (const id of this.neighbors.near(old.box)) if (id!==key && !seen.has(id)) pair(old,this.features.get(id)!,next,-1);
      for (const id of this.neighbors.near(f.box)) if (!changes.has(id) && !addPair(key,f,id,this.features.get(id)!)) return;
      for (const id of placed.near(f.box)) if (!addPair(key,f,id,seen.get(id)!)) return;
      seen.set(key,f); placed.record(key,f.box);
    }
    return next;
  }
  commit(changes: Changes,score: LayoutScore) {
    for (const [key,f] of changes) {
      this.neighbors.record(key,this.features.get(key)!.box,true);
      this.features.set(key,f); this.neighbors.record(key,f.box);
    }
    this.score = score;
  }
  /** Include indirect effects when the router or label placer picked a
   * different path beside the move. Stationary pairs keep their scores. */
  renderedScore(doc: Document) {
    const changes: Changes = new Map();
    const box = (key: string,f: Feature) => {
      const b = this.features.get(key)!.box, r = f.box;
      if (b.x0!==r.x0 || b.x1!==r.x1 || b.y0!==r.y0 || b.y1!==r.y1) changes.set(key,f);
    };
    for (const p of doc.parts) box("body "+p.id,{box:partBounds(p,doc),body:p.id});
    for (const l of this.labels(doc)) box("name "+l.part,{box:l.box});
    for (const [i,l] of doc.lines.entries()) {
      const route = lineRoute(doc,l);
      if (!sameRoute(route,this.route(i))) changes.set("pipe "+i,pipe(doc,i,route));
    }
    return this.preview(changes);
  }
}

export function layoutMessage(before: LayoutScore,after: LayoutScore) {
  const details: string[] = [];
  for (const [key,noun] of [["overlaps","overlap"],["obstructions","obstruction"],["crossings","crossing"],["bends","bend"]] as const) {
    const n = before[key]-after[key];
    if (n>0) details.push(n+" "+noun+(n===1 ? "" : "s")+" removed");
  }
  const saved = before.length-after.length;
  if (saved>0 && saved>=before.length*.05) {
    const units = Number(saved.toFixed(6));
    details.push("pipe length decreased by "+units+(units===1 ? " unit" : " units"));
  }
  return "Tidied the layout."+(details.length ? " "+details.join(", ")+"." : "");
}
