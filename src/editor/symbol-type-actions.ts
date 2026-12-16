import { isReelHub } from "../core/model";
import type { Fill, OwnType, Port, Position, Shape, Vec } from "../core/model";
import { allTypes, findStyle, partType, typeNameTaken } from "../core/parts";
import { addType, changeType, duplicateType, FluidPathConflict, setSymbol } from "../core/library";
import type { PortRenames } from "../core/library";
import { equalData } from "../core/json";
import { fillOf, isDrawn, outline } from "../core/shapes";
import { shapeAttributes } from "../core/symbol-svg";
import { grow, inRect, same } from "../core/geometry";
import { lettersFree, lettersOf, lettersProblem, MAX_LETTERS, partLabel } from "../core/names";
import type { Drawing } from "../core/states";
import { border, endpoint, nearShape, portSides } from "./symbol-geometry-actions";

export type EditMode = "new" | "own" | "symbol" | "copy";
export interface Draft { readonly mode: EditMode; readonly initial: OwnType }
export function freeValue(base: string, available: (s: string) => boolean, limit: number, separator = ""): string {
  let value = base.slice(0, limit);
  for (let n = 2; !available(value); n++) {
    const suffix = separator + n;
    value = base.slice(0, limit - suffix.length) + suffix;
  }
  return value;
}

export function startDraft(d: Drawing, mode: EditMode, source?: string, idBase = "symbol"): Draft {
  const types = allTypes(d.doc);
  const id = freeValue(idBase, v => types.every(t => t.type !== v), 64, "-");
  if (mode === "new") return { mode, initial: { id, name: "", letters: "", group: "own",
    bounds: { x0: -30, y0: -20, x1: 30, y1: 20 }, shapes: [], ports: [] } };
  if (mode === "own") {
    const own = d.doc.library?.types.find(t => t.id === source);
    if (!own) throw new Error("Choose a part type in this drawing.");
    const letters = lettersOf(d.naming,own.id,d.doc);
    return { mode, initial: letters === own.letters ? own : {...own,letters} };
  }
  const type = partType(source!, d.doc), letters = lettersOf(d.naming, type.type, d.doc);
  if (mode === "copy") {
    const name = freeValue(type.name + " copy", v => !typeNameTaken(d.doc,v), 80, " ");
    const copy = duplicateType(d, type.type, id, name, freeValue(letters, v => lettersFree(d.doc, d.naming, v), MAX_LETTERS));
    return { mode, initial: copy.drawing.doc.library!.types.at(-1)! };
  }
  const { name, group, bounds, ports, paths, positions, endsPath } = type;
  return { mode, initial: { id: type.type, name, group, bounds, ports, paths, positions, endsPath, letters, shapes: type.symbols[d.style].shapes } };
}

export function saveDraft(d: Drawing, draft: Draft, t: OwnType, renamedPorts?: PortRenames):
  {drawing: Drawing; changes: string[]; disconnected?: ReadonlyMap<string,ReadonlySet<string>>} {
  if (draft.mode === "symbol") return equalData(draft.initial.shapes, t.shapes) ? { drawing: d, changes: [] } :
    setSymbol(d, draft.initial.id, d.style, t.shapes);
  if (draft.mode === "own") {
    const id = draft.initial.id;
    let naming = d.naming;
    if (Object.hasOwn(naming.letters,id)) {
      if (t.letters === draft.initial.letters) {
        const old = d.doc.library?.types.find(type=>type.id===id);
        if (old) t = {...t,letters:old.letters};
      } else {
        const {[id]:_override,...letters} = naming.letters;
        naming = {...naming,letters};
      }
    }
    return changeType(d,id,t,renamedPorts,naming);
  }
  return addType(d, t);
}

