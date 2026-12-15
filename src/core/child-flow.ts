import type { Schematic } from "./file";
import { builtInType } from "./model";

interface Sections { boundary?: Schematic; internal?: Schematic }
const cache = new WeakMap<Schematic, Sections>();

/** A state or a pipe outside the child can affect only components that reach
 * a parent port. Keep branching parts whole, including multi-circuit parts. */
export function flowSections(file: Schematic): Sections {
  const saved = cache.get(file);
  if (saved) return saved;
  const {doc} = file, edges = new Map<string,string[]>(), reached = new Set<string>();
  function join(a: string,b: string) {
    for (const [from,to] of [[a,b],[b,a]] as const) {
      const list = edges.get(from);
      if (list) list.push(to); else edges.set(from,[to]);
    }
  }
  for (const line of doc.lines) for (const end of [line.from,line.to]) {
    if ("part" in end) join(line.id,end.part);
    else if ("junction" in end) join(line.id,end.junction);
    else if (end.parentPort) reached.add(line.id);
  }
  const connectors = new Map<string,string>();
  for (const p of doc.parts) {
    if (p.parentPort) reached.add(p.id);
    if (p.connectorName && builtInType(p.type,doc) === "off-page-connector") {
      const prior = connectors.get(p.connectorName);
      if (prior) join(p.id,prior); else connectors.set(p.connectorName,p.id);
    }
  }
  for (const id of reached) for (const linked of edges.get(id) ?? []) reached.add(linked);
  function section(boundary: boolean): Schematic | undefined {
    const keep = (item: {id:string}) => reached.has(item.id) === boundary;
    const parts = doc.parts.filter(keep), lines = doc.lines.filter(keep), junctions = doc.junctions.filter(keep);
    if (parts.length === doc.parts.length && lines.length === doc.lines.length && junctions.length === doc.junctions.length) return file;
    if (parts.length || lines.length) return {...file,doc:{...doc,parts,lines,junctions}};
  }
  const result = {boundary:section(true), internal:section(false)};
  cache.set(file,result);
  return result;
}
