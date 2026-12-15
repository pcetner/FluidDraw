// Local port geometry is shared by the router, hit testing, and both renderers.
import { childLink } from "./model";
import type { Document, EndUse, Part, ParentPort, PartType, Port, Rect, Shape, Vec } from "./model";
import type { Schematic } from "./file";
import type { Use } from "./child";
import { add, grow, inRect, partBounds, partPorts, rectOf, rotate, sub, turn } from "./geometry";
import { lineRoute } from "./route";

export const CHILD_TYPE = "@schematic";
export const isUse = (part: Pick<Part,"type">): part is Use => part.type===CHILD_TYPE && childLink in part;

const childPresence = new WeakMap<Document["parts"],boolean>();
export function hasChildren(doc: Document): boolean {
  let found = childPresence.get(doc.parts);
  if (found === undefined) childPresence.set(doc.parts,found = doc.parts.some(isUse));
  return found;
}

interface BoundaryEnd extends ParentPort {
  at: Vec;
  line?: string;
  which?: "from" | "to";
  connector?: string;
  use?: EndUse;
}
export interface Boundary extends BoundaryEnd {direction: Vec}

function scanEnds<T>(doc:Document, visit:(end:BoundaryEnd, direction:()=>Vec)=>T): T[] {
  const ports: T[] = [];
  for (const part of doc.parts) if (part.parentPort) {
    ports.push(visit({...part.parentPort,at:part.at,connector:part.id},()=>{
      const port=partPorts(part,doc)[0]!;
      return [-port.direction[0],-port.direction[1]];
    }));
  }
  for (const line of doc.lines) for (const which of ["from","to"] as const) {
    const end = line[which];
    if (!("point" in end) || !end.parentPort) continue;
    ports.push(visit({...end.parentPort,at:end.point,line:line.id,which,...(end.use && {use:end.use})},()=>{
      const route=lineRoute(doc,line);
      const next=route[which==="from" ? 1 : route.length-2] ?? end.point;
      const delta=sub(end.point,next);
      return delta[0] ? [Math.sign(delta[0]),0] : [0,Math.sign(delta[1]) || 1];
    }));
  }
  return ports;
}

const boundaries = new WeakMap<Document,Boundary[]>(), ends = new WeakMap<Document,BoundaryEnd[]>();
/** Connectivity needs the exposed ends without routing the drawing. */
export function parentEnds(doc:Document): readonly BoundaryEnd[] {
  const known=boundaries.get(doc) ?? ends.get(doc);
  if (known) return known;
  const ports=scanEnds(doc,end=>end);
  ends.set(doc,ports);
  return ports;
}

export function parentPorts(doc: Document): Boundary[] {
  const cached = boundaries.get(doc);
  if (cached) return cached;
  const ports = scanEnds(doc,(end,direction)=>({...end,direction:direction()}));
  boundaries.set(doc,ports);
  return ports;
}


const footprints = new WeakMap<Schematic,Rect>();
export function footprint(file: Schematic): Rect {
  const cached = footprints.get(file);
  if (cached) return cached;
  const pts: Vec[] = [];
  for (const p of file.doc.parts) {
    const b = partBounds(p,file.doc);
    pts.push([b.x0,b.y0],[b.x1,b.y1]);
  }
  for (const l of file.doc.lines) pts.push(...lineRoute(file.doc,l));
  for (const n of file.doc.notes ?? []) pts.push(n.at,add(n.at,[n.width,n.height]));
  const b = grow(rectOf(pts.length ? pts : [[-40,-20],[40,20]]),40);
  footprints.set(file,b);
  return b;
}
const origins = new WeakMap<Schematic,Vec>();
export function childOrigin(file: Schematic): Vec {
  const cached = origins.get(file);
  if (cached) return cached;
  const b = footprint(file);
  // Keep a common port axis fixed when a block opens in place.
  const ports = parentPorts(file.doc);
  function axis(k: 0 | 1, middle: number) {
    const ends = ports.filter(p => p.direction[k] === 0);
    return ends.length && ends.every(p => p.at[k] === ends[0]!.at[k]) ? ends[0]!.at[k] : Math.round(middle/10)*10;
  }
  const origin: Vec = [axis(0,(b.x0+b.x1)/2),axis(1,(b.y0+b.y1)/2)];
  origins.set(file,origin);
  return origin;
}

const symbol = {shapes:[],status:"own design",sources:[]} as const;
export const blockType: PartType = {type:CHILD_TYPE,name:"Child schematic",letters:"SC",group:"own",ports:[],paths:[],
  bounds:{x0:-80,y0:-40,x1:80,y1:40},symbols:{custom:symbol,isa:symbol,iso1219:symbol}};
const blocks = new WeakMap<Part,PartType>();
export function childType(use: Use): PartType {
  const cached = blocks.get(use);
  if (cached) return cached;
  const link = use[childLink], copy = link.copy, full = link.display === "in-place";
  const ends = parentPorts(copy.doc), origin:Vec = full ? childOrigin(copy) : [0,0];
  const size = (axis: number) => Math.max(0,...[-1,1].map(sign => ends.filter(p => p.direction[axis] === sign).length));
  const width = Math.max(80,Math.ceil(Math.max(use.name?.length ?? 0,copy.title.length,link.revision.length+9)*3.6/10)*10,size(1)*10);
  const height = Math.max(40,size(0)*10);
  const f = full && footprint(copy);
  const b = f ? {x0:f.x0-origin[0],y0:f.y0-origin[1],x1:f.x1-origin[0],y1:f.y1-origin[1]} : {x0:-width,x1:width,y0:-height,y1:height};
  const ports: Port[] = ends.map(p => {
    const [dx,dy] = p.direction;
    const group = ends.filter(q => q.direction[0] === dx && q.direction[1] === dy);
    const offset = 20*group.indexOf(p)-10*(group.length-1);
    const at: Vec = [dx ? dx>0 ? b.x1 : b.x0 : full ? p.at[0]-origin[0] : offset,
      dy ? dy>0 ? b.y1 : b.y0 : full ? p.at[1]-origin[1] : offset];
    return {name:p.id,at,direction:p.direction};
  });
  const shapes: Shape[] = [{kind:"polygon",points:[[b.x0,b.y0],[b.x1,b.y0],[b.x1,b.y1],[b.x0,b.y1]],fill:"panel"}];
  for (const p of ports) {
    shapes.push({kind:"circle",centre:p.at,radius:3,fill:"ink"});
  }
  const drawing = {...symbol,shapes};
  const type = {...blockType,bounds:b,ports,symbols:{custom:drawing,isa:drawing,iso1219:drawing}};
  blocks.set(use,type);
  return type;
}


/** Hit testing uses the inverse of the transform used to draw the copy. */
export function insidePart(use:Use, at:Vec):string|undefined {
  const link=use[childLink];
  if (link.display!=="in-place") return;
  const point=add(childOrigin(link.copy),rotate(sub(at,use.at),turn(0,-use.angle)));
  const parts=link.copy.doc.parts;
  for(let i=parts.length-1;i>=0;i--) {
    const p=parts[i]!;
    if (inRect(point,partBounds(p,link.copy.doc))) {
      const deeper=isUse(p) && insidePart(p,point);
      return use.id+"/"+(deeper || p.id);
    }
  }
}

export function insidePoint(use: Use, at: Vec): Vec {
  return add(use.at,rotate(sub(at,childOrigin(use[childLink].copy)),use.angle));
}
