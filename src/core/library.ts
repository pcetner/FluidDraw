// Each edit returns one drawing for App.commitDrawing, including its states
// and naming table. An invalid edit throws before the caller changes anything.
import type { ChangedSymbol, Document, End, Line, OwnType, Shape, StyleId, TypeLibrary } from "./model";
import { MAX_COORDINATE } from "./file";
import { portPosition, same } from "./geometry";
import { equalData } from "./json";
import { connectedLines, findFluid, lettersFree, partLabel, partNames, settle, sharedPorts } from "./names";
import { allTypes, partType, partTypes } from "./parts";
import { MAX_TYPES, readOwnType, readSymbol } from "./read-library";
import { positionOf } from "./states";
import type { Drawing } from "./states";

const empty: TypeLibrary = { types: [], symbols: [] };

function withLibrary(doc: Document, library: TypeLibrary): Document {
  const { library: _old, ...rest } = doc;
  return library.types.length || library.symbols.length ? { ...rest, library } : rest;
}

function checkType(drawing: Drawing, type: OwnType, old?: OwnType, naming = drawing.naming) {
  const taken = allTypes(drawing.doc).filter((t) => t.type !== old?.id);
  if (taken.some((t) => t.type === type.id)) throw new Error(`The part type identifier "${type.id}" is already in use.`);
  if (taken.some((t) => t.name.toLowerCase() === type.name.toLowerCase()))
    throw new Error(`The part type name "${type.name}" is already in use.`);
  if ((old?.letters !== type.letters || naming !== drawing.naming) && !lettersFree(drawing.doc, naming, type.letters, old?.id))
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

// A null entry identifies an original port deleted in the editor, even if its name was reused.
export type PortRenames = Readonly<Record<string,string | null>>;

function matchPorts(old: OwnType, type: OwnType, renames: PortRenames) {
  const oldForNew = new Map<string,string>();
  for (const [from,to] of Object.entries(renames)) {
    if (!old.ports.some(p=>p.name===from)) throw new Error(`The original symbol has no port named "${from}".`);
    if (to === null) continue;
    if (!type.ports.some(p=>p.name===to)) throw new Error(`The changed symbol has no port named "${to}".`);
    if (oldForNew.has(to)) throw new Error(`Two original ports cannot both become port "${to}".`);
    oldForNew.set(to,from);
  }
  for (const {name} of type.ports) {
    if (!oldForNew.has(name) && !Object.hasOwn(renames,name) && old.ports.some(p=>p.name===name)) oldForNew.set(name,name);
  }
  return oldForNew;
}

export class FluidPathConflict extends Error {
  constructor(part: string, fluids: string[], readonly port: string) {
    super(`${part} has ${fluids.join(" and ")} on ports that the change connects. Set one fluid on these lines first, or keep the ports apart.`);
  }
}

/** Split first, then join the occupied paths at each instance. This identifies the
 * part where the fluids meet even when one pipe runs through several changed parts. */
function joinTypeFluids(drawing: Drawing, doc: Document, old: OwnType, type: OwnType, oldForNew: Map<string,string>): Document {
  const separate: string[][] = [], joins: (readonly string[])[] = [];
  for (const path of type.paths ?? [type.ports.map(p=>p.name)]) {
    const groups = new Map<string,string[]>();
    for (const name of path) {
      const prior = oldForNew.get(name);
      if (prior === undefined) continue;
      const key = sharedPorts(old,prior)[0]!;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key)!.push(name);
    }
    separate.push(...groups.values());
    if (groups.size > 1) joins.push(path);
  }
  if (!joins.length) return doc;
  const library = doc.library!;
  const split = withLibrary(doc,{...library,types:library.types.map(t=>t===type ? {...type,paths:separate} : t)});
  const instances = doc.parts.filter(p=>p.type===type.id);
  const attached = new Map(instances.map(p=>[p.id,new Map<string,string>()]));
  for (const line of doc.lines) for (const end of [line.from,line.to]) {
    if ("part" in end) attached.get(end.part)?.set(end.port,line.id);
  }
  type Circuit = {lines: Line[]; fluids: Set<string>; fill?: string};
  const byLine = new Map<string,Circuit>();
  function circuit(id: string): Circuit {
    const known = byLine.get(id);
    if (known) return known;
    const lines = connectedLines(split,id);
    const group = {lines,fluids:new Set(lines.flatMap(l=>l.fluid === undefined ? [] : [l.fluid]))};
    for (const l of lines) byLine.set(l.id,group);
    return group;
  }
  for (const part of instances) for (const path of joins) {
    const ports = attached.get(part.id)!;
    const occupied = path.filter(name=>ports.has(name));
    if (occupied.length < 2) continue;
    const groups = [...new Set(occupied.map(name=>circuit(ports.get(name)!)))];
    if (groups.length < 2) continue;
    const fluids = [...new Set(groups.flatMap(g=>[...g.fluids]))];
    if (fluids.length > 1) {
      const names = fluids.map(id=>findFluid(drawing.fluids,id)?.name ?? id);
      throw new FluidPathConflict(partLabel(drawing.doc,drawing,part),names,occupied[0]!);
    }
    // Move smaller circuits into the largest so long runs only need a few passes.
    const joined = groups.reduce((a,b)=>a.lines.length >= b.lines.length ? a : b);
    joined.fill = fluids[0];
    if (joined.fill !== undefined) joined.fluids.add(joined.fill);
    for (const group of groups) if (group !== joined) {
      for (const line of group.lines) { byLine.set(line.id,joined); joined.lines.push(line); }
    }
  }
  const lines = doc.lines.map(line=>{
    const fluid = byLine.get(line.id)?.fill;
    return line.fluid === undefined && fluid !== undefined ? {...line,fluid} : line;
  });
  return lines.some((l,i)=>l!==doc.lines[i]) ? {...doc,lines} : doc;
}

