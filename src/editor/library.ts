// The parts library as data: the groups that a search leaves, and the frame
// in which a symbol is drawn. Nothing here knows the markup of the page.

import type { TypeContext, PartType } from "../core/model";
import type { Group } from "../core/parts";
import { groupsOf, typesIn } from "../core/parts";

/** One frame for the small symbols, so that they keep their relative sizes. A larger symbol has a larger frame. */
const FRAME = { x0: -23, y0: -21, x1: 23, y1: 21 };
const ROOM = 2;

export interface Frame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The frame of a symbol in the library and of the symbol that follows the pointer: it holds the body of the type in every style. */
export function frameOf(type: Pick<PartType,"bounds">): Frame {
  const b = type.bounds;
  const x0 = Math.min(FRAME.x0, b.x0 - ROOM), y0 = Math.min(FRAME.y0, b.y0 - ROOM);
  const x1 = Math.max(FRAME.x1, b.x1 + ROOM), y1 = Math.max(FRAME.y1, b.y1 + ROOM);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const viewBox = (frame: Frame): string => `${frame.x} ${frame.y} ${frame.w} ${frame.h}`;

export interface LibraryGroup { readonly group: Group; readonly types: readonly PartType[] }

/**
 * The groups of the library with the part types whose name has the text of
 * the search. Capital letters and spaces at the ends do not count. A group
 * with no such type is left out. An empty search gives every type.
 */
const searchWords: Record<string, string> = {
  "pressure-reducing-valve": "pressure regulator",
  "reverse-osmosis-unit": "membrane",
  "conductivity-sensor": "conductance water quality probe",
  "flow-sensor": "in-line flow element", "level-transmitter": "liquid level probe",
  "flexible-hose": "flex tubing", "pipe-cap": "plug end stop", "reducer": "pipe adapter sizes",
  "off-page-connector": "continuation page link partner", "hose-reel": "spool",
  "qd-coupling": "QD quick disconnect coupling", "pressure-transducer": "gauge pressure transmitter",
};

export function findTypes(query: string, doc?: TypeContext): LibraryGroup[] {
  const text = query.trim().toLowerCase();
  return groupsOf(doc)
    .map((group) => ({ group, types: typesIn(group.id, doc).filter((type) => [type.name, type.letters, searchWords[type.type]].some(word => word?.toLowerCase().includes(text))) }))
    .filter((entry) => entry.types.length > 0);
}
