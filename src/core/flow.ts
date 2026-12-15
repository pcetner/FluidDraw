import { expanded } from "./child-path";
import { hasChildren, isUse, parentEnds } from "./child-geometry";
import { linesAt, sameEnd } from "./connect";
import { connectorKey, endpointKey, Groups, portKey } from "./export/network";
import { drawingPrefix } from "./export/drawing";
import type { Schematic } from "./file";
import { builtInType, childLink, type Document, type End, type Line } from "./model";
import { sharedPorts } from "./names";
import { isLiquidPump } from "./part-types/pump";
import { connectorPartners } from "./part-settings";
import { partType } from "./parts";

const oneWay = new Set(["check-valve","pressure-reducing-valve","relief-valve"]);
const openFittings = new Set(["qd-coupling","muffler"]);
const passLimit = 32;
const zero = 1, positive = 2, negative = 4, ambiguous = zero | positive | negative;

export type FlowDirection = "forward" | "backward" | "none" | "uncertain";
export type PortFlow = "in" | "out" | "none" | "uncertain";
export interface FlowResult {
  readonly lines: Readonly<Record<string, FlowDirection>>;
  readonly parts: Readonly<Record<string, Readonly<Record<string, PortFlow>>>>;
}

interface Reading { sum: number; mask: number; shared?: boolean }
interface Tap { reading: Reading; sign: number }
interface Link {
  id: string;
  kind: "line" | "pump" | "valve";
  /** A narrow path. The pressure behind it stays low. */
  narrow?: boolean;
  taps: Tap[];
}
interface Branch extends Link { from: string; to: string }
interface Edge extends Link { a: number; b: number; weight: number; g: number; active: boolean; mask: number }
interface Circuit { fixed: number[]; edges: Edge[]; ports: Set<Reading> }

