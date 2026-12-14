// Each edit returns one drawing for App.commitDrawing, including its states
// and naming table. An invalid edit throws before the caller changes anything.
import type { ChangedSymbol, Document, End, OwnType, Shape, StyleId, TypeLibrary } from "./model";
import { MAX_COORDINATE } from "./file";
import { portPosition, same } from "./geometry";
import { equalData } from "./json";
import { lettersFree, partLabel, partNames, settle } from "./names";
import { allTypes, partType, partTypes } from "./parts";
import { MAX_TYPES, readOwnType, readSymbol } from "./read-library";
import { positionOf } from "./states";
import type { Drawing } from "./states";

const empty: TypeLibrary = { types: [], symbols: [] };

function withLibrary(doc: Document, library: TypeLibrary): Document {
  const { library: _old, ...rest } = doc;
  return library.types.length || library.symbols.length ? { ...rest, library } : rest;
}

function checkType(drawing: Drawing, type: OwnType, old?: OwnType) {
  const taken = allTypes(drawing.doc).filter((t) => t.type !== old?.id);
  if (taken.some((t) => t.type === type.id)) throw new Error(`The part type identifier "${type.id}" is already in use.`);
  if (taken.some((t) => t.name.toLowerCase() === type.name.toLowerCase()))
    throw new Error(`The part type name "${type.name}" is already in use.`);
  if (old?.letters !== type.letters && !lettersFree(drawing.doc, drawing.naming, type.letters, old?.id))
    throw new Error(`The letters "${type.letters}" are already in use. Choose free letters for the new code.`);
}

export function addType<T extends Drawing>(drawing: T, definition: OwnType) {
  const type = readOwnType(definition, "the new type");
  checkType(drawing, type);
  const library = drawing.doc.library ?? empty;
  if (library.types.length >= MAX_TYPES) throw new Error(`Use at most ${MAX_TYPES} own types in a drawing.`);
  const doc = withLibrary(drawing.doc, { ...library, types: [...library.types, type] });
  return { drawing: { ...drawing, doc }, changes: [`Added the part type "${type.name}".`] };
}

/** Keep extensions on surviving records while allowing known optional fields to be removed. */
function keepFields<T extends object>(old: T | undefined, next: T, optional: readonly (keyof T)[] = []): T {
  if (!old || old === next) return next;
  const result = { ...old, ...next };
  for (const key of optional) if (!Object.hasOwn(next, key)) delete result[key];
  return result;
}

export function changeType<T extends Drawing>(drawing: T, id: string, definition: OwnType) {
  const before = drawing.doc, library = before.library ?? empty;
  const old = library.types.find((t) => t.id === id);
  if (!old) throw new Error(`Choose an own type to change. "${id}" is not an own type.`);
  const checked = readOwnType(definition, "the changed type");
  const type = keepFields(old, {
    ...checked, bounds: keepFields(old.bounds, checked.bounds),
    ports: checked.ports.map((p) => keepFields(old.ports.find((prior) => prior.name === p.name), p)),
    ...(checked.positions && { positions: checked.positions.map((p) =>
      keepFields(old.positions?.find((prior) => prior.id === p.id), p, ["normal"])) }),
  }, ["paths", "basedOn", "endsPath", "positions"]);
  if (type.id !== id) throw new Error("Keep the permanent identifier when changing a part type.");
  checkType(drawing, type, old);
  if (equalData(old, type)) return { drawing, changes: [] as string[] };
  const changes = [`Changed the part type "${type.name}".`];
  const instances = before.parts.filter((p) => p.type === id);
  const byId = new Map(instances.map((p) => [p.id, p]));
  const previousPorts = new Map(old.ports.map((p) => [p.name, p]));
  const ports = new Map(type.ports.map((p) => [p.name, p]));
  const positions = type.positions ?? [], first = positions[0]?.id;
  const valid = new Set(positions.map((p) => p.id));
  const parts = before.parts.map((p) => {
    if (p.type !== id || p.normal === undefined || positions.some((s) => s.id === p.normal && s.normal)) return p;
    const { normal, ...rest } = p;
    changes.push(`Cleared the normal position "${normal}" on ${p.id}.`);
    return rest;
  });
  const lines = before.lines.map((line) => {
    function end(value: End, side: string): End {
      if (!("part" in value)) return value;
      const part = byId.get(value.part);
      if (!part) return value;
      const next = ports.get(value.port);
      if (next) {
        if (!same(previousPorts.get(value.port)!.at, next.at))
          changes.push(`Moved the ${side} end of ${line.id} with port "${value.port}" of ${part.id}.`);
        return value;
      }
      const { part: _part, port, ...more } = value;
      const point = portPosition(part, port, before)!;
      if (point.some((n) => Math.abs(n) > MAX_COORDINATE))
        throw new Error(`The loose end of ${line.id} would be outside the drawing limit. Move ${part.id} closer to the origin before removing port "${port}".`);
      changes.push(`Left the ${side} end of ${line.id} loose at (${point.join(", ")}).`);
      return { ...more, point };
    }
    const from = end(line.from, "from"), to = end(line.to, "to");
    return from === line.from && to === line.to ? line : { ...line, from, to };
  });
  const states = drawing.states.map((state, i) => {
    const set = { ...state.set };
    for (const part of instances) {
      const was = positionOf(drawing.states, state.id, part, before)?.position;
      if (was !== undefined && valid.has(was)) {
        // Preserve an implicit default when the first position changes order.
        if (!i && !Object.hasOwn(set, part.id) && was !== first) set[part.id] = was;
        continue;
      }
      if (first === was) continue;
      if (first === undefined) delete set[part.id];
      else if (!i || Object.hasOwn(set, part.id)) set[part.id] = first;
      changes.push(first ? `Set ${part.id} to "${first}" in "${state.name}".` : `Cleared the position of ${part.id} in "${state.name}".`);
    }
    return equalData(set, state.set) ? state : { ...state, set };
  });
  const doc = withLibrary({ ...before, parts, lines }, { ...library, types: library.types.map((t) => t === old ? type : t) });
  const numbered = settle(doc, drawing, { doc: before, names: drawing });
  const prior = partNames(before, drawing);
  for (const [part, name] of partNames(numbered, drawing)) {
    if (prior.get(part) !== name) changes.push(`Renamed ${part} from "${prior.get(part)}" to "${name}".`);
  }
  return { drawing: { ...drawing, doc: numbered, states }, changes };
}

