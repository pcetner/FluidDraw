// The parts library as data: the groups that a search leaves, and the frame
// in which a symbol is drawn. Nothing here knows the markup of the page.

import type { TypeContext, PartType } from "../core/model";
import { DEFAULT_NAMING, NEW_DRAWING_NAMING, lettersOf } from "../core/names";
import { builtInType } from "../core/model";
import type { Group } from "../core/parts";
import { groupsOf, libraryWords, typesIn } from "../core/parts";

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

export function matchesWords(query: string, ...terms: (string | undefined)[]): boolean {
  const words = query.toLowerCase().trim().split(/[\s-]+/);
  const names = terms.map(term => (term ?? "").toLowerCase().replace(/[-\s]/g,""));
  return words.every(word => names.some(name => name.includes(word)));
}
export function findTypes(query: string, doc?: TypeContext): LibraryGroup[] {
  return groupsOf(doc)
    .map((group) => ({ group, types: typesIn(group.id, doc).filter(type => {
      return matchesWords(query,type.name,type.type,lettersOf(NEW_DRAWING_NAMING,type.type,doc),lettersOf(DEFAULT_NAMING,type.type,doc),builtInType(type.type,doc) && libraryWords(type.type));
    }) }))
    .filter((entry) => entry.types.length > 0);
}
