// Merge two pipes that leave one junction along the same path. The junction moves to the place where the
// pipes separate, so the shared path is one pipe. Only pipes that already share a junction merge, so the
// connections of the drawing stay the same.
import { hasLineBetween, linesAt, sameEnd } from "./connect";
import { bendsOf, cleanUpJunctions, moveSegment, normalise, relax, replaceLine, withEnd, type CountedIds, type IdSource, type LineJoin, type Which } from "./edit";
import { GRID, distance, same, simplify } from "./geometry";
import { findJunction, findLine, isJunctionEnd, type Document, type End, type Line, type Vec } from "./model";
import { lineRoute } from "./route";
import { equalData } from "./json";
import { LINE_FIELDS } from "./part-types/fields";
import { splitValues } from "./values";

const other = (which: Which): Which => which === "from" ? "to" : "from";
const whichAt = (line: Line, end: End): Which => sameEnd(line.from,end) ? "from" : "to";
const toward = (a: Vec, b: Vec): Vec => [Math.sign(b[0]-a[0]),Math.sign(b[1]-a[1])];

/** Where the pipes were before the user moved one. An automatic pipe moves aside for another pipe, so its
 *  present route would never lie under the pipe that the user drags onto it. */
type Routes = Map<string,readonly Vec[]>;

/** The corners of a line, from the junction at `which` to its far end. */
function outward(doc: Document, line: Line, which: Which, routes: Routes): Vec[] {
  const route = simplify(routes.get(line.id) ?? lineRoute(doc,line));
  return which === "from" ? route : [...route].reverse();
}

const length = (points: readonly Vec[]) => points.slice(1).reduce((sum,p,i) => sum+distance(points[i]!,p),0);

/** The values that two pipes both have. The path that they shared gets them. A length or a measured value belongs to one pipe. */
function common(a: Line, b: Line): Pick<Line,"fluid" | typeof LINE_FIELDS[number]> {
  const first = splitValues(a)[1], second = splitValues(b)[1];
  return Object.fromEntries((["fluid",...LINE_FIELDS] as const).filter(key => first[key]?.length && equalData(first[key],second[key])).map(key => [key,first[key]]));
}

/** The path that two routes share from their common start. It has one point when they leave in different directions. */
function shared(a: readonly Vec[], b: readonly Vec[]): Vec[] {
  const path = [a[0]!];
  for (let i = 1, j = 1; i < a.length && j < b.length;) {
    const at = path.at(-1)!, p = a[i]!, q = b[j]!;
    if (!same(toward(at,p),toward(at,q))) break;
    const near = distance(at,p) <= distance(at,q) ? p : q;
    path.push(near);
    if (same(near,p)) i++;
    if (same(near,q)) j++;
  }
  return simplify(path);
}

/** The rest of a route after the shared path. */
function rest(route: readonly Vec[], path: readonly Vec[]): Vec[] {
  let left = length(path), i = 1;
  while (i < route.length && left >= distance(route[i-1]!,route[i]!)) { left -= distance(route[i-1]!,route[i]!); i++; }
  return [path.at(-1)!,...route.slice(i).filter((p,k) => k > 0 || !same(p,path.at(-1)!))];
}

function routed(line: Line, which: Which, outwardRoute: readonly Vec[], routes: Routes): Line {
  const route = which === "from" ? outwardRoute : [...outwardRoute].reverse();
  routes.set(line.id,route);
  return {...line,bends:bendsOf(route)};
}

function mergeAt(doc: Document, line: Line, which: Which, ids: IdSource, routes: Routes, joined?: (join: LineJoin) => void): Document | undefined {
  const start = line[which];
  if (!isJunctionEnd(start)) return;
  const at = linesAt(doc,start), route = outward(doc,line,which,routes);
  const join = (j: LineJoin) => {
    for (const l of [j.first,j.second,j.result]) if (l) routes.delete(l.id);
    joined?.(j);
  };
  // A line with both ends at one junction has no clear direction here.
  if (at.some(l => sameEnd(l.from,l.to))) return;
  let twin: Line | undefined, path: Vec[] = [];
  for (const l of at) {
    if (l.id === line.id) continue;
    const common = shared(route,outward(doc,l,whichAt(l,start),routes));
    if (length(common) > length(path)) { twin = l; path = common; }
  }
  if (!twin || path.length < 2) return;
  const twinWhich = whichAt(twin,start), twinRoute = outward(doc,twin,twinWhich,routes), place = path.at(-1)!;
  const farLine = line[other(which)], farTwin = twin[other(twinWhich)];
  const lineEnds = same(place,route.at(-1)!), twinEnds = same(place,twinRoute.at(-1)!);
  if (lineEnds || twinEnds) {
    // One pipe ends on the other. The longer one then starts at that end, which must be a junction.
    if (lineEnds && twinEnds) return;
    const [long,longWhich,longRoute,end] = lineEnds ? [twin,twinWhich,twinRoute,farLine] as const : [line,which,route,farTwin] as const;
    if (!isJunctionEnd(end) || sameEnd(long[other(longWhich)],end) || hasLineBetween(doc,end,long[other(longWhich)],long.id)) return;
    const next = replaceLine(doc,routed(withEnd(long,longWhich,end),longWhich,rest(longRoute,path),routes));
    return relax(cleanUpJunctions(next,[start.junction],join),[long.id]);
  }
  const others = at.filter(l => l.id !== line.id && l.id !== twin.id);
  let next = replaceLine(doc,routed(line,which,rest(route,path),routes));
  next = replaceLine(next,routed(twin,twinWhich,rest(twinRoute,path),routes));
  const only = others[0];
  if (others.length > 1) {
    // Other branches keep the junction. The shared path becomes a pipe of its own.
    const junction = ids("junction"), id = ids("line");
    next = {...next,junctions:[...next.junctions,{id:junction,at:place}],
      lines:[...next.lines.map(l => l.id === line.id ? withEnd(l,which,{junction}) : l.id === twin.id ? withEnd(l,twinWhich,{junction}) : l),
        {id,from:start,to:{junction},bends:bendsOf(path),...common(line,twin)}]};
    return relax(next,[line.id,twin.id,id]);
  }
  if (only) {
    const w = whichAt(only,start), back = outward(doc,only,w,routes);
    if (same(toward(back[0]!,back[1]!),toward(path[0]!,path[1]!))) return;
    next = replaceLine(next,routed(only,w,simplify([...[...path].reverse(),...back.slice(1)]),routes));
  }
  next = {...next,junctions:next.junctions.map(j => j.id === start.junction ? {...j,at:place} : j)};
  if (!only) next = cleanUpJunctions(next,[start.junction],join);
  return relax(next,[line.id,twin.id,...(only ? [only.id] : [])]);
}