export function changeType<T extends Drawing>(drawing: T, id: string, definition: OwnType, renamedPorts: PortRenames = {}, naming = drawing.naming) {
  const before = drawing.doc, library = before.library ?? empty;
  const old = library.types.find((t) => t.id === id);
  if (!old) throw new Error(`Choose an own type to change. "${id}" is not an own type.`);
  const checked = readOwnType(definition, "the changed type");
  const oldForNew = matchPorts(old,checked,renamedPorts);
  const newForOld = new Map([...oldForNew].map(([next,prior])=>[prior,next]));
  const type = keepFields(old, {
    ...checked, bounds: keepFields(old.bounds, checked.bounds),
    ports: checked.ports.map((p) => keepFields(old.ports.find((prior) => prior.name === oldForNew.get(p.name)), p)),
    ...(checked.positions && { positions: checked.positions.map((p) =>
      keepFields(old.positions?.find((prior) => prior.id === p.id), p, ["normal"])) }),
  }, ["paths", "basedOn", "endsPath", "positions"]);
  if (type.id !== id) throw new Error("Keep the permanent identifier when changing a part type.");
  checkType(drawing, type, old, naming);
  const disconnected = new Map<string,Set<string>>();
  if (equalData(old, type) && naming === drawing.naming && old.ports.every(p=>newForOld.get(p.name)===p.name))
    return { drawing, changes: [] as string[], disconnected };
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
      const name = newForOld.get(value.port);
      const next = name === undefined ? undefined : ports.get(name);
      if (next) {
        if (!same(previousPorts.get(value.port)!.at, next.at))
          changes.push(`Moved the ${side} end of ${line.id} with port "${value.port}" of ${part.id}.`);
        return next.name === value.port ? value : {...value,port:next.name};
      }
      const { part: _part, port, ...more } = value;
      const point = portPosition(part, port, before)!;
      if (point.some((n) => Math.abs(n) > MAX_COORDINATE))
        throw new Error(`The loose end of ${line.id} would be outside the drawing limit. Move ${part.id} closer to the origin before removing port "${port}".`);
      changes.push(`Left the ${side} end of ${line.id} loose at (${point.join(", ")}).`);
      if (!disconnected.has(port)) disconnected.set(port,new Set());
      disconnected.get(port)!.add(line.id);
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
  const names = {fluids:drawing.fluids,naming};
  const numbered = settle(joinTypeFluids(drawing,doc,old,type,oldForNew), names, { doc: before, names: drawing });
  const prior = partNames(before, drawing);
  for (const [part, name] of partNames(numbered, names)) {
    if (prior.get(part) !== name) changes.push(`Renamed ${part} from "${prior.get(part)}" to "${name}".`);
  }
  return { drawing: { ...drawing, doc: numbered, states, naming }, changes, disconnected };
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
