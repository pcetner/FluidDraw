import { portIsFree } from "./connect";
import { optionalGaugePort } from "./part-types/last-chance-filter";
import { isLiquidPump } from "./part-types/pump";
import type { Angle, Document, End, Part, Port, Rect, Vec } from "./model";
import { builtInType } from "./model";
import { partType } from "./parts";
import { ANGLES, partBounds, rotate, same } from "./geometry";
import { estimateWidth } from "./labels";

const origin: Vec = [0, 0];
const pointBox: Rect = {x0:0, y0:0, x1:0, y1:0};

/** A physical pipe, or the continuation between named off-page connectors. */
export interface Link {
  start: Site;
  end: Site;
  outlet?: Port;
  inlet?: Port;
  feedback?: boolean;
}

/** Temporary layout data. Ports and the clearance box are relative to the part origin. */
export class Site {
  incoming: Link[] = [];
  outgoing: Link[] = [];
  type?: string;
  ports: readonly Port[] = [];
  instrument = false;
  angle: Angle = 0;
  column = 0;
  row = 0;
  returning = false;
  box = pointBox;
  body = pointBox;
  at: Vec = origin;
  constructor(readonly id: string, readonly fixed?: Vec, readonly part?: Part) {}
}

const sourceOrder = (s: Site) => s.type === "tank" ? 0 : isLiquidPump(s.type) ? 1 : s.type === "off-page-connector" ? 2 : 3;

function portFlow(site: Site, port?: Port) {
  if (site.instrument) return -8;
  if (!port) return 0;
  if (/(^|-)out$/i.test(port.name)) return 4;
  if (/(^|-)in$/i.test(port.name)) return -4;
  if (site.type === "tank") return 3*port.direction[0];
  return port.name === "b" ? 2 : port.name === "a" ? -2 : 0;
}

function connect(link: Link) {
  link.start.outgoing.push(link);
  link.end.incoming.push(link);
}

/** File endpoint order carries no flow information across a series of tees.
 * Follow the nearest known supply, or work back from the known outlets. */
function connectHeaders(edges: Link[]) {
  const neighbors = new Map<Site,Site[]>();
  for (const {start,end} of edges) for (const [a,b] of [[start,end],[end,start]] as const) {
    const list = neighbors.get(a) ?? [];
    list.push(b);
    neighbors.set(a,list);
  }
  function distances(seed: (s: Site) => boolean) {
    const queue = [...neighbors.keys()].filter(seed);
    const depth = new Map(queue.map(s => [s,0]));
    for (const s of queue) for (const next of neighbors.get(s)!) if (!depth.has(next)) {
      depth.set(next,depth.get(s)!+1);
      queue.push(next);
    }
    return depth;
  }
  const supply = distances(s => s.incoming.length > 0);
  const outlet = distances(s => s.outgoing.some(e => !e.end.instrument));
  for (const edge of edges) {
    const {start,end} = edge;
    const a = supply.get(start), b = supply.get(end);
    const reverse = a !== b ? a! > b! : (outlet.get(start) ?? 0) < (outlet.get(end) ?? 0);
    connect(reverse ? {start:end,end:start} : edge);
  }
}

