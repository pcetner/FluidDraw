import { builtInType, childLink } from "./model";
import type { Document, Part } from "./model";
import type { Json, JsonObject, Schematic } from "./file";
import { decodeDrawing, FILE_ID, layoutPoint, write } from "./file";
import { CHILD_TYPE, uses } from "./child";
import type { ChildLink, Use } from "./child";
import { record } from "./schema";

export function childRecords(file: Schematic): readonly Json[] {
  const pool: Json[] = [], identical = new Map<string,number>(), known = new Map<Schematic,number>();
  function copyIndex(copy: Schematic): number {
    const existing=known.get(copy);
    if (existing!==undefined) return existing;
    // Intern nested copies first. A snapshot can only refer to earlier pool entries.
    const text=write(copy,links(copy));
    let index=identical.get(text);
    if (index===undefined) {
      index=pool.length;
      pool.push({kind:"revision-copy",copy:index,drawing:JSON.parse(text) as Json});
      identical.set(text,index);
    }
    known.set(copy,index);
    return index;
  }
  function links(f: Schematic): Json[] {
    return [...f.children,...uses(f).map(use=>{
      const {copy,...link}=use[childLink];
      return {kind:"child-use",id:use.id,...link,copy:copyIndex(copy)} as unknown as Json;
    })];
  }
  const root=links(file);
  return [...pool,...root];
}
export const activeRecord = (row: Json) => record(row) && (row.kind==="child-use" || row.kind==="revision-copy");
function validLayout(v: unknown) {
  return record(v) && record(v.moves) && Object.values(v.moves).every(m=>record(m) && layoutPoint(m.before) && layoutPoint(m.after)) &&
    record(v.routes) && Object.values(v.routes).every(r => record(r) && [r.before,r.after].every(b=>Array.isArray(b) && b.every(layoutPoint)));
}

const weights = new WeakMap<Schematic,number>();
const depths = new WeakMap<Schematic,number>();
export function readChildren(rows: readonly Json[], parts: Part[], inherited?:ReadonlyMap<number,Schematic>): Use[] {
  const copies = new Map(inherited), links = new Map<string,JsonObject>();
  for (const row of rows) {
    if (!record(row)) continue;
    if (row.kind==="revision-copy") {
      if (typeof row.copy!=="number" || !Number.isSafeInteger(row.copy) || row.copy<0 || copies.has(row.copy) ||
        !record(row.drawing) || Array.isArray(row.drawing.revisions) && row.drawing.revisions.length)
        throw new Error("Give each stored child revision one numbered copy without revision history.");
      const result = decodeDrawing(row.drawing as JsonObject,copies);
      if (!result.ok) throw new Error("Invalid child copy. "+result.problems.join(" "));
      copies.set(row.copy,result.file);
    } else if (row.kind==="child-use") {
      if (typeof row.id!=="string" || links.has(row.id)) throw new Error("Give each child use a unique part identifier.");
      links.set(row.id,row as JsonObject);
    }
  }
  const children: Use[] = [];
  let size = parts.length;
  for (const [index,p] of parts.entries()) {
    if (p.type!==CHILD_TYPE) continue;
    const row = links.get(p.id), copy = row && copies.get(row.copy as number);
    if (!row || !copy || !p.name || typeof row.drawingId!=="string" || !row.drawingId.trim() ||
      typeof row.date!=="string" || !Number.isFinite(Date.parse(row.date)) || typeof row.revision!=="string" || !row.revision.trim() || row.revision==="now" || typeof row.check!=="string" ||
      !["block","in-place"].includes(String(row.display)) || !record(row.states) ||
      !Object.entries(row.states).every(([k,v])=>FILE_ID.test(k) && copy.states.some(s=>s.id===v)) ||
      row.layout!==undefined && !validLayout(row.layout))
      throw new Error("Invalid revision, display, state, or layout for child "+p.id+".");
    const {kind:_kind,id:_id,...metadata} = row;
    const use = {...p,[childLink]:{...metadata,copy} as unknown as ChildLink};
    parts[index]=use;
    children.push(use);
    if (depth(copy)>=32) throw new Error("A schematic can contain up to 32 nested child uses.");
    size += expandedSize(copy);
    if (size>100000) throw new Error("The expanded schematic exceeds 100,000 items.");
    links.delete(p.id);
  }
  if (links.size) throw new Error("A child use refers to a missing schematic block.");
  return children;
}
function depth(copy:Schematic):number {
  const cached=depths.get(copy);
  if (cached!==undefined) return cached;
  const value=uses(copy).reduce((n,p)=>Math.max(n,1+depth(p[childLink].copy)),0);
  depths.set(copy,value);
  return value;
}
function expandedSize(copy: Schematic): number {
  const cached = weights.get(copy);
  if (cached !== undefined) return cached;
  const size = copy.doc.parts.length+copy.doc.lines.length+copy.doc.junctions.length+
    uses(copy).reduce((sum,p)=>sum+expandedSize(p[childLink].copy),0);
  weights.set(copy,size);
  return size;
}
export function validateParentPorts(doc: Document): void {
  const ids = new Set<string>();
  function check(v: unknown) {
    if (!record(v) || typeof v.id!=="string" || !FILE_ID.test(v.id) || ids.has(v.id) ||
      typeof v.name!=="string" || !v.name.trim() || v.name.length>80) throw new Error("Give each parent connection a permanent identifier and a name.");
    ids.add(v.id);
  }
  for (const p of doc.parts) if (p.parentPort!==undefined) {
    if (builtInType(p.type,doc)!=="off-page-connector") throw new Error("Only an off-page connector or open line end can connect to the parent.");
    check(p.parentPort);
  }
  for (const line of doc.lines) for (const end of [line.from,line.to]) if ("parentPort" in end) {
    if (!("point" in end)) throw new Error("Only an open line end can carry a parent connection.");
    check(end.parentPort);
  }
}