export class TypeInUse extends Error {
  constructor(name: string, readonly parts: readonly string[], labels: readonly string[]) {
    super(`The part type "${name}" is in use by ${labels.join(", ")}. Remove those parts before deleting the type.`);
  }
}

export function deleteType<T extends Drawing>(drawing: T, id: string) {
  const library = drawing.doc.library ?? empty;
  const type = library.types.find((t) => t.id === id);
  if (!type) throw new Error(`Choose an own type to delete. "${id}" is not an own type.`);
  const used = drawing.doc.parts.filter((p) => p.type === id);
  if (used.length) throw new TypeInUse(type.name, used.map((p) => p.id), used.map((p) => `${partLabel(drawing.doc, drawing, p)} (${p.id})`));
  const { [id]: _old, ...letters } = drawing.naming.letters;
  const doc = withLibrary(drawing.doc, { ...library, types: library.types.filter((t) => t !== type) });
  return { drawing: { ...drawing, doc, naming: { ...drawing.naming, letters } }, changes: [`Deleted the part type "${type.name}".`] };
}

export function duplicateType<T extends Drawing>(drawing: T, source: string, id: string, name: string, letters: string, style = drawing.style) {
  if (!partTypes.some((t) => t.type === source)) throw new Error("Choose a built-in type to duplicate.");
  const { group, bounds, ports, paths, positions, endsPath, symbols } = partType(source, drawing.doc);
  return addType(drawing, { id, name, letters, basedOn: source, group, bounds, ports, ...(paths && { paths }),
    ...(positions && { positions }), ...(endsPath && { endsPath }), shapes: symbols[style].shapes });
}

export function setSymbol<T extends Drawing>(drawing: T, type: string, style: StyleId, shapes: readonly Shape[]) {
  const library = drawing.doc.library ?? empty;
  const old = library.symbols.find((s) => s.type === type && s.style === style);
  const symbol: ChangedSymbol = readSymbol({ ...old, type, style, shapes }, "the changed symbol");
  if (equalData(old, symbol)) return { drawing, changes: [] as string[] };
  const symbols = old ? library.symbols.map((s) => s === old ? symbol : s) : [...library.symbols, symbol];
  return { drawing: { ...drawing, doc: withLibrary(drawing.doc, { ...library, symbols }) }, changes: [`Changed the ${style} symbol for "${type}".`] };
}

export function restoreSymbol<T extends Drawing>(drawing: T, type: string, style: StyleId) {
  const library = drawing.doc.library ?? empty;
  const symbols = library.symbols.filter((s) => s.type !== type || s.style !== style);
  if (symbols.length === library.symbols.length) throw new Error(`The drawing has no changed ${style} symbol for "${type}".`);
  return { drawing: { ...drawing, doc: withLibrary(drawing.doc, { ...library, symbols }) }, changes: [`Restored the built-in ${style} symbol for "${type}".`] };
}
