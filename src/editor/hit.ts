// What is under the pointer. Hit tests use distances on the page, so every
// handle has the same size on the screen at every zoom.

import { hitsNote, noteHandles } from "../core/notes";
import type { Document, Part, Vec } from "../core/model";
import { looseEnds } from "../core/connect";
import { exitArrowAt } from "../core/section-focus";
import type { Which } from "../core/edit";
import { distance, grow, inRect, nearestOnRoute, partBounds, partPorts } from "../core/geometry";
import { lineRoute } from "../core/route";
import type { Label } from "../core/labels";
import { nameAt } from "../core/labels";
import { textWidth } from "./dom";

export interface PortHit { readonly kind: "port"; readonly part: string; readonly port: string; readonly at: Vec }
export interface LooseHit { readonly kind: "loose"; readonly line: string; readonly which: Which; readonly at: Vec }
export interface JunctionHit { readonly kind: "junction"; readonly id: string; readonly at: Vec }
export interface PartHit {
  readonly kind: "part"; readonly id: string;
  /** True if the press is on the name beside the part. */
  readonly name?: true;
}
export interface LineHit {
  readonly kind: "line"; readonly id: string; readonly segment: number; readonly point: Vec;
  /** True if the segment under the pointer is horizontal. */
  readonly horizontal: boolean;
  readonly from: Vec; readonly to: Vec;
}
export type Hit = {kind:"note"; id:string; handle?:number} | PortHit | LooseHit | JunctionHit | PartHit | LineHit | { readonly kind: "empty" };

// Sizes in screen pixels.
export const LINE_REACH = 5;   // a hit area 10 pixels wide
const LOOSE_REACH = 9;
const JUNCTION_REACH = 8;
const PORT_REACH = 9;
const PART_MARGIN = 2;
const NAME_REACH = 2;

export function nearestPort(
  doc: Document, p: Vec, radius: number, skip?: (part: string, port: string) => boolean,
): PortHit | undefined {
  let best: PortHit | undefined, bestD = radius;
  for (const part of doc.parts) {
    for (const port of partPorts(part, doc)) {
      const d = distance(p, port.at);
      if (d <= bestD && !skip?.(part.id, port.name)) { best = { kind: "port", part: part.id, port: port.name, at: port.at }; bestD = d; }
    }
  }
  return best;
}

export function nearestLooseEnd(doc: Document, p: Vec, radius: number, skipLine?: string): LooseHit | undefined {
  let best: LooseHit | undefined, bestD = radius;
  for (const end of looseEnds(doc)) {
    const d = distance(p, end.at);
    if (d <= bestD && end.line !== skipLine) { best = { kind: "loose", ...end }; bestD = d; }
  }
  return best;
}

export function nearestJunction(doc: Document, p: Vec, radius: number, skip?: string): JunctionHit | undefined {
  let best: JunctionHit | undefined, bestD = radius;
  for (const junction of doc.junctions) {
    const d = distance(p, junction.at);
    if (d <= bestD && junction.id !== skip) { best = { kind: "junction", id: junction.id, at: junction.at }; bestD = d; }
  }
  return best;
}

export function nearestLine(doc: Document, p: Vec, radius: number, skip?: (line: string) => boolean): LineHit | undefined {
  let best: LineHit | undefined, bestD = radius;
  const arrow = exitArrowAt(doc,p);
  for (const line of doc.lines) {
    if (line.id === arrow || skip?.(line.id)) continue;
    const route = lineRoute(doc, line);
    const hit = nearestOnRoute(route, p);
    if (!hit || hit.distance > bestD) continue;
    const from = route[hit.segment]!, to = route[hit.segment + 1]!;
    best = { kind: "line", id: line.id, segment: hit.segment, point: hit.point, horizontal: from[1] === to[1], from, to };
    bestD = hit.distance;
  }
  return best;
}

/** The top part whose body contains the point. */
export function partAt(doc: Document, p: Vec, margin: number): Part | undefined {
  for (let i = doc.parts.length - 1; i >= 0; i--) {
    const part = doc.parts[i]!;
    if (inRect(p, grow(partBounds(part, doc), margin))) return part;
  }
  return undefined;
}

function named(doc: Document, labels: readonly Label[], p: Vec, reach: number): PartHit | undefined {
  const id = nameAt(labels, p, reach);
  if (id === undefined || !doc.parts.some((part) => part.id === id)) return undefined;
  const name = labels.some(l => l.part === id && l.kind === "name" && inRect(p, grow(l.box, reach)));
  return { kind: "part", id, ...(name && { name: true as const }) };
}

/**
 * What a press at `p` acts on. Loose ends come first, then ports, junctions,
 * parts and lines. The name of a part is the part: `labels` are the names on
 * the drawing. A line under a name comes before the name.
 */
export function hitTest(doc: Document, p: Vec, scale: number, labels: readonly Label[] = [], selected?: ReadonlySet<string>): Hit {
  const px = 1 / scale;
  // A port zone never covers more than 8 units, so a small part can still be grabbed by its body.
  const portReach = Math.max(5, Math.min(PORT_REACH * px, 8));
  const part = partAt(doc, p, PART_MARGIN * px);
  const equipment = nearestLooseEnd(doc, p, LOOSE_REACH * px)
    ?? nearestPort(doc, p, portReach)
    ?? nearestJunction(doc, p, JUNCTION_REACH * px)
    ?? (part ? { kind: "part" as const, id: part.id } : undefined)
    ?? nearestLine(doc, p, LINE_REACH * px);
  const notes = [...doc.notes ?? []].reverse();
  if (equipment) {
    // An unframed caption in front of a symbol can be grabbed by its letters.
    const caption = notes.find(n => n.kind === "text" && n.layer === "front" && n.noOutline && n.fill === "none"
      && hitsNote(n,p,0,textWidth));
    return caption ? {kind:"note",id:caption.id} : equipment;
  }
  for (const note of notes) if (selected?.has(note.id)) {
    const handle = noteHandles(note).findIndex(at => distance(at,p) <= 6*px);
    if (handle >= 0) return {kind:"note",id:note.id,handle};
  }
  const noteHit = (layer: "front" | "back") => {
    const note = notes.find(n => n.layer === layer && hitsNote(n,p,LINE_REACH*px,textWidth));
    return note && {kind:"note" as const,id:note.id};
  };
  return noteHit("front") ?? named(doc, labels, p, NAME_REACH * px) ?? noteHit("back") ?? { kind: "empty" };
}