/** Give line ends and affected parts their drawing names in the model's change list. */
export function changeReport(d: Drawing, draft: Draft, type: OwnType, changes: readonly string[]) {
  if (draft.mode === "new" || draft.mode === "copy") return [`Drag "${type.name}" from the library onto the drawing.`];
  if (!changes.length) return ["The symbol is up to date."];
  if (draft.mode === "symbol") return [`Changed the ${findStyle(d.style)!.name} symbol for ${type.name}.`];
  const names = new Map(d.doc.parts.map(p=>[p.id,partLabel(d.doc,d,p)]));
  const lines = new Map(d.doc.lines.map((line,i)=>[line.id,"line "+(i+1)]));
  const end = (side: string) => side === "from" ? "start" : "end";
  const position = (id: string) => type.positions?.find(p=>p.id===id)?.name ?? draft.initial.positions?.find(p=>p.id===id)?.name ?? id;
  return changes.map(change=>{
    let m = /^Moved the (from|to) end of (.+) with port "(.*)" of (.+)\.$/.exec(change);
    if (m) return `The ${end(m[1]!)} of ${lines.get(m[2]!) ?? m[2]} moved with port “${m[3]}” on ${names.get(m[4]!) ?? m[4]}.`;
    m = /^Left the (from|to) end of (.+) loose at (.+)\.$/.exec(change);
    if (m) return `The ${end(m[1]!)} of ${lines.get(m[2]!) ?? m[2]} is loose at ${m[3]}.`;
    m = /^Cleared the normal position "(.*)" on (.+)\.$/.exec(change);
    if (m) return `Cleared the normal position “${position(m[1]!)}” on ${names.get(m[2]!) ?? m[2]}.`;
    m = /^Set (.+) to "(.*)" in "(.*)"\.$/.exec(change);
    if (m) return `Set ${names.get(m[1]!) ?? m[1]} to “${position(m[2]!)}” in “${m[3]}”.`;
    m = /^Cleared the position of (.+) in "(.*)"\.$/.exec(change);
    if (m) return `Cleared the position of ${names.get(m[1]!) ?? m[1]} in “${m[2]}”.`;
    m = /^Renamed .+ from "(.*)" to "(.*)"\.$/.exec(change);
    return m ? `Renamed ${m[1]} to ${m[2]}.` : change;
  });
}

export function renamePort(t: OwnType, index: number, name: string): OwnType {
  const old = t.ports[index]!.name;
  if (t.ports.some((p,i)=>i !== index && p.name === name))
    throw new Error(`Another port already uses the name “${name}”.`);
  const rename = (paths: NonNullable<OwnType["paths"]>) => paths.map(path => path.map(n => n === old ? name : n));
  return { ...t, ports: t.ports.map((p, i) => i === index ? { ...p, name } : p),
    ...(t.paths && {paths:rename(t.paths)}),
    ...(t.positions && {positions:t.positions.map(p => p.paths ? {...p,paths:rename(p.paths)} : p)}) };
}

export function changePort(t: OwnType, index: number, change: Partial<Port>): OwnType {
  return { ...t, ports: t.ports.map((p, i) => i === index ? { ...p, ...change } : p) };
}

export function connectInside(t: OwnType, name: string, other: string, connect: boolean): OwnType {
  return { ...t, paths: joinPorts(t.paths ?? [t.ports.map(p => p.name)], name, other, connect) };
}

type Paths = NonNullable<OwnType["paths"]>;
function joinPorts(paths: Paths, name: string, other: string, connect: boolean): Paths {
  const a = paths.find(p => p.includes(name)) ?? [name], b = paths.find(p => p.includes(other)) ?? [other];
  if (connect) return [...paths.filter(p => p !== a && p !== b), [...new Set([...a, ...b])]];
  return paths.map(p => p === a ? p.filter(n => n !== other) : p).filter(p => p.length > 0);
}

/** Give a position its own flow paths, which start as those of the type. Without them, it follows the type. */
export function ownPaths(t: OwnType, id: string, own: boolean): OwnType {
  return { ...t, positions: t.positions!.map(p => {
    if (p.id !== id) return p;
    const { paths, ...rest } = p;
    return own ? { ...rest, paths: paths ?? t.paths ?? [t.ports.map(p => p.name)] } : rest;
  }) };
}

/** Connect two ports in one position only, or close the path between them. */
export function connectInPosition(t: OwnType, id: string, name: string, other: string, connect: boolean): OwnType {
  return { ...t, positions: t.positions!.map(p => p.id === id ? { ...p, paths: joinPorts(p.paths ?? [], name, other, connect) } : p) };
}

export function resizeBody(t: OwnType, width: number, height: number): OwnType {
  const { x0, y0 } = t.bounds;
  return { ...t, bounds: { x0, y0, x1: x0 + width * 10, y1: y0 + height * 10 } };
}
export function addPosition(t: OwnType): OwnType {
  const list = t.positions ?? [];
  const id = freeValue("position", v => list.every(p => p.id !== v), 64, "-");
  let number = 1;
  while (list.some(p => p.name.toLowerCase() === "position " + number)) number++;
  const name = "Position " + number;
  return { ...t, positions: [...list, { id, name, role: "none" }] };
}

