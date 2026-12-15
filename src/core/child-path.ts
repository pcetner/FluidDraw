import { childLink, findPart } from "./model";
import type { Angle, Document, End, Junction, Line, OwnType, Part, PortEnd, Vec } from "./model";
import { childState, insidePoint, isUse, parentPorts, uses } from "./child";
import type { Use } from "./child";
import { findResults } from "./find";
import { dot, partPorts, sub, turn } from "./geometry";
import { linesAt, sameEnd } from "./connect";
import { partNames } from "./names";
import type { Fluid, Names } from "./names";
import type { Schematic } from "./file";
import { parentEnds } from "./child-geometry";

export interface PartResult { id: string; path: string[]; name: string; fullName: string; at: Vec; part: Part; file:Schematic; state:string }
export function partAtPath(file: Schematic, id: string, state = file.states[0]!.id): PartResult | undefined {
  const keys = id.split("/"), path = keys.slice(0,-1), frames: Use[] = [], names: string[] = [];
  for (const key of path) {
    const part = findPart(file.doc,key);
    if (!part || !isUse(part)) return;
    frames.push(part);
    names.push(part.name!);
    state = childState(part,state);
    file = part[childLink].copy;
  }
  const part = findPart(file.doc,keys.at(-1)!);
  if (!part) return;
  const name = partNames(file.doc,file).get(part.id)!;
  const at = frames.reduceRight((point,use) => insidePoint(use,point),part.at);
  return {id,path,name,fullName:[...names,name].join(" / "),at,part,file,state};
}

export function findParts(file: Schematic, query = "", state=file.states[0]!.id): PartResult[] {
  return findResults(file,state,query,"",Infinity).rows.flatMap(({entry,path}) => {
    if (entry.kind !== "part") return [];
    const row = partAtPath(file,[...path,entry.id].join("/"),state);
    return row ? [row] : [];
  });
}

export function displayNames(file: Schematic): Map<string,string> {
  const rows=findParts(file), counts=new Map<string,number>();
  for (const row of rows) counts.set(row.name,(counts.get(row.name) ?? 0)+1);
  return new Map(rows.map(row=>[row.id,counts.get(row.name)!>1 ? row.fullName : row.name]));
}

export function affectedDrawings(drawings: readonly {id:string;file:Schematic}[], drawingId: string, revision: string) {
  function count(file: Schematic): number {
    return uses(file).reduce((sum,p)=>sum+Number(p[childLink].drawingId===drawingId && p[childLink].revision===revision)+count(p[childLink].copy),0);
  }
  return drawings.map(({id,file})=>({id,title:file.title,count:count(file)})).filter(row=>row.count);
}