export function layoutGraph(doc: Document, selected?: ReadonlySet<string>) {
  const sites = new Map<string, Site>();
  const connectors = new Map<string, Site[]>();
  for (const p of doc.parts) {
    const site = new Site(p.id, selected && !selected.has(p.id) ? p.at : undefined, p);
    const type = partType(p, doc);
    site.type = builtInType(p.type, doc);
    // An open tap for a gauge does not make a part in a pipe a branch.
    site.ports = type.ports.filter(port => !optionalGaugePort(site.type, port.name) || !portIsFree(doc, p.id, port.name));
    site.instrument = type.group === "instruments" && type.ports.length === 1;
    if (site.type === "off-page-connector" && p.connectorName) {
      const group = connectors.get(p.connectorName) ?? [];
      group.push(site);
      connectors.set(p.connectorName, group);
    }
    sites.set(p.id, site);
  }
  for (const j of doc.junctions) sites.set(j.id, new Site(j.id, selected ? j.at : undefined));
  function endpoint(end: End, key: string): Site | undefined {
    if ("part" in end) return sites.get(end.part);
    if ("junction" in end) return sites.get(end.junction);
    // Each loose end has its own identity, including coincident ends.
    const site = new Site(key, end.point);
    sites.set(key, site);
    return site;
  }
  const headers: Link[] = [];
  for (const l of doc.lines) {
    const a = endpoint(l.from, l.id + ":from"), b = endpoint(l.to, l.id + ":to");
    if (!a || !b) continue;
    const port = (site: Site, end: End) => "part" in end ? site.ports.find(p => p.name === end.port) : undefined;
    const ap = port(a,l.from), bp = port(b,l.to);
    if ("junction" in l.from && "junction" in l.to) headers.push({start:a,end:b});
    else if (portFlow(a, ap) >= portFlow(b, bp)) connect({start:a, end:b, outlet:ap, inlet:bp});
    else connect({start:b, end:a, outlet:bp, inlet:ap});
  }
  connectHeaders(headers);
  for (const group of connectors.values()) {
    const last = group.find(s => s.incoming.length) ?? group[0]!;
    for (const other of group) if (other !== last) {
      if (other.incoming.length && !other.outgoing.length) connect({start:other, end:last});
      else connect({start:last, end:other});
    }
  }
  return sites;
}

export function systems(sites: Iterable<Site>): Site[][] {
  const seen = new Set<Site>(), result: Site[][] = [];
  for (const site of sites) {
    if (seen.has(site)) continue;
    const group = [site];
    seen.add(site);
    for (const s of group) {
      for (const next of [...s.incoming.map(e => e.start), ...s.outgoing.map(e => e.end)]) {
        if (!seen.has(next)) { seen.add(next); group.push(next); }
      }
    }
    result.push(group);
  }
  return result;
}

/** Break cycles at their source, then rank each site after its most distant predecessor. */
function flowOrder(group: Site[]) {
  const seeds = [...group].sort((a,b) => Number(!!a.incoming.length) - Number(!!b.incoming.length)
    || sourceOrder(a) - sourceOrder(b));
  const visited = new Set<Site>(), active = new Set<Site>(), order: Site[] = [];
  for (const seed of seeds) {
    if (visited.has(seed)) continue;
    const stack = [{site:seed, next:0}];
    visited.add(seed);
    active.add(seed);
    while (stack.length) {
      const top = stack[stack.length-1]!, edge = top.site.outgoing[top.next++];
      if (!edge) {
        order.push(top.site);
        active.delete(top.site);
        stack.pop();
      } else if (active.has(edge.end)) edge.feedback = true;
      else if (!visited.has(edge.end)) {
        visited.add(edge.end);
        active.add(edge.end);
        stack.push({site:edge.end, next:0});
      }
    }
  }
  order.reverse();
  for (const s of order) for (const link of s.outgoing) {
    if (!link.feedback) link.end.column = Math.max(link.end.column, s.column+1);
  }
  return order;
}