export type PositionPreset = "Open and closed" | "Running and stopped" | "Other positions";
export function startPositions(t: OwnType, preset: PositionPreset): OwnType {
  if (t.positions?.length) return t;
  if (preset === "Other positions") return addPosition(addPosition(t));
  const valve = preset === "Open and closed";
  const positions: Position[] = valve
    ? [{id:"open", name:"Open", role:"go", normal:"NO"}, {id:"closed", name:"Closed", role:"stop", normal:"NC"}]
    : [{id:"running", name:"Running", role:"go"}, {id:"stopped", name:"Stopped", role:"stop"}];
  const shapes = t.shapes.map((s): Shape => {
    if (s.kind === "text") return s;
    if (s.kind === "polyline") return s.points.length > 3 && same(s.points[0]!,s.points.at(-1)!)
      ? {...fillableLine(s),fill:"body"} : s;
    if (s.fill !== "none") return s;
    if (s.kind === "path" && !s.closed) {
      const last = s.steps.at(-1);
      if (!last || !same(endpoint(last),s.start)) return s;
    }
    return {...s,fill:"body"};
  });
  return {...t, positions, shapes};
}
export function changePosition(t: OwnType, id: string, data: Position | null, by = 0): OwnType {
  const list = [...t.positions ?? []], i = list.findIndex(p => p.id === id);
  if (i < 0) return t;
  list.splice(i, 1);
  if (data) {
    list.splice(Math.max(0, Math.min(i + by, list.length)), 0, data);
    return { ...t, positions: list };
  }
  const shapes = t.shapes.map(s => {
    const next = { ...s };
    if (s.in) {
      if (list.length) Object.assign(next, { in: s.in.filter(p => p !== id) });
      else Reflect.deleteProperty(next, "in");
    }
    if ("fillIn" in s && s.fillIn) {
      const { [id]: _removed, ...rest } = s.fillIn;
      Object.assign(next, { fillIn: rest });
    }
    return next;
  });
  return { ...t, positions: list, shapes };
}

export interface Cause { shape?: number; port?: number; position?: string; field?: string; tool?: "port" | "line" }
export interface Finding { text: string; cause: Cause; error?: boolean }

/** Compare the visible outlines and actual fills, including the color of a position. */
function appearance(t: OwnType, p: Position): string {
  return JSON.stringify(t.shapes.filter(s => isDrawn(s, t, p.id)).map(s => {
    const fill = fillOf(s, p.id);
    return [s.kind,shapeAttributes(s,0),s.kind === "text" ? s.text : "",!!s.dash,
      fill === "body" ? p.role === "none" ? "panel" : p.role : fill];
  }));
}