// An avalanche after the string hash separates consecutive line identifiers.
function weight(id: string) {
  let h = 2166136261;
  for (let i=0; i<id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ h >>> 16, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return 10 ** (((h ^ h >>> 16) >>> 0) / 0xffffffff - 0.5);
}

function network(file: Schematic, state: string) {
  const settings = {...file.states[0]!.set, ...file.states.find(s=>s.id===state)?.set};
  const readings = new Map<string, Map<string, Reading>>();
  const taps = new Map<string, Tap[]>();
  function partReadings(id: string, ports: readonly string[]) {
    const values = new Map<string,Reading>(ports.map(name=>[name,{sum:0,mask:0}]));
    readings.set(id,values);
    return values;
  }
  function tap(id: string, reading: Reading, sign: number) {
    let list = taps.get(id);
    if (!list) taps.set(id,list=[]);
    list.push({reading,sign});
  }
  // Keep the external port readings of each child block as well as its internal lines.
  function blocks(prefix: string, local: Schematic) {
    for (const p of local.doc.parts.filter(isUse)) {
      const child=p[childLink].copy.doc, ports=parentEnds(child);
      if (ports.length<2) continue;
      const id=prefix+p.id, values=partReadings(id,ports.map(port=>port.id));
      for (const port of ports) {
        const end={part:p.id,port:port.id}, value=values.get(port.id)!;
        const outside=linesAt(local.doc,end);
        if (outside.length) {
          for (const l of outside) tap(prefix+l.id,value,sameEnd(l.from,end) ? -1 : 1);
        } else if (port.line) {
          tap(id+"/"+port.line,value,port.which==="from" ? 1 : -1);
        } else {
          const connector=child.parts.find(part=>part.id===port.connector)!;
          const group=[connector,...connectorPartners(child,connector)];
          let open=0;
          for (const member of group) {
            const inside={part:member.id,port:"port"};
            for (const l of linesAt(child,inside)) tap(id+"/"+l.id,value,sameEnd(l.from,inside) ? 1 : -1);
            if (!member.parentPort) continue;
            const other={part:p.id,port:member.parentPort.id}, attached=linesAt(local.doc,other);
            if (!attached.length) open++;
            for (const l of attached) tap(prefix+l.id,value,sameEnd(l.from,other) ? 1 : -1);
          }
          value.shared=open>1;
        }
      }
    }
  }
  blocks("",file);
  const graph = hasChildren(file.doc) ? expanded(file.doc,state,settings,undefined,
    {keepConnectors:true,topologyOnly:true,onChild:blocks}) : {doc:file.doc,positions:settings};
  const {doc, positions} = graph, groups = new Groups(), fixed = new Map<string,number>();
  const incident = new Map<string, {line: Line; sign: number}[]>();
  const branches: Branch[] = [];
  for (const line of doc.lines) {
    const ends = (["from","to"] as const).map(side=>{
      const end = line[side], key = endpointKey(end,line.id,side);
      if ("point" in end) fixed.set(key,end.use === "supply" ? 5 : 0);
      if ("part" in end) {
        let list = incident.get(key);
        if (!list) incident.set(key,list=[]);
        list.push({line,sign:side === "from" ? -1 : 1});
      }
      return key;
    });
    branches.push({id:line.id,kind:"line",from:ends[0]!,to:ends[1]!,taps:[]});
  }
  const connectors = new Map<string, {port:string; open:boolean}[]>();
  for (const part of doc.parts) {
    const type = partType(part,doc), builtin = builtInType(part.type,doc) ?? "";
    const pos = type.positions?.find(p=>p.id===positions[part.id]) ?? type.positions?.[0];
    const ports = type.ports.map(p=>p.name), key = (port:string)=>portKey(part.id,port);
    const posPaths = pos?.paths;
    const values = ports.length>1 ? partReadings(part.id,ports) : undefined;
    for (const port of ports) {
      const value = values?.get(port);
      if (value) for (const {line,sign} of incident.get(key(port)) ?? []) tap(line.id,value,sign);
    }
    if (pos?.role === "stop") continue;
    if (builtin === "tank") {
      for (const port of ports) fixed.set(key(port),1);
      if (part.tank?.holdsLiquid !== false) for (const port of ports.slice(1)) groups.join(key(ports[0]!),key(port));
      continue;
    }
    if (builtin === "off-page-connector") {
      const port = key("port");
      const externallyJoined = part.parentPort && incident.get(port)?.some(i=>drawingPrefix(i.line.id)!==drawingPrefix(part.id));
      if (part.parentPort && !externallyJoined) fixed.set(port,0);
      if (part.connectorName) {
        const group = connectorKey(part);
        let list = connectors.get(group);
        if (!list) connectors.set(group,list=[]);
        list.push({port,open:!externallyJoined});
      } else if (!externallyJoined) fixed.set(port,0);
      continue;
    }
    const vent = type.group === "valves" || openFittings.has(builtin);
    if (isLiquidPump(builtin) || oneWay.has(builtin)) {
      if (posPaths && !posPaths.some(path=>path.includes("in") && path.includes("out"))) continue;
      const branch: Branch = {id:part.id,kind:isLiquidPump(builtin) ? "pump" : "valve",from:key("in"),to:key("out"),taps:[]};
      for (const port of ["in","out"]) if (vent && !incident.has(key(port))) {
        fixed.set(key(port),0);
        branch.taps.push({reading:values!.get(port)!,sign:port === "in" ? 1 : -1});
      }
      branches.push(branch);
      // A running pump uses up the compressed air that drives it.
      if (builtin === "aodd-pump") fixed.set(key("air"),0);
      continue;
    }
    if (builtin === "muffler") fixed.set(key(ports[0]!),0);
    if (builtin === "reverse-osmosis-unit") {
      // Water only leaves through these two ports. Each is throttled, so units can share one drain pipe.
      for (const port of ["Reject","Flush"]) branches.push({id:part.id+" "+port,kind:"valve",narrow:true,from:key("RO in"),to:key(port),taps:[]});
      groups.join(key("RO in"),key("RO out"));
      continue;
    }
    for (const path of posPaths ?? type.paths ?? [ports.length ? sharedPorts(type,ports[0]!) : []]) {
      if (path.length<2) continue;
      const first = key(path[0]!);
      for (const port of path.slice(1)) groups.join(first,key(port));
      if (!vent) continue;
      const free = path.filter(port=>!incident.has(key(port)));
      if (free.length===path.length) continue;
      for (const port of free) {
        fixed.set(key(port),0);
        const value: Reading = values!.get(port)!;
        value.shared = free.length>1;
        for (const peer of path) for (const {line,sign} of incident.get(key(peer)) ?? []) tap(line.id,value,-sign);
      }
    }
  }
  for (const group of connectors.values()) {
    const first = group[0]!;
    for (const other of group.slice(1)) groups.join(first.port,other.port);
    if (group.length===1 && first.open) fixed.set(first.port,0);
  }
  const heads = new Map([...fixed].map(([k,h])=>[groups.root(k),h]));
  const connected = new Groups();
  for (const branch of branches) {
    branch.from=groups.root(branch.from); branch.to=groups.root(branch.to);
    connected.join(branch.from,branch.to);
  }
  const circuits = new Map<string,Circuit & {nodes: Map<string,number>}>();
  for (const branch of branches) {
    const group = connected.root(branch.from);
    let circuit = circuits.get(group);
    if (!circuit) circuits.set(group,circuit={fixed:[],edges:[],ports:new Set(),nodes:new Map()});
    const {nodes,fixed,edges,ports} = circuit;
    function node(key: string) {
      const prior=nodes.get(key);
      if (prior!==undefined) return prior;
      const i=nodes.size;
      nodes.set(key,i); fixed.push(heads.get(key) ?? NaN);
      return i;
    }
    const measures = branch.kind==="line" ? taps.get(branch.id) ?? [] : branch.taps;
    for (const t of measures) ports.add(t.reading);
    edges.push({id:branch.id,kind:branch.kind,narrow:branch.narrow,taps:measures,a:node(branch.from),b:node(branch.to),
      weight:weight(branch.id),g:1,active:true,mask:0});
  }
  return {circuits,readings};
}

// Eliminate the unknown with fewest neighbors. Keep the conductance to fixed
// heads separately so that a floating island has an exactly zero final pivot.
function solve(c: Circuit, rise: number, previous?: number[]): number[] {
  const n = c.fixed.length, rows = Array.from({length:n},()=>new Map<number,number>());
  const ground = Array<number>(n).fill(0), rhs = Array<number>(n).fill(0);
  for (const e of c.edges) {
    if (!e.active || e.a===e.b) continue;
    const {a,b,g} = e, pump = e.kind==="pump" ? g*rise : 0;
    function stamp(i: number, j: number, source: number) {
      if (Number.isFinite(c.fixed[i])) return;
      rhs[i] = rhs[i]! + source;
      if (Number.isFinite(c.fixed[j])) {
        ground[i] = ground[i]! + g;
        rhs[i] = rhs[i]! + g*c.fixed[j]!;
      } else rows[i]!.set(j,(rows[i]!.get(j) ?? 0)+g);
    }
    stamp(a,b,-pump); stamp(b,a,pump);
  }
  const buckets: number[][] = [], order: number[] = [], pivot = Array<number>(n);
  let degree = n;
  function enqueue(i: number) {
    const d = rows[i]!.size;
    (buckets[d] ??= []).push(i);
    degree = Math.min(degree,d);
  }
  for (let i=0;i<n;i++) if (!Number.isFinite(c.fixed[i])) enqueue(i);
  while (degree<buckets.length) {
    const i = buckets[degree]?.pop();
    if (i===undefined) { degree++; continue; }
    const row = rows[i]!;
    if (pivot[i]!==undefined || row.size!==degree) continue;
    let diagonal = ground[i]!;
    for (const g of row.values()) diagonal+=g;
    pivot[i]=diagonal;
    order.push(i);
    for (const [j,g] of row) {
      const remaining = rows[j]!, oldDegree = remaining.size, factor = g/diagonal;
      remaining.delete(i);
      ground[j] = ground[j]! + factor*ground[i]!;
      rhs[j] = rhs[j]! + factor*rhs[i]!;
      for (const [k,h] of row) if (k!==j) remaining.set(k,(remaining.get(k) ?? 0)+factor*h);
      if (oldDegree!==remaining.size) enqueue(j);
    }
  }
  const head = c.fixed.slice();
  for (let k=order.length-1;k>=0;k--) {
    const i=order[k]!, diagonal=pivot[i]!;
    let sum=rhs[i]!;
    for (const [j,g] of rows[i]!) sum+=g*head[j]!;
    head[i]=diagonal ? sum/diagonal : previous?.[i] ?? 0;
  }
  return head;
}

function sample(c: Circuit, variation: number, rise: number): boolean {
  for (const e of c.edges) {
    e.g = (variation===0 ? 1 : variation===1 ? e.weight : 1/e.weight)*(e.narrow ? .01 : 1);
    e.active=true;
  }
  let head: number[] | undefined;
  for (let pass=0;pass<passLimit;pass++) {
    head=solve(c,rise,head);
    let changed=false, peak=0;
    const flows: number[]=[];
    for (const e of c.edges) {
      const drop = head[e.a]!-head[e.b]!+(e.kind==="pump" ? rise : 0);
      if (!Number.isFinite(drop)) return false;
      if (e.kind!=="line" && (e.active ? drop < -1e-10 : drop > 1e-10)) { e.active=!e.active; changed=true; }
      const q=e.active ? e.g*drop : 0;
      peak=Math.max(peak,Math.abs(q));
      flows.push(q);
    }
    if (changed) continue;
    const limit=Math.max(1e-10,peak*1e-8);
    const mask=(q:number)=>q>limit ? positive : q < -limit ? negative : zero;
    for (const reading of c.ports) reading.sum=0;
    for (let i=0;i<c.edges.length;i++) {
      const e=c.edges[i]!, q=flows[i]!;
      e.mask |= mask(q);
      for (const {reading,sign} of e.taps) reading.sum+=sign*q;
    }
    for (const p of c.ports) p.mask |= p.shared && Math.abs(p.sum)>limit ? ambiguous : mask(p.sum);
    return true;
  }
  return false;
}

function direction<P extends string,N extends string>(mask:number, plus:P, minus:N) {
  if (mask===positive) return plus;
  if (mask===negative) return minus;
  return mask<=zero ? "none" : "uncertain";
}

function calculate(file: Schematic, state: string): FlowResult {
  const {circuits,readings}=network(file,state);
  const lines: Record<string,FlowDirection>=Object.create(null);
  for (const c of circuits.values()) {
    const pump=c.edges.some(e=>e.kind==="pump"), levels=new Set(c.fixed.filter(Number.isFinite));
    if (pump || levels.size>1) {
      const rises=pump && levels.size>1 ? [10,3,15] : [10];
      let stable=true;
      for (const rise of rises) for (let v=0;v<3 && stable;v++) stable=sample(c,v,rise);
      if (!stable) {
        for (const e of c.edges) e.mask=ambiguous;
        for (const p of c.ports) p.mask=ambiguous;
      }
    }
    for (const e of c.edges) if (e.kind==="line") lines[e.id]=direction(e.mask,"forward","backward");
  }
  const parts: Record<string,Record<string,PortFlow>>=Object.create(null);
  for (const [id,values] of readings) parts[id]=Object.freeze(Object.fromEntries([...values].map(([port,p])=>
    [port,direction(p.mask,"in","out")] as const)));
  return Object.freeze({lines:Object.freeze(lines),parts:Object.freeze(parts)});
}

function sameTerminal(a: End, b: End) {
  if (a===b) return true;
  if ("part" in a) return "part" in b && a.part===b.part && a.port===b.port;
  if ("junction" in a) return "junction" in b && a.junction===b.junction;
  return "point" in b && a.use===b.use && a.parentPort?.id===b.parentPort?.id;
}

// An editor move or rename usually replaces just one part or line. Reuse the
// state results if every connection, type and child state mapping still agrees.
function sameNetwork(a: Document, b: Document) {
  return a.library?.types===b.library?.types && a.parts.length===b.parts.length && a.lines.length===b.lines.length
    && (a.parts===b.parts || a.parts.every((p,i)=>{
      const q=b.parts[i]!;
      return p===q || p.id===q.id && p.type===q.type && p.tank===q.tank && p.connectorName===q.connectorName
        && p.parentPort?.id===q.parentPort?.id && p[childLink]?.copy===q[childLink]?.copy && p[childLink]?.states===q[childLink]?.states;
    })) && (a.lines===b.lines || a.lines.every((l,i)=>{
      const r=b.lines[i]!;
      return l===r || l.id===r.id && sameTerminal(l.from,r.from) && sameTerminal(l.to,r.to);
    }));
}

type StateResults = Map<string,FlowResult>;
const cache = new WeakMap<Document,WeakMap<Schematic["states"],StateResults>>();
const latest = new WeakMap<Schematic["states"],{doc:Document; results:StateResults}>();
export function flowOf(file: Schematic, state: string): FlowResult {
  let states=cache.get(file.doc);
  if (!states) cache.set(file.doc,states=new WeakMap());
  let results=states.get(file.states);
  if (!results) {
    const last=latest.get(file.states);
    results=last && sameNetwork(last.doc,file.doc) ? last.results : new Map();
    states.set(file.states,results);
    latest.set(file.states,{doc:file.doc,results});
  }
  let result=results.get(state);
  if (!result) results.set(state,result=calculate(file,state));
  return result;
}