export interface Expanded {
  doc: Document;
  positions: Record<string,string>;
  fluids: Fluid[];
  aliases: {port:PortEnd; junction:string}[];
}
interface ExpandOptions {
  blocksVisible?: boolean;
  keepConnectors?: boolean;
  topologyOnly?: boolean;
  onChild?: (prefix: string, file: Schematic, state: string) => void;
}
export function expanded(doc: Document, state: string, rootPositions: Readonly<Record<string,string>> = {}, names?: Names,
  options: ExpandOptions | boolean = {}): Expanded {
  const {blocksVisible, keepConnectors, topologyOnly, onChild} = typeof options === "boolean" ? {blocksVisible: options} : options;
  const parts: Part[] = [], junctions = new Map<string,Junction>(), lines: Line[] = [], types: OwnType[] = [];
  const positions: Record<string,string> = Object.create(null);
  const fluids=[...names?.fluids ?? []];
  const aliases:Expanded["aliases"]=[];
  function visit(local: Document, prefix: string, title: string, stateId: string, settings: Readonly<Record<string,string>>,
    world: (at:Vec)=>Vec, angle: Angle, labels?: Names, connected?: (port:string)=>boolean): Map<string,End> {
    const names = labels && partNames(local,labels);
    const qualify = (id:string)=>prefix+id;
    const ownTypes = new Set(local.library?.types.map(t=>t.id));
    for (const type of local.library?.types ?? []) types.push({...type,id:"@type/"+qualify(type.id)});
    const fluidIds=new Map<string,string>();
    if (prefix && labels && names) for (const fluid of labels.fluids) {
      let known=fluids.find(f=>f.name===fluid.name);
      if (!known) {known={...fluid,id:qualify(fluid.id)};fluids.push(known);}
      fluidIds.set(fluid.id,known.id);
    }
    const ends = topologyOnly ? parentEnds(local) : parentPorts(local);
    const connectorNodes = new Map<string,string>();
    for (const p of local.parts) if (!keepConnectors && p.type==="off-page-connector" && !ownTypes.has(p.type) && (p.connectorName || p.parentPort)) {
      const id = qualify(p.connectorName ? "@group/"+p.connectorName : "@connector/"+p.id);
      connectorNodes.set(p.id,id);
      aliases.push({port:{part:qualify(p.id),port:"port"},junction:id});
      junctions.set(id,{id,at:world(p.at)});
    }
    const blockNodes = new Map<string,End>();
    for (const p of local.parts) {
      if (isUse(p) && !(blocksVisible && p[childLink].display==="block")) {
        const copy = p[childLink].copy, chosen = childState(p,stateId);
        const childPrefix = qualify(p.id)+"/";
        onChild?.(childPrefix,copy,chosen);
        const nested = visit(copy.doc,childPrefix,title+p.name+" / ",chosen,
          {...copy.states[0]!.set,...copy.states.find(s=>s.id===chosen)?.set},topologyOnly ? world : v=>world(insidePoint(p,v)),
          turn(angle,p.angle),topologyOnly ? undefined : copy,port=>linesAt(local,{part:p.id,port}).length>0);
        for (const [port,node] of nested) {
          blockNodes.set(p.id+"."+port,node);
          if ("junction" in node) aliases.push({port:{part:qualify(p.id),port},junction:node.junction});
        }
      } else if (!connectorNodes.has(p.id)) {
        const id = qualify(p.id);
        parts.push({...p,id,at:world(p.at),angle:turn(angle,p.angle),type:ownTypes.has(p.type)?"@type/"+qualify(p.type):p.type,
          name:title+(names?.get(p.id) ?? p.name ?? p.id)});
        if (Object.hasOwn(settings,p.id)) positions[id]=settings[p.id]!;
      }
    }
    for (const j of local.junctions) junctions.set(qualify(j.id),{...j,id:qualify(j.id),at:world(j.at)});
    const exposed = new Map<string,End>();
    for (const e of ends) {
      if (e.connector && keepConnectors) exposed.set(e.id,{part:qualify(e.connector),port:"port"});
      else {
        const id = e.connector ? connectorNodes.get(e.connector)! : qualify("@port/"+e.id);
        exposed.set(e.id,{junction:id});
        if (!e.connector) junctions.set(id,{id,at:world(e.at)});
      }
    }
    function end(e: End): End {
      if ("part" in e) {
        const node = connectorNodes.get(e.part);
        return node ? {junction:node} : blockNodes.get(e.part+"."+e.port) ?? {...e,part:qualify(e.part)};
      }
      if ("junction" in e) return {junction:qualify(e.junction)};
      if (e.parentPort) {
        const openEnd = (topologyOnly || e.use) && !connected?.(e.parentPort.id);
        if (!openEnd) return exposed.get(e.parentPort.id)!;
      }
      return {...e,point:world(e.point)};
    }
    for (const l of local.lines) lines.push({...l,id:qualify(l.id),from:end(l.from),to:end(l.to),bends:topologyOnly ? l.bends : l.bends.map(world),...(l.fluid && {fluid:fluidIds.get(l.fluid) ?? l.fluid})});
    return exposed;
  }
  visit(doc,"","",state,rootPositions,p=>p,0,names);
  return {doc:{parts,junctions:[...junctions.values()],lines,library:{types,symbols:[]}},positions,fluids,aliases};
}

function terminals(doc: Document, start: End): Part[] {
  const queue = [start], seen = new Set<string>(), result: Part[] = [];
  for (let i=0;i<queue.length;i++) {
    const e=queue[i]!;
    for (const line of linesAt(doc,e)) {
      if (seen.has(line.id)) continue;
      seen.add(line.id);
      const peer = sameEnd(e,line.from) ? line.to : line.from;
      if ("junction" in peer) queue.push(peer);
      if ("part" in peer) {
        const p = findPart(doc,peer.part);
        if (p) result.push(p);
      }
    }
  }
  return result;
}
export function acrossPort(doc: Document, use: Use, port: string): Part[] {
  return terminals(doc,{part:use.id,port});
}
export function alongLine(file: Schematic, id: string, direction: Vec, state: string): string | undefined {
  const network=expanded(file.doc,state,{},file,true), graph=network.doc;
  const start = findPart(graph,id);
  if (!start) {
    const at=partAtPath(file,id,state)?.at;
    if (!at) return;
    return network.aliases.filter(alias=>alias.port.part===id).flatMap(alias=>terminals(graph,{junction:alias.junction}))
      .map(peer=>({peer,delta:sub(peer.at,at)})).filter(row=>dot(row.delta,direction)>0)
      .sort((a,b)=>Math.hypot(...a.delta)-Math.hypot(...b.delta))[0]?.peer.id;
  }
  const candidates = partPorts(start,graph).flatMap(port => terminals(graph,{part:id,port:port.name}).filter(p=>p.id!==id).map(peer => {
    const delta = sub(peer.at,start.at), length = Math.hypot(...delta) || 1;
    const facing = dot(port.direction,direction), toward = dot(delta,direction)/length;
    return {peer,length,score:facing+Math.max(0,toward)*0.5,valid:facing>0 || facing===0 && toward>0.5};
  })).filter(row=>row.valid);
  return candidates.sort((a,b)=>b.score-a.score || a.length-b.length)[0]?.peer.id;
}
