import { childLink, findLine, findPart } from "./model";
import type { End, Line, Part } from "./model";
import { lineName, nameKey, partLabel, partNames } from "./names";
import type { Schematic } from "./file";
import { isUse, parentPorts } from "./child";
import { findState } from "./states";

export function partRef(file: Schematic, ref: string): Part {
  const byId = findPart(file.doc, ref);
  if (byId) return byId;
  const matches = [...partNames(file.doc, file)].filter(([, name]) => nameKey(name) === nameKey(ref));
  if (matches.length > 1) throw new Error(`Several parts have the name "${ref}". Use one of their identifiers (${matches.map(([id]) => id).join(", ")}).`);
  if (matches[0]) return findPart(file.doc, matches[0][0])!;
  throw new Error(`There is no part "${ref}". Use a part identifier or a name listed by describe.`);
}

export function lineRef(file: Schematic, ref: string): Line {
  const line = findLine(file.doc, ref);
  if (!line) throw new Error(`There is no line "${ref}". Use a line identifier listed by describe.`);
  return line;
}

export function stateRef(file: Schematic, ref: string) {
  const state = findState(file.states, ref) ?? file.states.find((s) => s.name === ref);
  if (!state) throw new Error(`There is no state "${ref}". Choose one of ${file.states.map((s) => s.name).join(", ")}.`);
  return state;
}

export const partInfo = (file: Schematic, part: Part) => ({id: part.id, name: partLabel(file.doc, file, part)});
export function lineInfo(file: Schematic, line: Line) {
  return {id: line.id, name: lineName(file.fluids, line)};
}
export const label = (item: {name: string; id: string}) => `${item.name} (${item.id})`;

export function endName(file: Schematic, end: End): string {
  if ("part" in end) {
    const p=findPart(file.doc,end.part)!;
    const label=isUse(p) ? parentPorts(p[childLink].copy.doc).find(port=>port.id===end.port)?.name : undefined;
    return `${partLabel(file.doc, file, p)} port ${label ?? end.port}`;
  }
  if ("point" in end && end.parentPort) return "parent port "+end.parentPort.name;
  if ("point" in end && end.use) return end.use + " at (" + end.point.join(", ") + ")";
  return "junction" in end ? `junction ${end.junction}` : `free point (${end.point.join(", ")})`;
}