/** Put the longest remaining run in the first lane with room for it. */
export function runs(group: Site[]) {
  const order = flowOrder(group);
  const remaining = new Set(order.filter(s => !instrumentTap(s)));
  const lanes: {first:number; last:number}[][] = [];
  while (remaining.size) {
    const length = new Map<Site, number>(), next = new Map<Site, Site>();
    let start: Site | undefined, longest = 0;
    for (let i = order.length-1; i >= 0; i--) {
      const site = order[i]!;
      if (!remaining.has(site)) continue;
      let n = 1;
      for (const edge of site.outgoing) {
        const tail = edge.feedback ? 0 : length.get(edge.end) ?? 0;
        if (tail+1 > n) { n = tail+1; next.set(site, edge.end); }
      }
      length.set(site, n);
      if (n >= longest) { start = site; longest = n; }
    }
    const run: Site[] = [];
    for (let s = start; s; s = next.get(s)) { remaining.delete(s); run.push(s); }
    const first = run[0]!.column, last = run[run.length-1]!.column;
    let row = lanes.findIndex(lane => lane.every(span => first > span.last || last < span.first));
    if (row < 0) { row = lanes.length; lanes.push([]); }
    lanes[row]!.push({first,last});
    for (const site of run) site.row = row;
    // Distribute a short bypass across the distance between its tees.
    const inlet = run[0]!.incoming.find(e => !e.feedback && !remaining.has(e.start));
    const outlet = run[run.length-1]!.outgoing.find(e => !e.feedback && !remaining.has(e.end));
    if (row && inlet && outlet && outlet.end.column - inlet.start.column > run.length) {
      run.forEach((s,i) => { s.column = inlet.start.column +
        Math.round((outlet.end.column-inlet.start.column)*(i+1)/(run.length+1)); });
    }
  }
  // Split a manifold on both sides of its through pipe. Where the return
  // goes straight to the bottom tank port, leave that side clear.
  const below = group.some(s => s.outgoing.some(e => e.feedback && e.end.type === "tank" &&
    e.inlet && rotate(e.inlet.direction,e.end.part!.angle)[1] > 0));
  const lane = (r: number) => (r%2 ? 1 : -1) * Math.ceil(r/2) * (below ? -1 : 1);
  const top = Math.min(0,...lanes.map((_,i) => lane(i)));
  for (const s of order) s.row = lane(s.row)-top;
  // Fold the tail of a cycle under the supply. Stop at a split or merge so
  // parallel branches keep their common inlet and outlet columns.
  let bottom = lanes.length;
  for (const s of order) for (const edge of s.outgoing) {
    if (!edge.feedback || s.fixed || s.incoming.length > 1 || s.returning || s.column <= edge.end.column) continue;
    const tail = [s], middle = (s.column + edge.end.column) / 2;
    let current = s;
    while (current.incoming.length === 1) {
      const prior = current.incoming[0]!.start;
      if (prior.column <= middle || prior.column >= current.column || prior.incoming.length > 1 || prior.outgoing.length !== 1 || prior.returning || prior.fixed) break;
      tail.push(prior);
      current = prior;
    }
    const fold = current.column;
    for (const site of tail) {
      site.column = Math.max(edge.end.column, 2*fold-1-site.column);
      site.row = bottom;
      site.returning = true;
    }
    bottom++;
  }
  return order;
}

export function instrumentTap(s: Site): Link | undefined {
  if (!s.instrument || s.outgoing.length) return;
  return s.incoming.find(e => e.start.type === "tank") ?? s.incoming.find(e => !e.start.instrument);
}

/** Return from one side of a multi-port vessel or heat exchanger. */
export function sideReturn(s: Site) {
  if (!s.returning) return;
  const edge = s.incoming.find(e => !e.feedback && e.start.ports.length > 2 && e.outlet && e.inlet);
  if (!edge?.outlet) return;
  const dx = rotate(edge.outlet.direction,edge.start.part!.angle)[0];
  if (dx) return {edge, dx};
}

export function sizeSite(site: Site, doc: Document, name?: string, angle?: Angle) {
  const p = site.part;
  if (!p) return;
  site.angle = p.angle;
  if (!site.fixed && site.type !== "tank" && site.ports.length <= 2) {
    const incoming = site.incoming.find(l => l.inlet)?.inlet;
    const outgoing = site.outgoing.find(l => l.outlet)?.outlet;
    const port = site.instrument ? site.ports[0] : outgoing ?? incoming;
    if (port) {
      const sign = sideReturn(site)?.dx ?? (site.returning ? -1 : 1);
      const dir: Vec = site.instrument ? [0,1] : [port === outgoing ? sign : -sign, 0];
      site.angle = ANGLES.find(a => same(rotate(port.direction, a), dir)) ?? p.angle;
    }
  }
  if (angle !== undefined) site.angle = angle;
  const body = partBounds({...p, angle:site.angle, at:origin}, doc);
  site.body = body;
  const width = estimateWidth(name ?? p.name ?? "WXXX-001",14), center = (body.x1+body.x0)/2;
  site.box = {x0:Math.min(body.x0, center-width/2), x1:Math.max(body.x1, center+width/2),
    y0:body.y0-22, y1:body.y1+22};
  for (const port of site.ports) {
    const [dx] = rotate(port.direction,site.angle), [px] = rotate(port.at,site.angle);
    if (dx < 0) site.box = {...site.box,x0:Math.min(site.box.x0,px-20)};
    if (dx > 0) site.box = {...site.box,x1:Math.max(site.box.x1,px+20)};
  }
}
