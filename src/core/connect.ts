// What is connected to what. A connection exists only where two line ends name
// the same port or the same junction. Coordinates and crossings never connect.

import { expanded } from "./child-path";
import { exitId } from "./section-end";
import { isUse } from "./child-geometry";
import type { Document, End, Line } from "./model";
import { builtInType, isJunctionEnd, isPortEnd } from "./model";

/** True if two ends name the same port or the same junction. Free points are never the same end. */
export function sameEnd(a: End, b: End): boolean {
  if (isPortEnd(a) && isPortEnd(b)) return a.part === b.part && a.port === b.port;
  if (isJunctionEnd(a) && isJunctionEnd(b)) return a.junction === b.junction;
  return false;
}

export const endKey = (end: End): string | undefined =>
  (isPortEnd(end) ? `p ${end.part} ${end.port}` : isJunctionEnd(end) ? `j ${end.junction}` : undefined);
export const portKey = (part: string, port: string): string => `p ${part} ${port}`;

const indexes = new WeakMap<Document, Map<string, Line[]>>();

/** The lines at each port and at each junction. */
export function linesByEnd(doc: Document): Map<string, Line[]> {
  let index = indexes.get(doc);
  if (index) return index;
  index = new Map();
  for (const line of doc.lines) {
    for (const end of [line.from, line.to]) {
      const key = endKey(end);
      if (key === undefined) continue;
      const list = index.get(key);
      if (!list) index.set(key,[line]);
      else if (list.at(-1) !== line) list.push(line);
    }
  }
  indexes.set(doc, index);
  return index;
}

export function linesAt(doc: Document, end: End): Line[] {
  const key = endKey(end);
  return key ? linesByEnd(doc).get(key)?.slice() ?? [] : [];
}

export function portIsFree(doc: Document, part: string, port: string): boolean {
  return linesAt(doc, { part, port }).length === 0;
}

export function partIsFree(doc: Document, part: string): boolean {
  return !doc.lines.some((line) =>
    (isPortEnd(line.from) && line.from.part === part) || (isPortEnd(line.to) && line.to.part === part));
}

/** True if a line already joins these two ends, in either order. */
export function hasLineBetween(doc: Document, a: End, b: End, except?: string): boolean {
  return doc.lines.some((line) => line.id !== except &&
    ((sameEnd(line.from, a) && sameEnd(line.to, b)) || (sameEnd(line.from, b) && sameEnd(line.to, a))));
}

const key = (end: End): string | undefined =>
  isPortEnd(end) ? `${end.part}.${end.port}` : isJunctionEnd(end) ? `#${end.junction}` : undefined;

/**
 * The groups of ports that lines and junctions join together.
 * Each group is a sorted list of "part.port" names. Groups with one port are left out.
 */
export function nets(doc: Document): string[][] {
  if (doc.parts.some(isUse)) {
    const graph=expanded(doc,"");
    const aliases:Line[]=graph.aliases.map(({port,junction},i)=>({id:"@alias/"+i,from:port,to:{junction},bends:[]}));
    return nets({...graph.doc,lines:[...graph.doc.lines,...aliases]});
  }
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let root = k;
    for (let p = parent.get(root); p !== undefined && p !== root; p = parent.get(root)) root = p;
    parent.set(k, root);
    return root;
  };
  for (const line of doc.lines) {
    const a = key(line.from), b = key(line.to);
    for (const k of [a, b]) if (k !== undefined && !parent.has(k)) parent.set(k, k);
    if (a !== undefined && b !== undefined) parent.set(find(a), find(b));
  }
  const connectors = new Map<string, string>();
  for (const part of doc.parts) {
    if (!part.connectorName || builtInType(part.type,doc) !== "off-page-connector") continue;
    const port = key({part:part.id,port:"port"})!;
    const first = connectors.get(part.connectorName);
    if (first) parent.set(find(port),find(first));
    else connectors.set(part.connectorName,port);
  }
  const groups = new Map<string, string[]>();
  for (const k of parent.keys()) {
    if (k.startsWith("#")) continue;
    const root = find(k);
    groups.set(root, [...(groups.get(root) ?? []), k]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!));
}

export interface LooseEnd { readonly line: string; readonly which: "from" | "to"; readonly at: readonly [number, number] }

/** Every line end that is at a free point. */
export function looseEnds(doc: Document): LooseEnd[] {
  const out: LooseEnd[] = [];
  for (const line of doc.lines) {
    if ("point" in line.from && !exitId(line.from)) out.push({ line: line.id, which: "from", at: line.from.point });
    if ("point" in line.to && !exitId(line.to)) out.push({ line: line.id, which: "to", at: line.to.point });
  }
  return out;
}