export function symbolChecks(d: Drawing, draft: Draft, t: OwnType, renamedPorts?: PortRenames): Finding[] {
  const result: Finding[] = [];
  const issue = (text: string, cause: Cause, error = false) => result.push({ text, cause, error });
  if (!t.name.trim()) issue("Give the symbol a name.", { field: "Name" }, true);
  if (t.bounds.x1 <= t.bounds.x0 || t.bounds.y1 <= t.bounds.y0)
    issue("Give the body a positive width and height.", { field: t.bounds.x1 <= t.bounds.x0 ? "Width":"Height" }, true);
  if (draft.mode !== "symbol") {
    if (lettersProblem(t.letters)) issue("Enter one to six characters for the name letters, without spaces.", { field: "Letters for names" }, true);
    const taken = allTypes(d.doc).find(p => p.type !== t.id && lettersOf(d.naming, p.type, d.doc).toUpperCase() === t.letters.toUpperCase());
    if (taken) issue(`${taken.name} already uses the letters “${t.letters}”.`, { field: "Letters for names" }, draft.mode !== "own" || t.letters !== draft.initial.letters);
  }
  if (!t.shapes.length) issue("Draw at least one shape.", { tool: "line" }, true);
  const room = grow(t.bounds, 0.011);
  t.shapes.forEach((s, i) => {
    if (outline(s).some(p => !inRect(p, room))) issue(`Shape ${i+1} extends outside the body.`, { shape: i }, true);
  });
  if (!t.ports.length) {
    if (portSides(t.bounds).length) issue("The symbol has no port.", { tool:"port" });
    else issue("The symbol has no port. Resize the body so an edge meets the 10-unit port grid.",{field:"Width"});
  }
  t.ports.forEach((p, i) => {
    const [x, y] = p.at, b = t.bounds;
    const good = p.direction[0] === -1 && x === b.x0 || p.direction[0] === 1 && x === b.x1 ||
      p.direction[1] === -1 && y === b.y0 || p.direction[1] === 1 && y === b.y1;
    if (!inRect(p.at, b) || (!good && !isReelHub(t.basedOn ?? t.id,p.name)) || x%10 || y%10)
      issue(`Move port “${p.name}” onto the body border.`, { port: i }, true);
    if (!p.name.trim()) issue("Give the port a name.", { port:i }, true);
    if (t.ports.slice(0,i).some(q=>q.name===p.name)) issue(`Two ports have the name “${p.name}”. Choose another name.`,{port:i},true);
    if (t.ports.slice(0,i).some(q=>q.at[0]===x && q.at[1]===y)) issue(`Port “${p.name}” shares a place with another port. Move one along the border.`,{port:i},true);
    if (!t.shapes.some(s => nearShape(s, p.at, 2, false))) issue(`Port “${p.name}” has no symbol line near it.`, { port: i });
  });
  const looks = new Map<string, Position>();
  for (const p of t.positions ?? []) {
    if (p.role === "none" && t.shapes.some(s => isDrawn(s,t,p.id) && fillOf(s,p.id) === "body"))
      issue(`The position "${p.name}" has no color, so the fill does not show there. Set its meaning to green or red.`, {position:p.id,field:"Meaning"});
    if (!p.name.trim()) issue("Give the position a name.",{position:p.id},true);
    if (t.positions!.some(q=>q!==p && q.name.toLowerCase()===p.name.toLowerCase()))
      issue(`Two positions have the name “${p.name}”. Choose another name.`,{position:p.id},true);
    if (p.normal !== undefined && (!p.normal.trim() || t.positions!.some(q=>q!==p && q.normal===p.normal)))
      issue(`Give “${p.name}” a distinct normal position label.`,{position:p.id},true);
    const key = appearance(t, p), previous = looks.get(key);
    if (previous) issue(`“${previous.name}” and “${p.name}” look the same.`, { position: p.id });
    else looks.set(key, p);
  }
  // The model alone decides whether Save is available. It also checks consequences for installed parts.
  try {
    const saved = saveDraft(d, draft, t, renamedPorts);
    if (saved.disconnected) {
      for (const [port,lines] of saved.disconnected) {
        issue(`Saving disconnects ${lines.size} ${lines.size===1?"line":"lines"} from port ${port}.`,{});
      }
    }
    return result.map(item => ({ ...item, error: false }));
  } catch (error) {
    if (error instanceof FluidPathConflict) {
      issue(error.message,{port:t.ports.findIndex(p=>p.name===error.port)},true);
    } else if (!result.some(item => item.error)) {
      const raw = (error as Error).message;
      const port = raw.match(/\.ports\[(\d+)\]/), shape = raw.match(/\.shapes\[(\d+)\]/);
      const human = raw.replace(/the (?:changed|new) (?:type|symbol)\.shapes\[(\d+)\]/g, (_, n) => "shape " + (Number(n)+1))
        .replace(/the (?:changed|new) type\.ports\[(\d+)\]/g, (_, n) => "port " + (Number(n)+1))
        .replace(/the (?:changed|new) type\./g, "the symbol’s ");
      issue(human, port ? { port: Number(port[1]) } : shape ? { shape: Number(shape[1]) } : { field: "Name" }, true);
    }
    return result;
  }
}

export function addPortAt(t: OwnType, p: Vec): OwnType {
  const name = nextPortName(t.ports);
  return { ...t, ports: [...t.ports, { name, ...border(t.bounds, p) }] };
}

export function nextPortName(ports: readonly Port[]): string {
  const used = new Set(ports.map(p => p.name));
  for (let i = 1; ; i++) {
    let name = "";
    for (let n = i; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    if (!used.has(name)) return name;
  }
}

export function patchShape(t: OwnType, index: number, shape: Shape): OwnType {
  return { ...t, shapes: t.shapes.map((s, i) => i === index ? shape : s) };
}

export function setFill(t: OwnType, i: number, fill: Fill, position?: string): OwnType {
  const s = t.shapes[i]!;
  if (s.kind === "text") return t;
  const shape = s.kind === "polyline" ? fillableLine(s) : s;
  const { fillIn, ...base } = shape;
  return patchShape(t,i,position ? {...base,fillIn:{...fillIn,[position]:fill}} : {...base,fill});
}

function fillableLine({points,kind:_kind,...base}: Extract<Shape,{kind:"polyline"}>): Extract<Shape,{kind:"path"}> {
  return {...base,kind:"path",start:points[0]!,steps:points.slice(1),fill:"none"};
}

export function showShapeIn(t: OwnType, i: number, position: string, on: boolean): OwnType {
  const s = t.shapes[i]!, ids = (t.positions ?? []).map(p=>p.id);
  const shown = ids.filter(id => id === position ? on : !s.in || s.in.includes(id));
  const {in:_in,...rest} = s;
  return patchShape(t,i,shown.length === ids.length ? rest : {...rest,in:shown});
}
