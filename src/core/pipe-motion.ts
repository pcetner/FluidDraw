// The move of a pipe from one route to another. Both lists of points have the same length, and a straight
// way between each pair of points keeps the pipe in one piece with square corners.
import { add, distance, rotate, same, scale, sub } from "./geometry";
import type { Vec } from "./model";

export interface PipeMotion { readonly from: Vec[]; readonly to: Vec[] }

/** Pairs of corners, in order. One corner can have several partners when the routes have different numbers of corners. */
function corners(a: readonly Vec[], b: readonly Vec[]): [number,number][] {
  const n = a.length, m = b.length, cost: number[][] = [], back: number[][] = [];
  const flat = (r: readonly Vec[], i: number) => r[i]![1] === r[i+1]![1];
  for (let i = 0; i < n; i++) {
    cost.push([]); back.push([]);
    for (let j = 0; j < m; j++) {
      const ways = [
        i && j ? cost[i-1]![j-1]!+(flat(a,i-1) === flat(b,j-1) ? 0 : 1e4) : Infinity,
        i ? cost[i-1]![j]!+10 : Infinity,
        j ? cost[i]![j-1]!+10 : Infinity,
      ];
      const best = i || j ? ways.indexOf(Math.min(...ways)) : 0;
      cost[i]![j] = (i || j ? ways[best]! : 0)+distance(a[i]!,b[j]!);
      back[i]![j] = best;
    }
  }
  const out: [number,number][] = [];
  for (let i = n-1, j = m-1;;) {
    out.push([i,j]);
    if (!i && !j) return out.reverse();
    const way = back[i]![j]!;
    if (way !== 2) i--;
    if (way !== 1) j--;
  }
}

/** Where a point of a drawn pipe lies: the segment of the route, the part of that segment, and the distance beside it. */
interface Spot { segment: number; along: number; beside: number }

/** The points of a drawn pipe that are not corners of its route: the arcs where it crosses other pipes. */
function arcs(route: readonly Vec[], drawn: readonly Vec[]): Spot[] {
  const out: Spot[] = [];
  let segment = 0;
  for (const p of drawn) {
    while (segment < route.length-2 && same(p,route[segment+1]!)) segment++;
    if (route.some(c => same(c,p))) continue;
    const a = route[segment]!, d = sub(route[segment+1]!,a), length = distance([0,0],d);
    if (!length) continue;
    const u = scale(d,1/length), v = sub(p,a);
    out.push({segment,along:(v[0]*u[0]+v[1]*u[1])/length,beside:v[1]*u[0]-v[0]*u[1]});
  }
  return out;
}

/** One list per bridge. A bridge starts and ends on the straight line between two corners. */
function bridges(spots: readonly Spot[], segment: number): Spot[][] {
  const out: Spot[][] = [];
  let open: Spot[] | undefined;
  for (const s of spots) if (s.segment === segment) {
    if (open) open.push(s); else out.push(open = [s]);
    if (open.length > 1 && Math.abs(s.beside) < 1e-6) open = undefined;
  }
  return out;
}

/** Pair the bridges of two segments in order. A bridge without a partner is flat on the other segment. */
function pairBridges(before: Spot[][], after: Spot[][]): [Spot,Spot][] {
  const turned = before.length > after.length, few = turned ? after : before, many = turned ? before : after;
  const middle = (b: Spot[]) => (b[0]!.along+b.at(-1)!.along)/2;
  const partner = new Map<number,Spot[]>();
  let first = 0;
  few.forEach((b,i) => {
    let best = first;
    for (let k = first; k <= many.length-few.length+i; k++) if (Math.abs(middle(many[k]!)-middle(b)) < Math.abs(middle(many[best]!)-middle(b))) best = k;
    partner.set(best,b);
    first = best+1;
  });
  const out: [Spot,Spot][] = [];
  let low = 0;
  many.forEach((b,k) => {
    const other = partner.get(k);
    let high = 1;
    for (let q = k+1; q < many.length; q++) if (partner.has(q)) { high = partner.get(q)![0]!.along; break; }
    for (let i = 0; i < Math.max(b.length,other?.length ?? 0); i++) {
      const p = b[Math.min(i,b.length-1)]!;
      const q = other ? other[Math.min(i,other.length-1)]! : {...p,along:Math.max(low,Math.min(high,p.along)),beside:0};
      out.push(turned ? [p,q] : [q,p]);
    }
    if (other) low = other.at(-1)!.along;
  });
  return out;
}

export function pipeMotion(oldRoute: readonly Vec[], oldDrawn: readonly Vec[], newRoute: readonly Vec[], newDrawn: readonly Vec[]): PipeMotion {
  const pairs = corners(oldRoute,newRoute), from: Vec[] = [], to: Vec[] = [];
  const before = arcs(oldRoute,oldDrawn), after = arcs(newRoute,newDrawn);
  const place = (a: Vec, b: Vec, along: number, beside: number): Vec => {
    const d = sub(b,a), length = distance(a,b), p = add(a,scale(d,along));
    return length && beside ? add(p,rotate(scale(d,beside/length),90)) : p;
  };
  for (const [k,[i,j]] of pairs.entries()) {
    const a = oldRoute[i]!, b = newRoute[j]!;
    from.push(a); to.push(b);
    const next = pairs[k+1];
    if (!next) break;
    const c = oldRoute[next[0]]!, d = newRoute[next[1]]!;
    // A bridge that stays moves along the pipe. Another one grows out of the pipe, or goes back into it.
    for (const [old,now] of pairBridges(next[0] > i ? bridges(before,i) : [],next[1] > j ? bridges(after,j) : [])) {
      from.push(place(a,c,old.along,old.beside)); to.push(place(b,d,now.along,now.beside));
    }
  }
  return {from,to};
}
