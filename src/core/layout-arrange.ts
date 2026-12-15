import type { Document, Port, Vec } from "./model";
import type { Names } from "./names";
import { partNames } from "./names";
import { add, distance, rectOf, rotate, same, snapToGrid, sub } from "./geometry";
import { noteBounds } from "./notes";
import { corners, endpointId, layoutGroups, shiftBox } from "./layout-groups";
import { Site, layoutGraph, sizeSite } from "./layout-graph";
import { placeSites, shifted } from "./layout";
import { LayoutMeasurement, improves, safeScore } from "./layout-score";
import { MAX_COORDINATE } from "./file";

/** Replace a skid, a stack, or an annotated part with one site. External
 * links keep their real port offsets on the perimeter of that site. */
export function arrange(doc: Document,before: LayoutMeasurement,selected?: ReadonlySet<string>,names?: Names) {
  const groups = layoutGroups(doc), graph = layoutGraph(doc,selected), labels = names && partNames(doc,names);
  const original = new Map([...doc.parts,...doc.junctions,...doc.notes ?? []].map(p => [p.id,p.at]));
  const notes = new Map(doc.notes?.map(n => [n.id,n]));
  const sites = new Map<string,Site>(), representative = new Map<string,Site>(), origins = new Map<Site,Vec>();
  for (const s of graph.values()) {
    if (representative.has(s.id)) continue;
    const ids = groups.members.get(groups.root(s.id)) ?? [s.id];
    const members = ids.flatMap(id => graph.has(id) ? [graph.get(id)!] : []);
    const at = original.get(s.id) ?? s.fixed!;
    let block = s;
    if (ids.length>1) {
      block = new Site(s.id,members.some(m => m.fixed) ? at : undefined);
      const points: Vec[] = [];
      for (const m of members) {
        sizeSite(m,doc,labels?.get(m.id),m.part?.angle);
        points.push(...corners(shiftBox(m.box,sub(original.get(m.id)!,at))));
      }
      for (const id of ids) {
        const n = notes.get(id);
        if (n) points.push(...corners(noteBounds(n)).map(p => sub(p,at)));
      }
      block.body = block.box = rectOf(points);
    }
    origins.set(block,at); sites.set(block.id,block);
    for (const id of ids) representative.set(id,block);
  }
  const links = [...graph.values()].flatMap(s => s.outgoing);
  for (const block of sites.values()) { block.outgoing=[]; block.incoming=[]; }
  function port(s: Site,p?: Port): Port | undefined {
    const block = representative.get(s.id)!;
    if (block===s) return p;
    return {name:s.id,at:add(sub(original.get(s.id)!,origins.get(block)!),rotate(p?.at ?? [0,0],s.part?.angle ?? 0)),
      direction:rotate(p?.direction ?? [0,0],s.part?.angle ?? 0)};
  }
  for (const e of links) {
    const start = representative.get(e.start.id)!, end = representative.get(e.end.id)!;
    if (start===end) continue;
    const link = {start,end,outlet:port(e.start,e.outlet),inlet:port(e.end,e.inlet)};
    start.outgoing.push(link); end.incoming.push(link);
  }

  function apply() {
    const deltas = new Map<string,Vec>(), turned = new Set<string>();
    const move = <T extends {id: string; at: Vec}>(p: T) => {
      const block = representative.get(p.id);
      if (!block) return p;
      const by = sub(block.at,origins.get(block)!);
      if (same(by,[0,0])) return p;
      deltas.set(p.id,by);
      return {...p,at:shifted(p.at,by)};
    };
    const parts = doc.parts.map(p => {
      const block = representative.get(p.id)!, placed = move(p);
      if (!block.part || p.angle===block.angle) return placed;
      turned.add(p.id); return {...placed,angle:block.angle};
    });
    const junctions = doc.junctions.map(move), notes = doc.notes?.map(move);
    if (!deltas.size && !turned.size) return doc;
    const lines = doc.lines.map(l => {
      if (!l.bends.length) return l;
      const a = endpointId(l.from) ?? "", b = endpointId(l.to) ?? "", da = deltas.get(a), db = deltas.get(b);
      if (turned.has(a) || turned.has(b)) return {...l,bends:[]};
      if (!da && !db) return l;
      return {...l,bends:da && db && same(da,db) ? l.bends.map(p => shifted(p,da)) : []};
    });
    const valid = (p: Vec) => p.every(v => Math.abs(v)<=MAX_COORDINATE);
    if (![...parts,...junctions,...notes ?? []].every(p => valid(p.at)) || !lines.every(l => l.bends.every(valid))) return doc;
    return {...doc,parts,junctions,lines,...(notes && {notes})};
  }

  // Pack existing parallel runs as an alternative to the graph plan. Strips
  // sharing a row or column move together. Loose ends and selections pin it.
  function pack() {
    for (const s of sites.values()) {
      s.at=origins.get(s)!; if (s.part) sizeSite(s,doc,labels?.get(s.id),s.part.angle);
    }
    for (const axis of [0,1] as const) {
      const lo = axis===0 ? "x0" : "y0", hi = axis===0 ? "x1" : "y1";
      type Strip = {low:number; high:number; fixed:boolean; sites:Site[]};
      const spans: Strip[] = [...sites.values()].map(s => ({low:s.at[axis]+s.box[lo],high:s.at[axis]+s.box[hi],
        fixed:!!s.fixed,sites:[s]}));
      const strips: Strip[] = [];
      for (const s of spans.sort((a,b) => a.low-b.low)) {
        const last = strips.at(-1);
        if (!last || s.low>last.high) strips.push(s);
        else { last.high=Math.max(s.high,last.high); last.fixed ||= s.fixed; last.sites.push(...s.sites); }
      }
      const offsets = strips.map(() => 0);
      const anchors = strips.flatMap((s,i) => s.fixed ? [i] : []);
      if (!anchors.length) anchors.push(0);
      const spare = (i: number) => Math.max(0,snapToGrid(strips[i+1]!.low-strips[i]!.high-50));
      const packLeft = (first: number,last: number) => {
        for (let i=first+1;i<=last;i++) offsets[i] = offsets[i-1]!-spare(i-1);
      };
      const packRight = (first: number,last: number) => {
        for (let i=last-1;i>=first;i--) offsets[i] = offsets[i+1]!+spare(i);
      };
      packRight(0,anchors[0]!);
      packLeft(anchors.at(-1)!,strips.length-1);
      // Between fixed tracks, leave the excess in the widest existing aisle.
      // Equipment near each anchor stays on that side of the aisle.
      for (let k=1;k<anchors.length;k++) {
        const left=anchors[k-1]!, right=anchors[k]!;
        let aisle=left;
        for (let i=left+1;i<right;i++) if (spare(i)>spare(aisle)) aisle=i;
        packLeft(left,aisle); packRight(aisle+1,right);
      }
      for (const [i,s] of strips.entries()) {
        const by = offsets[i]!;
        if (Math.abs(by)>=20) for (const member of s.sites) member.at = shifted(member.at,axis===0 ? [by,0] : [0,by]);
      }
    }
    return apply();
  }

  let best = doc, score = before.score;
  function consider(plan: Document) {
    if (plan===doc) return;
    const next = before.renderedScore(plan);
    if (!safeScore(next,before.score)) return;
    const old = before.score, saved = old.length-next.length;
    if (next.overlaps===old.overlaps && next.obstructions===old.obstructions && next.crossings===old.crossings &&
        next.bends===old.bends && plan.parts.every((p,i) => p.angle===doc.parts[i]!.angle)) {
      const small = plan.parts.every((p,i) => distance(p.at,doc.parts[i]!.at)<20) &&
        plan.junctions.every((j,i) => distance(j.at,doc.junctions[i]!.at)<20);
      if (small || saved>0 && saved<20) return;
    }
    if (best===doc || improves(next,score)) { best=plan; score=next; }
  }
  placeSites(sites,doc,[],selected,labels);
  consider(apply());
  if (doc.lines.length) consider(pack());
  return {doc:best,score};
}