/** Merge a pipe with each pipe that it runs along from a common junction. Returns the same document if there is none. */
export function mergeShared(doc: Document, lineId: string, ids: IdSource, joined?: (join: LineJoin) => void, routes: Routes = new Map()): Document {
  let next = doc;
  for (let step = 0; step < 20; step++) {
    const line = findLine(next,lineId);
    const merged = line && (mergeAt(next,line,"from",ids,routes,joined) ?? mergeAt(next,line,"to",ids,routes,joined));
    if (!merged) break;
    next = merged;
  }
  return next === doc ? doc : normalise(next);
}

/** Move a segment of a pipe, and merge the pipe with the pipe that it then lies on. Undefined if it lies on none.
 *  `seen` is the drawing whose routes the other pipes have. */
export function mergeMoved(doc: Document, lineId: string, segment: number, offset: number, ids: IdSource, joined?: (join: LineJoin) => void, seen = doc): Document | undefined {
  const moved = moveSegment(doc,lineId,segment,offset);
  const routes: Routes = new Map(seen.lines.filter(l => l.id !== lineId).map(l => [l.id,lineRoute(seen,l)]));
  const own = findLine(doc,lineId);
  if (moved === doc && own) routes.set(lineId,lineRoute(doc,own));
  const merged = mergeShared(moved,lineId,ids,joined,routes);
  return merged === moved ? undefined : merged;
}

interface Neighbor { segment: number; offset: number }
/** Segments of a pipe that run beside a pipe from the same junction, and how far each must move to lie on it. */
export function besides(doc: Document, lineId: string, reach: number, only?: string): Neighbor[] {
  const line = findLine(doc,lineId), out: Neighbor[] = [];
  if (!line) return out;
  const route = lineRoute(doc,line);
  for (const end of [line.from,line.to]) if (isJunctionEnd(end) && findJunction(doc,end.junction)) for (const l of linesAt(doc,end)) {
    if (l.id === lineId || only && l.id !== only) continue;
    const beside = lineRoute(doc,l);
    for (let i = 1; i < route.length; i++) for (let j = 1; j < beside.length; j++) {
      const [a,b] = [route[i-1]!,route[i]!], [c,d] = [beside[j-1]!,beside[j]!], k = a[1] === b[1] ? 0 : 1;
      if (same(a,b) || same(c,d) || (c[1] === d[1] ? 0 : 1) !== k) continue;
      const offset = c[1-k]!-a[1-k]!;
      const overlap = Math.min(Math.max(a[k]!,b[k]!),Math.max(c[k]!,d[k]!))-Math.max(Math.min(a[k]!,b[k]!),Math.min(c[k]!,d[k]!));
      if (overlap > 0 && Math.abs(offset) <= reach) out.push({segment:i-1,offset});
    }
  }
  return out.sort((a,b) => Math.abs(a.offset)-Math.abs(b.offset));
}

/** The new drawing, the pipes that became one line, and the source of IDs after the change. */
export interface MergePlan { readonly doc: Document; readonly joins: readonly LineJoin[]; readonly ids: CountedIds }

/** Merge a pipe with a pipe close beside it. Undefined if there is nothing to merge.
 *  Either pipe can move onto the other one. The result with the fewest corners, then the shortest pipes, is used. */
export function mergeBeside(doc: Document, lineId: string, ids: () => CountedIds): MergePlan | undefined {
  const line = findLine(doc,lineId);
  if (!line) return undefined;
  const near = [line,...[line.from,line.to].filter(isJunctionEnd).flatMap(end => linesAt(doc,end))];
  let best: MergePlan & { cost: number } | undefined;
  for (const id of new Set(near.map(l => l.id))) {
    const only = id === lineId ? undefined : lineId;
    // An automatic pipe that moved aside for this one can also go back to its straight route.
    const without = {...doc,lines:doc.lines.filter(l => l.id !== id)};
    for (const {segment,offset} of [{segment:0,offset:0},...besides(doc,id,3*GRID,only)]) for (const seen of [doc,without]) {
      if (only && !offset) continue;
      const source = ids(), joins: LineJoin[] = [], merged = mergeMoved(doc,id,segment,offset,source,j => joins.push(j),seen);
      if (!merged) continue;
      const cost = merged.lines.reduce((sum,l) => { const r = lineRoute(merged,l); return sum+r.length*1000+length(r); },0);
      if (!best || cost < best.cost) best = {doc:merged,joins,ids:source,cost};
    }
  }
  return best;
}
