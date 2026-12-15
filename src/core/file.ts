// The schematic file: text that a person, a program or git can read.
//
// The file names the symbol style and carries the drawing's own types and symbol changes.
//
// "fluids" lists the fluids of the drawing, and a line names its fluid by ID.
// A part has its "number", and a "name" if the user typed one. The letters of
// the names are in "library": "naming", which has only the values that differ
// from the defaults: {} is the FluidDraw style with its own letters and the
// number range 0. A part with no "number" gets the lowest free number.
//
// `write` gives the same text for the same schematic, with one part, junction,
// line or state on each text line. `read` checks a text and gives either the
// schematic or a list of problems in plain words. `read` never throws, and it
// treats the text as untrusted.
//
// Fields that this version does not know are kept. On a part, junction, line
// or line end they stay on the object itself, so every edit that copies the
// object keeps them. At the top level they are in `more`.

import type { CloseUp, DrawingNote, Section } from "./model";
import { extraMemberIds, prepareSections } from "./section";
import { matchingBends } from "./section-offsets";
import { layout, placedMessage } from "./layout";
import { activeRecord, childRecords, readChildren, validateParentPorts } from "./child-file";
import { childLink } from "./model";
import { blockType, CHILD_TYPE, childType, isUse } from "./child";
import { newNote, validateNote } from "./notes";
import { readPartSettings } from "./part-settings";
import { instanceType } from "./part-geometry";
import type { Angle, Document, End, Junction, Line, Part, PartType, TypeLibrary, StyleId, Vec } from "./model";
import { builtInType, isJunctionEnd, isPortEnd } from "./model";
import type { Difference } from "./diff";
import type { Json, JsonObject } from "./json";
import { equalData, FORBIDDEN_NAMES, parseJson } from "./json";
import type { Fluid, Naming } from "./names";
import {
  BUILT_IN_FLUIDS, COLOR, DEFAULT_NAMING, MAX_AREA, MAX_FLUID_LETTER, MAX_FLUID_NAME, MAX_LETTERS, MAX_NAME, MAX_NUMBER,
  NEW_DRAWING_FLUIDS, NEW_DRAWING_NAMING, duplicatePartNames, findFluid, findNameStyle, lettersProblem, nameStyles, settle,
} from "./names";
import { DEFAULT_STYLE, allTypes, findStyle, normalPositionsOf, partTypes, positionsOf, styles } from "./parts";
import { readTypeLibrary, reservedType } from "./read-library";
import type { State } from "./states";
import { readLevel } from "./levels";
import type { Level } from "./levels";
import { DEFAULT_STATE_NAME, MAX_STATE_NAME, newState } from "./states";
import type { Field, ValueEntry, Values } from "./values";
import { addMark, atmospherePsia, fields, LINE_FIELDS, marksOf, partFields, PART_FIELDS, setAtmosphere, valueEntry } from "./values";
import { checkRevisionBlocks, isRevision } from "./revision";
import { DEFAULT_ATMOSPHERE_PSIA, readFlowRate, readValue } from "./units";

export type { Json, JsonObject } from "./json";

export const FORMAT = "fluiddraw";
export const VERSION = 1;
/** A larger text is not read. */
export const MAX_SIZE = 20 * 1024 * 1024;
export const MAX_TITLE = 200;
/** A coordinate is between -MAX_COORDINATE and MAX_COORDINATE. */
export const MAX_COORDINATE = 1e7;
export const DEFAULT_TITLE = "Untitled";

/** The highest number that an ID of each kind ever had. A new ID is higher, so no ID is used twice. */
export interface LastId { readonly part: number; readonly junction: number; readonly line: number; readonly state: number }

export interface Schematic {
  readonly title: string;
  /** The symbol style of the drawing. */
  readonly style: StyleId;
  readonly lastId: LastId;
  /** The parts, junctions and lines. */
  readonly doc: Document;
  /** The named states. The first is the Default State. */
  readonly states: readonly State[];
  /** The fluids that a line can have. An empty list is valid. */
  readonly fluids: readonly Fluid[];
  /** How the parts get their names. In the file it is `library.naming`. */
  readonly naming: Naming;
  /** Saved revision blocks and any earlier reserved entries. */
  readonly revisions: readonly Json[];
  readonly children: readonly Json[];
  /** Reserved records, field order and unknown library fields. Active definitions live in doc.library. */
  readonly library: JsonObject;
  /** Top-level fields that this version does not know. */
  readonly more: JsonObject;
}

export type ReadResult =
  | { readonly ok: true; readonly file: Schematic; readonly message?: string }
  | { readonly ok: false; readonly problems: readonly string[] };

const defaultLibrary = (): JsonObject => ({ types: [], symbols: [], naming: {} });

/** A new, empty schematic. */
export function newSchematic(title: string = DEFAULT_TITLE): Schematic {
  return {
    title,
    style: DEFAULT_STYLE,
    lastId: { part: 0, junction: 0, line: 0, state: 1 },
    doc: { parts: [], junctions: [], lines: [] },
    states: [newState("s1", DEFAULT_STATE_NAME)],
    fluids: NEW_DRAWING_FLUIDS, naming: NEW_DRAWING_NAMING, revisions: [], children: [],
    library: { ...defaultLibrary(), naming: { style: NEW_DRAWING_NAMING.style } },
    more: {},
  };
}

// ----------------------------------------------------------------- write

const TOP = ["format", "version", "title", "style", "lastId", "fluids", "atmosphericPressure", "extraMarks", "drawingNotes", "sections", "closeUp", "parts", "junctions", "lines", "states", "revisions", "children", "library"];
const LAST_ID = ["part", "junction", "line", "state"] as const;
const PART_PROPERTIES = ["id", "type", "number", "name", "at", "angle", "normal", "mirrored", "tank", "connectorName", "symbolSize", "visibleLength", "parentPort", "namePosition"];
const PART = [...PART_PROPERTIES,...PART_FIELDS];
const FLUID = ["id", "name", "letter", "color"];
const NAMING = ["style", "letters", "area"];
const STATE = ["id", "name", "set", "levels", "flows"];
const JUNCTION = ["id", "at"];
const LINE = ["id", "from", "to", "bends", "fluid", ...LINE_FIELDS];
const END = ["part", "port", "junction", "point", "parentPort", "use"];

/** Field lists used by the writer and the pasteable format reference. */
export const fileFields = {
  Drawing: TOP, "Last identifiers": LAST_ID, Fluid: FLUID, Part: PART,
  Section: ["id","name","members","extraMembers","outline","collapsed","box","portNames","bends"],
  "Close-up offsets": ["at","size","bends","from","to"] satisfies (keyof CloseUp)[],
  Note: ["id","kind","at","width","height","fill","stroke","weight","dashed","noOutline","textPosition","textSize","text","layer"], Junction: JUNCTION, Line: LINE,
  "End alternatives": END, State: STATE, Library: Object.keys(defaultLibrary()), Naming: NAMING,
  "Value entry": ["value", "marks"] satisfies (keyof ValueEntry)[],
  Revision: ["label", "date", "author", "changes", "content", "snapshot", "drawingId"],
  "Revision snapshot": ["parts", "junctions", "lines", "states", "fluids", "children", "fields", "header"],
  "Parent port": ["id","name"],
  "Child use": ["kind","id","drawingId","revision","date","check","copy","display","states","layout"],
  "Child copy": ["kind","copy","drawing"],
};

type Pair = readonly [name: string, text: string];

const quote = (text: string): string => JSON.stringify(text);

/** A coordinate with no float noise: at most 6 decimals, and never -0. */
export function fileCoordinate(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}
export const layoutPoint = (v: unknown): v is Vec => Array.isArray(v) && v.length === 2 &&
  v.every(n => typeof n === "number" && Math.abs(n) <= MAX_COORDINATE && fileCoordinate(n) === n);
const position = (p: Vec): string => `[${fileCoordinate(p[0])}, ${fileCoordinate(p[1])}]`;

/** Any value on one text line. */
function compact(value: Json): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${(value as readonly Json[]).map(compact).join(", ")}]`;
  return object(unknown(value as JsonObject, []));
}
const object = (pairs: readonly Pair[]): string => `{${pairs.map(([name, text]) => `${quote(name)}: ${text}`).join(", ")}}`;

/** The fields of an object that are not in `known`, in their order. */
function unknown(item: object, known: readonly string[], values: readonly string[] = []): Pair[] {
  const out: Pair[] = [];
  for (const [name, value] of Object.entries(item)) {
    if (value !== undefined && !known.includes(name) && !values.includes(name)) out.push([name, compact(value as Json)]);
  }
  return out;
}

const fluidText = (fluid: Fluid): string => object([
  ["id", quote(fluid.id)], ["name", quote(fluid.name)], ["letter", quote(fluid.letter)],
  ...(fluid.color !== undefined ? [["color", quote(fluid.color)] as const] : []),
  ...unknown(fluid, FLUID),
]);
/** Only the values that differ from the defaults, so the naming of a plain drawing is {}. */
const namingText = (naming: Naming): string => object([
  ...(naming.style !== DEFAULT_NAMING.style ? [["style", quote(naming.style)] as const] : []),
  ...(Object.keys(naming.letters).length > 0 ? [["letters", compact(naming.letters as JsonObject)] as const] : []),
  ...(naming.area !== DEFAULT_NAMING.area ? [["area", String(naming.area)] as const] : []),
  ...unknown(naming, NAMING),
]);
/** Keep each port, position and shape on its own line for readable changes. */
function definitionText(item: object): string {
  const fields = Object.entries(item).filter(([, value]) => value !== undefined).map(([key, value]) => {
    const text = ["ports", "positions", "shapes"].includes(key) && Array.isArray(value) && value.length
      ? `[\n${value.map((v) => "          " + compact(v)).join(",\n")}\n        ]` : compact(value);
    return `        ${quote(key)}: ${text}`;
  });
  return `{\n${fields.join(",\n")}\n      }`;
}
function libraryText(library: JsonObject, naming: Naming, definitions?: TypeLibrary): string {
  const fields = new Map(Object.entries(library).map(([name, value]) =>
    [name, name === "naming" ? namingText(naming) : compact(value)]));
  if (definitions) {
    for (const key of ["types", "symbols"] as const) {
      const saved = library[key];
      const rows = [...(isList(saved) ? saved.map(compact) : []), ...definitions[key].map(definitionText)];
      if (rows.length) fields.set(key, `[\n${rows.map((r) => "      " + r).join(",\n")}\n    ]`);
    }
  }
  fields.set("naming", namingText(naming));
  return object([...fields]);
}
function valueFields(item: Values, keys: readonly Field[]): Pair[] {
  return keys.flatMap((key): Pair[] => {
    const entries = item[key]?.map((entry) => {
      const { value, marks, ...other } = entry;
      return !marks.length && !Object.keys(other).length ? quote(value)
        : compact({ value, ...(marks.length ? { marks } : {}), ...other });
    });
    return entries?.length ? [[key, entries.length === 1 ? entries[0]! : `[${entries.join(", ")}]`]] : [];
  });
}
function partText(part: Part, doc: Document): string {
  const keys = partFields(part.type,doc,part);
  return object([
    ["id", quote(part.id)], ["type", quote(part.type)],
    ...(part.number !== undefined ? [["number", String(part.number)] as const] : []),
    ...(part.name !== undefined ? [["name", quote(part.name)] as const] : []),
    ...(part.namePosition !== undefined ? [["namePosition", quote(part.namePosition)] as const] : []),
    ["at", position(part.at)],
    ...(part.angle ? [["angle", String(part.angle)] as const] : []),
    ...(part.normal !== undefined ? [["normal", quote(part.normal)] as const] : []),
    ...(["mirrored","tank","connectorName","symbolSize","visibleLength","parentPort"] as const).flatMap((key): Pair[] =>
      part[key] === undefined ? [] : [[key, compact(part[key] as unknown as Json)]]),
    ...valueFields(part, keys), ...unknown(part, PART_PROPERTIES, keys),
  ]);
}
const junctionText = (junction: Junction): string =>
  object([["id", quote(junction.id)], ["at", position(junction.at)], ...unknown(junction, JUNCTION)]);
const endText = (end: End): string => object([
  ...(isPortEnd(end) ? [["part", quote(end.part)] as const, ["port", quote(end.port)] as const]
    : isJunctionEnd(end) ? [["junction", quote(end.junction)] as const]
    : [["point", position(end.point)] as const]),
  ...("point" in end && end.parentPort ? [["parentPort",compact(end.parentPort as unknown as Json)] as const] : []),
  ...("point" in end && end.use ? [["use",quote(end.use)] as const] : []),
  ...unknown(end, END),
]);
const lineText = (line: Line): string => object([
  ["id", quote(line.id)], ["from", endText(line.from)], ["to", endText(line.to)],
  ["bends", `[${line.bends.map(position).join(", ")}]`],
  ...(line.fluid !== undefined ? [["fluid", quote(line.fluid)] as const] : []),
  ...valueFields(line, LINE_FIELDS), ...unknown(line, LINE),
]);
const stateText = (state: State): string => object([
  ["id", quote(state.id)], ["name", quote(state.name)],
  ["set", object(Object.entries(state.set).map(([part, position]) => [part, quote(position)] as const))],
  ...(state.levels ? [["levels",compact(state.levels)] as const] : []),
  ...(state.flows ? [["flows",object(Object.entries(state.flows).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([id,rate]) => [id,quote(rate)] as const))] as const] : []),
  ...unknown(state, STATE),
]);

/** A list with one entry on each text line. */
const rows = (entries: readonly string[]): string =>
  entries.length === 0 ? "[]" : `[\n${entries.map((entry) => `    ${entry}`).join(",\n")}\n  ]`;

function revisionText(blocks: readonly Json[]): string {
  if (!blocks.some(isRevision)) return rows(blocks.map(compact));
  const text = blocks.map(block => {
    if (!isRevision(block)) return compact(block);
    return "{\n" + Object.entries(block).map(([key, value]) => {
      const body = key === "content" && block.content.length
        ? "[\n" + block.content.map(row => "        " + compact(row)).join(",\n") + "\n      ]" : compact(value);
      return "      " + quote(key) + ": " + body;
    }).join(",\n") + "\n    }";
  });
  // Put the separator on the new line so the previous block stays byte-for-byte identical.
  return "[\n    " + text.map((block, i) => {
    if (!i) return block;
    const separator = !isRevision(blocks[i - 1]!) && !isRevision(blocks[i]!) ? ",\n    " : "\n    ,";
    return separator + block;
  }).join("") + "\n  ]";
}

/** The text of a schematic file. The same schematic always gives the same text. */
export function write(file: Schematic, embeddedChildren?: readonly Json[]): string {
  const { doc } = file;
  const atmosphere = atmospherePsia(doc.atmosphericPressure);
  const fields: Pair[] = [
    ["format", quote(FORMAT)],
    ["version", String(VERSION)],
    ["title", quote(file.title)],
    ["style", quote(file.style)],
    ["lastId", object([
      ...LAST_ID.map((kind) => [kind, String(file.lastId[kind])] as const),
      ...unknown(file.lastId, LAST_ID),
    ])],
    ["fluids", rows(file.fluids.map(fluidText))],
    ...(doc.atmosphericPressure && (!atmosphere.ok || atmosphere.value !== DEFAULT_ATMOSPHERE_PSIA)
      ? [["atmosphericPressure", quote(doc.atmosphericPressure)] as const] : []),
    ...(doc.extraMarks?.length ? [["extraMarks", compact(doc.extraMarks)] as const] : []),
    ...(doc.notes ? [["drawingNotes", rows(doc.notes.map(n => compact(n as unknown as Json)))] as const] : []),
    ...(doc.sections ? [["sections", rows(doc.sections.map(s => compact(s as unknown as Json)))] as const] : []),
    ...(doc.closeUp ? [["closeUp", JSON.stringify(doc.closeUp)] as const] : []),
    ["parts", rows(doc.parts.map(p => partText(p,doc)))],
    ["junctions", rows(doc.junctions.map(junctionText))],
    ["lines", rows(doc.lines.map(lineText))],
    ["states", rows(file.states.map(stateText))],
    ["revisions", revisionText(file.revisions)],
    ["children", rows((embeddedChildren ?? childRecords(file)).map(compact))],
    ["library", libraryText(file.library, file.naming, doc.library)],
    ...unknown(file.more, TOP),
  ];
  return `{\n${fields.map(([name, text]) => `  ${quote(name)}: ${text}`).join(",\n")}\n}\n`;
}

/** The canonical file lines for one item in a comparison. */
export function differenceLines(file: Schematic, change: Difference): string {
  const {entity, id, field} = change;
  function row<T extends {id: string}>(items: readonly T[], print: (item: T) => string) {
    const found = items.find(item => item.id === id);
    return found ? print(found) : "";
  }
  switch (entity) {
    case "section": return row(file.doc.sections ?? [], s => compact(s as unknown as Json));
    case "note": return row(file.doc.notes ?? [], n => compact(n as unknown as Json));
    case "part": {
      const part = file.doc.parts.find(p=>p.id===id);
      if (!part) return "";
      const link = part.type===CHILD_TYPE && childRecords(file).find(record=>isObject(record) && record.kind==="child-use" && record.id===id);
      return partText(part,file.doc)+(link ? "\n"+compact(link) : "");
    }
    case "line": return row(file.doc.lines, lineText);
    case "junction": return row(file.doc.junctions, junctionText);
    case "state": return row(file.states, stateText);
    case "fluid": return row(file.fluids, fluidText);
    case "type": return row(file.doc.library?.types ?? [], definitionText);
    case "symbol": {
      const symbol = file.doc.library?.symbols.find(s => s.type + "/" + s.style === id);
      return symbol ? definitionText(symbol) : "";
    }
    case "drawing": {
      const lines = write({...file, revisions: []}).split("\n");
      const start = lines.findIndex(s => s.startsWith("  " + quote(field ?? "") + ":"));
      if (start < 0) return "";
      let end = start + 1;
      while (end < lines.length && !lines[end]!.startsWith("}") && !/^  "/.test(lines[end]!)) end++;
      return lines.slice(start, end).join("\n");
    }
  }
}

// ------------------------------------------------------------------ read

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: Json | undefined): value is readonly Json[] => Array.isArray(value);
const has = (item: JsonObject, name: string): boolean => Object.hasOwn(item, name);

/** A value in a few words, for a message. */
function show(value: Json | undefined): string {
  if (value === undefined) return "missing";
  if (isList(value) && value.length > 4) return `a list of ${value.length} entries`;
  if (isObject(value) && Object.keys(value).length > 5) return "an object";
  const text = compact(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export { ID as FILE_ID };
const COUNTED_ID = /^([pjl])([1-9]\d{0,14})$/;
const COUNTED_STATE = /^s([1-9]\d{0,14})$/;
const COUNTER: Readonly<Record<string, keyof LastId>> = { p: "part", j: "junction", l: "line" };

export function reserveItemId(counts: Record<keyof LastId,number>, id: string): void {
  const match = COUNTED_ID.exec(id);
  if (!match) return;
  const kind = COUNTER[match[1]!]!;
  counts[kind] = Math.max(counts[kind], Number(match[2]));
}

const named = (names: readonly string[]): string => {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
};
const portsOf = (type: PartType): string =>
  type.ports.length === 1 ? `only the port ${named(type.ports.map((p) => p.name))}` : `the ports ${named(type.ports.map((p) => p.name))}`;

type Kind = "note" | "part" | "junction" | "line";

class Reader {
  readonly problems: string[] = [];
  /** Which kinds of item use each ID, in file order. */
  private readonly uses = new Map<string, Kind[]>();

  /** The ID of an item, or undefined with a problem. */
  id(raw: JsonObject, kind: Kind, place: string): string | undefined {
    const id = raw["id"];
    if (id === undefined) {
      this.problems.push(`${place}: the ${kind} has no "id". Give it an ID that no other part, junction or line has, for example "${kind[0]}7".`);
      return undefined;
    }
    if (typeof id !== "string" || !ID.test(id) || FORBIDDEN_NAMES.has(id)) {
      this.problems.push(`${place}: the ID ${show(id)} is not allowed. An ID is text of 1 to 64 letters, digits, "-" or "_", for example "${kind[0]}7".`);
      return undefined;
    }
    const list = this.uses.get(id);
    if (list) list.push(kind); else this.uses.set(id, [kind]);
    return id;
  }

  /** A position, or undefined with a problem. */
  position(value: Json | undefined, place: string, name: string): Vec | undefined {
    if (value === undefined) {
      this.problems.push(`${place}: has no "${name}". Add a position, for example "${name}": [200, 100].`);
      return undefined;
    }
    return this.point(value, `${place}: "${name}"`);
  }

  point(value: Json, what: string): Vec | undefined {
    if (!isList(value) || value.length !== 2 || typeof value[0] !== "number" || typeof value[1] !== "number"
      || !Number.isFinite(value[0]) || !Number.isFinite(value[1])) {
      this.problems.push(`${what} must be a position of two numbers such as [200, 100], but it is ${show(value)}.`);
      return undefined;
    }
    if (Math.abs(value[0]) > MAX_COORDINATE || Math.abs(value[1]) > MAX_COORDINATE) {
      this.problems.push(`${what} is ${show(value)}, which is too far away. A coordinate must be between -${MAX_COORDINATE} and ${MAX_COORDINATE}.`);
      return undefined;
    }
    return [value[0], value[1]];
  }

  duplicates(): void {
    for (const [id, kinds] of this.uses) {
      if (kinds.length < 2) continue;
      const by = kinds.map((kind) => `a ${kind}`);
      const times = kinds.length === 2 ? "twice" : `${kinds.length} times`;
      this.problems.push(`The ID "${id}" is used ${times}: by ${by.slice(0, -1).join(", ")} and ${by.at(-1)}. Every part, junction and line needs its own ID. Change all but one.`);
    }
  }

  ids(): IterableIterator<string> { return this.uses.keys(); }
}

/** A top-level list. Undefined with a problem if it is not a list. */
function listField(top: JsonObject, name: string, fallback: readonly Json[], problems: string[]): readonly Json[] {
  const value = top[name];
  if (value === undefined) return fallback;
  if (isList(value)) return value;
  problems.push(`"${name}" must be a list in square brackets, for example "${name}": [], but it is ${show(value)}.`);
  return fallback;
}

/** The entries of a list that are objects. Other entries give a problem. */
function* objects(list: readonly Json[], name: string, example: string, problems: string[]): Generator<[JsonObject, string]> {
  for (const [index, raw] of list.entries()) {
    const place = `"${name}", entry ${index + 1}`;
    if (isObject(raw)) yield [raw, place];
    else problems.push(`${place}: must be an object in braces such as ${example}, but it is ${show(raw)}.`);
  }
}

const endShape = 'one of {"part": "p1", "port": "out"}, {"junction": "j1"} and {"point": [200, 100]}';

export function parseFileText(text: string, exactNumbers = false): ReturnType<typeof parseJson> {
  if (typeof text !== "string") return { ok: false, problems: ["The file has no text."] };
  if (text.length > MAX_SIZE) {
    return { ok: false, problems: [`The file is too large: ${(text.length / 1024 / 1024).toFixed(1)} MB. FluidDraw opens files of up to ${MAX_SIZE / 1024 / 1024} MB.`] };
  }
  return parseJson(text, exactNumbers);
}

/** Decode a drawing from records already checked by the JSON reader. */
export function decodeDrawing(top: Json, childCopies?:ReadonlyMap<number,Schematic>): ReadResult {
  if (!isObject(top)) {
    return { ok: false, problems: [`A FluidDraw file is one object in braces: { ... }. This file is ${isList(top) ? "a list" : `only the value ${show(top)}`}.`] };
  }

  // What kind of file this is. Nothing else is checked if this is wrong.
  const first: string[] = [];
  if (top["format"] === undefined) first.push(`The file has no "format" field, so it is not a FluidDraw file. A FluidDraw file has "format": "${FORMAT}".`);
  else if (top["format"] !== FORMAT) first.push(`"format" is ${show(top["format"])}, so this is not a FluidDraw file. A FluidDraw file has "format": "${FORMAT}".`);
  const version = top["version"];
  if (version === undefined) first.push(`The file has no "version" field. Add "version": ${VERSION}.`);
  else if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    first.push(`"version" must be a whole number such as ${VERSION}, but it is ${show(version)}.`);
  } else if (version > VERSION && first.length === 0) {
    first.push(`This file was made by a newer FluidDraw (file version ${version}). This FluidDraw opens file version ${VERSION} only. Get the newest FluidDraw, then open the file again.`);
  }
  if (first.length > 0) return { ok: false, problems: first };

  const reader = new Reader();
  const problems = reader.problems;

  let title = DEFAULT_TITLE;
  if (typeof top["title"] === "string") {
    title = top["title"];
    if (title.length > MAX_TITLE) problems.push(`"title" has ${title.length} characters. Use ${MAX_TITLE} characters or fewer.`);
  } else if (top["title"] !== undefined) {
    problems.push(`"title" must be text in double quotes, but it is ${show(top["title"])}.`);
  }

  // The symbol style. A file from before the styles has none, and opens in the FluidDraw style.
  let style = DEFAULT_STYLE;
  const rawStyle = top["style"];
  if (rawStyle !== undefined) {
    const known = findStyle(rawStyle);
    if (known) style = known.id;
    else problems.push(`"style" is ${show(rawStyle)}, but this FluidDraw has no such symbol style. The symbol styles are ${named(styles.map((s) => s.id))}. Remove "style" to use "${DEFAULT_STYLE}".`);
  }

  const counts = { part: 0, junction: 0, line: 0, state: 0 };
  let lastIdMore: JsonObject = {};
  const rawLast = top["lastId"];
  if (isObject(rawLast)) {
    lastIdMore = rawLast;
    for (const kind of LAST_ID) {
      const n = rawLast[kind];
      if (n === undefined) continue;
      if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) counts[kind] = n;
      else problems.push(`"lastId": "${kind}" must be a whole number that is 0 or more, but it is ${show(n)}.`);
    }
  } else if (rawLast !== undefined) {
    problems.push(`"lastId" must be an object such as {"part": 0, "junction": 0, "line": 0, "state": 1}, but it is ${show(rawLast)}.`);
  }

  // Fluids
  const ownFluids: Fluid[] = [];
  const fluidIds = new Map<string, number>();
  const rawFluids = listField(top, "fluids", [], problems);
  for (const [raw, entry] of objects(rawFluids, "fluids", '{"id": "water", "name": "Water", "letter": "W"}', problems)) {
    const rawId = raw["id"];
    let id: string | undefined;
    if (rawId === undefined) problems.push(`${entry}: the fluid has no "id". Give it an ID that no other fluid has, for example "oil".`);
    else if (typeof rawId !== "string" || !ID.test(rawId) || FORBIDDEN_NAMES.has(rawId)) {
      problems.push(`${entry}: the ID ${show(rawId)} is not allowed. An ID is text of 1 to 64 letters, digits, "-" or "_", for example "oil".`);
    } else id = rawId;
    const place = id === undefined ? entry : `fluid "${id}"`;
    const name = raw["name"], letter = raw["letter"], color = raw["color"];
    let ok = id !== undefined;
    if (name === undefined) { ok = false; problems.push(`${place}: has no "name". Add a name, for example "name": "Water".`); }
    else if (typeof name !== "string" || name.trim() === "" || name.length > MAX_FLUID_NAME) {
      ok = false;
      problems.push(`${place}: "name" is ${show(name)}, but it must be text of 1 to ${MAX_FLUID_NAME} characters, for example "Water".`);
    }
    if (letter === undefined) { ok = false; problems.push(`${place}: has no "letter". Add the letter that starts the names of its parts, for example "letter": "W".`); }
    else if (typeof letter !== "string" || lettersProblem(letter, MAX_FLUID_LETTER)) {
      ok = false;
      problems.push(`${place}: "letter" is ${show(letter)}, but it must be text of 1 to ${MAX_FLUID_LETTER} characters with no spaces, for example "W".`);
    }
    if (color !== undefined && (typeof color !== "string" || !COLOR.test(color))) {
      ok = false;
      problems.push(`${place}: "color" is ${show(color)}, but it must be a color such as "#2b6cb0". Remove "color", and FluidDraw chooses the color.`);
    }
    if (id !== undefined) fluidIds.set(id, (fluidIds.get(id) ?? 0) + 1);
    if (ok) ownFluids.push({ ...raw, id: id!, name: name as string, letter: letter as string, ...(typeof color === "string" ? { color } : {}) });
  }
  for (const [id, count] of fluidIds) {
    if (count > 1) problems.push(`The fluid ID "${id}" is used ${count === 2 ? "twice" : `${count} times`}. Every fluid needs its own ID. Change all but one.`);
  }
  const rawLines = listField(top, "lines", [], problems);
  // An empty list meant both built-ins in early files. A partial list can also refer to an implicit fluid.
  const implicit = BUILT_IN_FLUIDS.filter((f) => !fluidIds.has(f.id) && rawLines.some((l) => isObject(l) && l["fluid"] === f.id));
  const fluids = rawFluids.length === 0 ? BUILT_IN_FLUIDS : [...ownFluids, ...implicit];

  let settings: Document = { parts: [], lines: [], junctions: [] };
  const atm = top["atmosphericPressure"];
  if (atm !== undefined) {
    const result = typeof atm === "string" && setAtmosphere(settings, atm);
    if (result && result.ok) settings = result.value;
    else problems.push(`"atmosphericPressure": ${result ? result.reason : "Enter a pressure in double quotes."} For example, "14.696 psia".`);
  }
  for (const mark of listField(top, "extraMarks", [], problems)) {
    const result = typeof mark === "string" && mark.trim() === mark && addMark(settings, mark);
    if (result && result.ok) settings = result.value;
    else problems.push(`"extraMarks": ${result ? result.reason : "Give each mark a name in double quotes."} For example, ["tested"].`);
  }
  const pressure = atmospherePsia(settings.atmosphericPressure);
  const atmosphere = pressure.ok ? pressure.value : DEFAULT_ATMOSPHERE_PSIA;
  const allowedMarks = marksOf(settings);
  function readValues(raw: JsonObject, place: string, keys: readonly Field[]): Values {
    const values: Partial<Record<Field, ValueEntry[]>> = {};
    for (const key of keys) {
      const saved = raw[key];
      if (saved === undefined) continue;
      const entries = isList(saved) ? saved : [saved];
      const report = (why: string) => problems.push(`${place}: "${key}": ${why} For example, "${fields[key].example}".`);
      if (!entries.length) report("Enter a value or remove this field.");
      for (const entry of entries) {
        let value = isObject(entry) ? entry["value"] : entry;
        let marks = isObject(entry) && has(entry, "marks") ? entry["marks"] : [];
        const kind = fields[key].kind;
        if (typeof entry === "string" && kind && entry.includes("[")) {
          const inline = readValue(entry, kind, undefined, atmosphere);
          if (!inline.ok) { report(inline.reason); continue; }
          value = entry.slice(0, entry.indexOf("[")).trimEnd();
          marks = inline.value.marks;
        }
        if (typeof value !== "string") { report("Give the value as text in double quotes."); continue; }
        if (!isList(marks) || !marks.every((m): m is string => typeof m === "string")) {
          report('Give the marks as a list of names, for example ["design"].'); continue;
        }
        const parsed = valueEntry(key, value, marks, allowedMarks, atmosphere);
        if (!parsed.ok) { report(parsed.reason); continue; }
        (values[key] ??= []).push({ ...(isObject(entry) ? entry : {}), ...parsed.value });
      }
    }
    return values;
  }

  let library = isObject(top["library"]) ? top["library"] : defaultLibrary();
  try {
    const definitions = readTypeLibrary(library);
    if (definitions) {
      settings = { ...settings, library: definitions };
      // Only reserved records and unknown fields stay outside the editable document.
      library = { ...library, ...(isList(library.types) && { types: library.types.filter(reservedType) }),
        ...(isList(library.symbols) && { symbols: [] }) };
    }
  } catch (error) { problems.push((error as Error).message); }
  const types = new Map(allTypes(settings).map((t) => [t.type, t]));
  // Parts
  const parts: Part[] = [];
  const missing = new Set<string>();
  /** The type of each part by ID. Undefined for a part with an unknown type. */
  const partType = new Map<string, PartType | undefined>();
  for (const [raw, entry] of objects(listField(top, "parts", [], problems), "parts", '{"id": "p1", "type": "pump", "at": [200, 100]}', problems)) {
    const id = reader.id(raw, "part", entry);
    const place = id === undefined ? entry : `part "${id}"`;
    const typeName = raw["type"];
    const type = typeName === CHILD_TYPE ? blockType : typeof typeName === "string" ? types.get(typeName) : undefined;
    if (typeName === undefined) problems.push(`${place}: has no "type". Add one of the part types ${named([...types.keys()])}.`);
    else if (!type) problems.push(`${place}: "type" is ${show(typeName)}, but this FluidDraw has no such part type. The part types are ${named([...types.keys()])}.`);
    const unplaced = type && raw.at === undefined;
    const at = unplaced ? [0, 0] as Vec : reader.position(raw["at"], place, "at");
    if (unplaced && id) missing.add(id);
    const angle = raw["angle"] ?? 0;
    const angleOk = angle === 0 || angle === 90 || angle === 180 || angle === 270;
    if (!angleOk) problems.push(`${place}: "angle" is ${show(angle)}, but it must be 0, 90, 180 or 270.`);
    // The normal position: a fact about the hardware, for a type that has one.
    const normal = raw["normal"];
    let normalOk = true;
    if (normal !== undefined && type) {
      const allowed = normalPositionsOf(type.type, settings).map((position) => position.id);
      if (allowed.length === 0) {
        normalOk = false;
        problems.push(`${place}: has "normal", but a part of the type "${type.type}" has no normal position. Remove "normal".`);
      } else if (typeof normal !== "string" || !allowed.includes(normal)) {
        normalOk = false;
        problems.push(`${place}: "normal" is ${show(normal)}, but it must be ${allowed.map((name) => `"${name}"`).join(" or ")}. Remove "normal" if the normal position is not known.`);
      }
    }
    // The number of the suggested name, and a name that the user typed.
    const number = raw["number"], name = raw["name"];
    let nameOk = true;
    if (number !== undefined && (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > MAX_NUMBER)) {
      nameOk = false;
      problems.push(`${place}: "number" is ${show(number)}, but it must be a whole number from 1 to ${MAX_NUMBER}. Remove "number", and the part gets the lowest free number.`);
    }
    if (name !== undefined) {
      const flaw = typeof name !== "string" ? `"name" is ${show(name)}, but it must be text in double quotes, for example "MAIN-PUMP". Remove "name" to use the suggested name.`
        : name.trim() === "" ? `the name is empty. Give the part a name, or remove "name" to use the suggested name.`
        : name.length > MAX_NAME ? `the name has ${name.length} characters. Use ${MAX_NAME} characters or fewer.`
        : name !== name.trim() || /[\u0000-\u001f\u007f]/.test(name) ? `the name ${show(name)} has a space at an end, or a character that cannot be shown. Remove it.`
        : undefined;
      if (flaw) { nameOk = false; problems.push(`${place}: ${flaw}`); }
    }
    if (id !== undefined && !partType.has(id)) partType.set(id, type);
    if (id !== undefined && type && at && angleOk && normalOk && nameOk) {
      const { normal: _normal, number: _number, name: _name, namePosition: _position, ...rest } = raw;
      let geometry;
      const builtin = builtInType(type.type,settings);
      const shadowed = !builtin && partTypes.some(t => t.type === type.type);
      try { geometry = readPartSettings(builtin, shadowed ? {mirrored:raw.mirrored,namePosition:raw.namePosition} : raw, true); } catch (error) {
        problems.push(place + ": " + (error as Error).message);
        continue;
      }
      partType.set(id, instanceType(type, {type:type.type, ...geometry}));
      parts.push({
        ...rest, ...geometry, ...readValues(raw, place, partFields(type.type,settings,raw)), id, type: type.type, at, angle: angle as Angle,
        ...(typeof normal === "string" ? { normal } : {}),
        ...(typeof number === "number" ? { number } : {}),
        ...(typeof name === "string" ? { name } : {}),
      });
    }
  }

  if (parts.some(p=>p.type===CHILD_TYPE) || isList(top.children) && top.children.some(activeRecord)) {
    try { for (const use of readChildren(isList(top.children) ? top.children : [],parts,childCopies)) partType.set(use.id,childType(use)); }
    catch (error) { problems.push((error as Error).message); }
  }

  // Junctions
  const junctions: Junction[] = [];
  const junctionIds = new Set<string>();
  for (const [raw, entry] of objects(listField(top, "junctions", [], problems), "junctions", '{"id": "j1", "at": [200, 100]}', problems)) {
    const id = reader.id(raw, "junction", entry);
    const place = id === undefined ? entry : `junction "${id}"`;
    const at = reader.position(raw["at"], place, "at");
    if (id !== undefined) junctionIds.add(id);
    if (id !== undefined && at) junctions.push({ ...raw, id, at });
  }

  // Lines
  const lines: Line[] = [];
  const usedJunctions = new Set<string>();

  function readEnd(raw: Json | undefined, place: string, which: "from" | "to"): End | undefined {
    if (raw === undefined) {
      problems.push(`${place}: has no "${which}". Add the end of the line as ${endShape}.`);
      return undefined;
    }
    const kinds = isObject(raw) ? ["part", "junction", "point"].filter((name) => has(raw, name)) : [];
    if (!isObject(raw) || kinds.length !== 1) {
      problems.push(`${place}: "${which}" must be ${endShape}, but it is ${show(raw)}.`);
      return undefined;
    }
    if (raw.use !== undefined && (kinds[0] !== "point" || raw.use !== "supply" && raw.use !== "drain")) {
      problems.push(`${place}: the "${which}" end has an invalid use. Only a point end can have "use". Choose "supply" or "drain", or remove "use".`);
      return undefined;
    }
    if (kinds[0] === "point") {
      const point = reader.point(raw["point"]!, `${place}: "point" of "${which}"`);
      return point && { ...raw, point };
    }
    if (kinds[0] === "junction") {
      const junction = raw["junction"];
      if (typeof junction !== "string") {
        problems.push(`${place}: "junction" of "${which}" must be the ID of a junction in double quotes, but it is ${show(junction)}.`);
        return undefined;
      }
      usedJunctions.add(junction);
      if (!junctionIds.has(junction)) {
        problems.push(`${place}: "${which}" names junction "${junction}", but there is no junction "${junction}". Use the ID of a junction in "junctions", or add the junction.`);
        return undefined;
      }
      return { ...raw, junction };
    }
    const part = raw["part"], port = raw["port"];
    if (typeof part !== "string" || typeof port !== "string") {
      problems.push(`${place}: "${which}" names a part, so it needs "part" and "port" as text, for example {"part": "p1", "port": "out"}. It is ${show(raw)}.`);
      return undefined;
    }
    if (!partType.has(part)) {
      problems.push(`${place}: "${which}" names part "${part}", but there is no part "${part}". Use the ID of a part in "parts", or add the part.`);
      return undefined;
    }
    const type = partType.get(part);
    if (!type) return undefined;   // the part has its own problem
    if (!type.ports.some((p) => p.name === port)) {
      problems.push(`${place}: "${which}" names port "${port}" of part "${part}", but a part of the type "${type.type}" has ${portsOf(type)}.`);
      return undefined;
    }
    return { ...raw, part, port };
  }

  const endKey = (end: End): string | undefined =>
    isPortEnd(end) ? `p ${end.part} ${end.port}` : isJunctionEnd(end) ? `j ${end.junction}` : undefined;
  const endName = (end: End): string =>
    isPortEnd(end) ? `port "${end.port}" of part "${end.part}"` : isJunctionEnd(end) ? `junction "${end.junction}"` : "a free point";

  for (const [raw, entry] of objects(rawLines, "lines",
    '{"id": "l1", "from": {"part": "p1", "port": "out"}, "to": {"point": [300, 100]}}', problems)) {
    const id = reader.id(raw, "line", entry);
    const place = id === undefined ? entry : `line "${id}"`;
    const from = readEnd(raw["from"], place, "from"), to = readEnd(raw["to"], place, "to");
    const bends: Vec[] = [];
    let bendsOk = true;
    const rawBends = raw["bends"] ?? [];
    if (!isList(rawBends)) {
      problems.push(`${place}: "bends" must be a list of positions such as [[200, 100], [200, 160]], or [] for the automatic route, but it is ${show(rawBends)}.`);
      bendsOk = false;
    } else {
      for (const [index, bend] of rawBends.entries()) {
        const point = reader.point(bend, `${place}: bend ${index + 1} in "bends"`);
        if (point) bends.push(point); else bendsOk = false;
      }
    }
    if (!from || !to) continue;
    // Two lines can have the same two ends: a deletion that joins two pieces of pipe can leave two parallel lines.
    const a = endKey(from);
    if (a !== undefined && a === endKey(to)) {
      problems.push(`${place}: both ends are at ${endName(from)}. Move one end to another port or junction, or remove the line.`);
      continue;
    }
    const fluid = raw["fluid"];
    if (fluid !== undefined && (typeof fluid !== "string" || !findFluid(fluids, fluid))) {
      if (typeof fluid === "string" && fluidIds.has(fluid)) continue; // The declaration already has a problem.
      const available = fluids.length ? `The fluids are ${named(fluids.map((f) => f.id))}.` : "The list of fluids is empty.";
      problems.push(`${place}: "fluid" is ${show(fluid)}, but the drawing has no such fluid. ${available} Add the fluid to "fluids", or remove "fluid" from the line.`);
      continue;
    }
    const { fluid: _fluid, ...rest } = raw;
    if (id !== undefined && bendsOk) lines.push({ ...rest, ...readValues(raw, place, LINE_FIELDS), id, from, to, bends, ...(typeof fluid === "string" ? { fluid } : {}) });
  }

  for (const junction of junctionIds) {
    if (!usedJunctions.has(junction)) {
      problems.push(`junction "${junction}": no line ends at this junction. End a line here with {"junction": "${junction}"}, or remove the junction.`);
    }
  }
  const notes: DrawingNote[] = [];
  for (const [raw,place] of objects(listField(top,"drawingNotes",[],problems),"drawingNotes",'{"id":"n1","kind":"text","at":[0,0]}',problems)) {
    const id = reader.id(raw,"note",place), at = reader.position(raw.at,place,"at");
    if (!id || !at) continue;
    const kind = raw.kind as DrawingNote["kind"];
    const item = {...newNote(kind,at,id,false), ...raw, id, kind, at};
    try { validateNote(item); notes.push(item); } catch (error) { problems.push(place + ": " + (error as Error).message); }
  }
  reader.duplicates();

  // States
  const states: State[] = [];
  const lineIds = new Set(lines.map(line => line.id));
  /** The states that use each state ID and each name, in file order. */
  const stateIds = new Map<string, string[]>(), stateNames = new Map<string, string[]>();
  const note = (map: Map<string, string[]>, key: string, value: string): void => {
    const list = map.get(key);
    if (list) list.push(value); else map.set(key, [value]);
  };
  for (const [raw, entry] of objects(listField(top, "states", [], problems), "states", '{"id": "s2", "name": "Drain mode", "set": {"p1": "stopped"}}', problems)) {
    const rawId = raw["id"];
    let id: string | undefined;
    if (rawId === undefined) problems.push(`${entry}: the state has no "id". Give it an ID that no other state has, for example "s7".`);
    else if (typeof rawId !== "string" || !ID.test(rawId) || FORBIDDEN_NAMES.has(rawId)) {
      problems.push(`${entry}: the ID ${show(rawId)} is not allowed. An ID is text of 1 to 64 letters, digits, "-" or "_", for example "s7".`);
    } else id = rawId;
    const place = id === undefined ? entry : `state "${id}"`;

    const rawName = raw["name"];
    let name: string | undefined;
    if (rawName === undefined) problems.push(`${place}: has no "name". Add a name, for example "name": "Drain mode".`);
    else if (typeof rawName !== "string") problems.push(`${place}: "name" must be text in double quotes, for example "Drain mode", but it is ${show(rawName)}.`);
    else if (rawName.trim() === "") problems.push(`${place}: the name is empty. Give the state a name, for example "Drain mode".`);
    else if (rawName.length > MAX_STATE_NAME) problems.push(`${place}: the name has ${rawName.length} characters. Use ${MAX_STATE_NAME} characters or fewer.`);
    else name = rawName;

    const rawSet = raw["set"] ?? {};
    const set: { [part: string]: string } = {};
    let setOk = true;
    if (!isObject(rawSet)) {
      problems.push(`${place}: "set" must be an object of part IDs and positions such as {"p1": "stopped"}, or {} if the state sets nothing, but it is ${show(rawSet)}.`);
      setOk = false;
    } else {
      for (const [part, position] of Object.entries(rawSet)) {
        if (!partType.has(part)) {
          problems.push(`${place}: "set" names part "${part}", but there is no part "${part}". Use the ID of a part in "parts", or remove the entry.`);
          setOk = false;
          continue;
        }
        const type = partType.get(part);
        if (!type) continue;   // the part has its own problem
        const allowed = positionsOf(type.type, settings).map((p) => p.id);
        if (allowed.length === 0) {
          problems.push(`${place}: "set" gives part "${part}" a position, but a part of the type "${type.type}" has no positions. Remove the entry.`);
          setOk = false;
        } else if (typeof position !== "string" || !allowed.includes(position)) {
          problems.push(`${place}: "set" gives part "${part}" the position ${show(position)}, but a part of the type "${type.type}" has the positions ${named(allowed)}.`);
          setOk = false;
        } else set[part] = position;
      }
    }
    if (id !== undefined) note(stateIds, id, name ?? "with no name");
    if (name !== undefined) note(stateNames, name, id ?? "with no ID");
    const rawLevels = raw["levels"];
    let levels: Record<string,Level> | undefined;
    if (rawLevels !== undefined) {
      levels = {};
      if (!isObject(rawLevels)) problems.push(`${place}: Give "levels" as an object with one entry per tank ID.`);
      else for (const [part,value] of Object.entries(rawLevels)) {
        if (builtInType(partType.get(part)?.type ?? "",settings) !== "tank")
          problems.push(`${place}: The level for "${part}" needs a tank in the drawing.`);
        else try {levels[part] = readLevel(value);} catch (error) {problems.push(`${place}, tank "${part}": ${(error as Error).message}`);}
      }
    }
    const rawFlows = raw["flows"];
    if (rawFlows !== undefined) {
      if (!isObject(rawFlows)) problems.push(`${place}: Give "flows" as an object with one entry per line ID.`);
      else for (const [line,value] of Object.entries(rawFlows)) {
        if (!lineIds.has(line)) problems.push(`${place}: The flow rate for "${line}" needs a pipe in the drawing.`);
        else try {readFlowRate(value);} catch (error) {problems.push(`${place}, pipe "${line}": ${(error as Error).message}`);}
      }
    }
    if (id !== undefined && name !== undefined && setOk) states.push({ ...raw, id, name, set, ...(levels && {levels}) });
  }
  for (const [id, names] of stateIds) {
    if (names.length < 2) continue;
    problems.push(`The state ID "${id}" is used ${names.length === 2 ? "twice" : `${names.length} times`}: by the states ${named(names)}. Every state needs its own ID. Change all but one.`);
  }
  for (const [name, ids] of stateNames) {
    if (ids.length < 2) continue;
    problems.push(`The state name "${name}" is used ${ids.length === 2 ? "twice" : `${ids.length} times`}: by the states ${named(ids)}. Every state needs its own name. Change all but one.`);
  }

  const revisions = listField(top, "revisions", [], problems);
  const revisionProblem = checkRevisionBlocks(revisions);
  if (revisionProblem) problems.push(revisionProblem);
  const children = listField(top, "children", [], problems).filter(row=>!activeRecord(row));
  if (top["library"] !== undefined && !isObject(top["library"])) {
    problems.push(`"library" must be an object such as {"types": [], "symbols": [], "naming": {}}, but it is ${show(top["library"])}.`);
  }

  // How the parts get their names
  let naming = DEFAULT_NAMING;
  const rawNaming = library["naming"];
  if (isObject(rawNaming)) {
    const where = '"library": "naming":';
    const rawStyle = rawNaming["style"], rawLetters = rawNaming["letters"] ?? {}, rawArea = rawNaming["area"] ?? DEFAULT_NAMING.area;
    const nameStyle = rawStyle === undefined ? nameStyles[0] : findNameStyle(rawStyle);
    if (!nameStyle) problems.push(`${where} "style" is ${show(rawStyle)}, but this FluidDraw has no such name style. The name styles are ${named(nameStyles.map((s) => s.id))}. Remove "style" to use "${DEFAULT_NAMING.style}".`);
    const letters: { [type: string]: string } = {};
    if (!isObject(rawLetters)) problems.push(`${where} "letters" must be an object of part types and letters such as {"ball-valve": "BV"}, but it is ${show(rawLetters)}.`);
    else {
      for (const [typeName, value] of Object.entries(rawLetters)) {
        if (!types.has(typeName)) problems.push(`${where} "letters" names the part type "${typeName}", but this FluidDraw has no such part type. The part types are ${named([...types.keys()])}.`);
        else if (typeof value !== "string" || lettersProblem(value)) problems.push(`${where} the letters for "${typeName}" are ${show(value)}, but they must be text of 1 to ${MAX_LETTERS} characters with no spaces, for example "BV".`);
        else letters[typeName] = value;
      }
    }
    const areaOk = typeof rawArea === "number" && Number.isInteger(rawArea) && rawArea >= 0 && rawArea <= MAX_AREA;
    if (!areaOk) problems.push(`${where} "area" is ${show(rawArea)}, but it must be a whole number from 0 to ${MAX_AREA}. It is the first digit of every number: 1 gives 101.`);
    if (nameStyle && areaOk) naming = { ...rawNaming, style: nameStyle.id, letters, area: rawArea };
  } else if (rawNaming !== undefined) {
    problems.push(`"library": "naming" must be an object such as {} or {"style": "isa"}, but it is ${show(rawNaming)}.`);
  }

  if (problems.length > 0) return { ok: false, problems };

  // No two parts have the same name. A part with no number gets the lowest free number of its prefix.
  const names = { fluids, naming };
  const sections = has(top,"sections") ? listField(top,"sections",[],problems) : undefined;
  if (sections) {
    const invalid = (message: string): ReadResult => ({ok:false,problems:[message]});
    const ids = new Set(reader.ids()), members = new Set<string>(), outlines = new Set<string>();
    const available = extraMemberIds({notes,junctions,lines});
    const partsById = new Set(parts.map(p => p.id)), rectangles = new Set(notes.filter(n => n.kind === "rectangle").map(n => n.id));
    const point = (v: Json | undefined) => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === "number" && Math.abs(n) <= MAX_COORDINATE);
    for (const s of sections) {
      if (!isObject(s) || typeof s.id !== "string" || !ID.test(s.id) || FORBIDDEN_NAMES.has(s.id) || ids.has(s.id))
        return invalid("Give each section its own unused item identifier.");
      ids.add(s.id); reserveItemId(counts,s.id);
      if (typeof s.name !== "string" || !s.name.trim() || typeof s.collapsed !== "boolean")
        return invalid("Give the section a name and set collapsed to true or false.");
      if (!Array.isArray(s.members) || !s.members.length) return invalid("Choose at least one part for the section.");
      for (const id of s.members) {
        if (typeof id !== "string" || !partsById.has(id) || members.has(id))
          return invalid("Each section member must be a part in this drawing and belong to only one section.");
        members.add(id);
      }
      if (s.extraMembers !== undefined) {
        if (!Array.isArray(s.extraMembers) || !s.extraMembers.length)
          return invalid("Give extraMembers as a nonempty list of item identifiers.");
        for (const id of s.extraMembers) {
          if (typeof id !== "string" || !available.has(id))
            return invalid("Each extra member must be a note, a junction or a pipe with a loose end in this drawing.");
          if (members.has(id) || outlines.has(id)) return invalid("An extra member can belong to only one section.");
          members.add(id);
        }
      }
      if (s.outline !== undefined) {
        if (typeof s.outline !== "string" || members.has(s.outline) || outlines.has(s.outline) || !rectangles.has(s.outline))
          return invalid("Choose a separate rectangle note for each section outline.");
        outlines.add(s.outline);
      }
      if (s.box !== undefined && (!isObject(s.box) || !point(s.box.at) || ![s.box.width,s.box.height].every(n =>
        typeof n === "number" && n > 0 && n <= MAX_COORDINATE))) return invalid("Give the section box a center and positive dimensions in page units.");
      if (s.portNames !== undefined && (!isObject(s.portNames) || !Object.values(s.portNames).every(v => typeof v === "string")))
        return invalid("Give the section port names as text keyed by pipe identifier.");
      if (s.bends !== undefined && (!isObject(s.bends) || !Object.values(s.bends).every(v => Array.isArray(v) && v.every(point))))
        return invalid("Give the section bends as lists of points keyed by pipe identifier.");
    }
  }
  const groups = sections as unknown as Section[] | undefined;
  const saved = top.closeUp;
  if (saved !== undefined) {
    const closed = groups?.filter(s => s.collapsed) ?? [];
    if (!closed.length || !isObject(saved)) return {ok:false,problems:["Use a closeUp object only with collapsed sections."]};
    const items = new Set([...parts,...junctions,...notes,...closed].map(i => i.id));
    const frames = new Map(notes.filter(n => n.kind === "rectangle").map(n => [n.id,n]));
    const pipes = new Map(lines.map(l => [l.id,l]));
    const offset = (p: Json): p is [number,number] => Array.isArray(p) && p.length === 2 &&
      p.every(n => typeof n === "number" && Math.abs(n) <= 2*MAX_COORDINATE && n%10 === 0);
    for (const [key,map] of Object.entries(saved)) {
      if (!fileFields["Close-up offsets"].some(k => k === key) || !isObject(map))
        return {ok:false,problems:["Give closeUp offsets by item identifier under at, size, bends, from or to."]};
      for (const [id,d] of Object.entries(map)) {
        const frame = frames.get(id), pipe = pipes.get(id);
        const valid = key === "bends" ? pipe && Array.isArray(d) && d.every(offset) && matchingBends(pipe,d.length,closed) :
          offset(d) && (key === "at" ? items.has(id) : key === "size" ? frame && frame.width+d[0] > 0 && frame.height+d[1] > 0 :
            pipe && "point" in pipe[key as "from" | "to"]);
        if (!valid) return {ok:false,problems:[`Invalid closeUp ${key} for "${id}". Give offsets on the 10-unit grid for an existing item.`]};
      }
    }
  }
  const read: Document = { ...settings, ...(groups && {sections:groups}), ...(saved && {closeUp:saved as CloseUp}), ...(has(top,"drawingNotes") && {notes}), parts, junctions, lines };
  try { validateParentPorts(read); } catch (error) { problems.push((error as Error).message); }
  for (const { name, parts: ids } of duplicatePartNames(read, names)) {
    problems.push(`The name "${name}" is used ${ids.length === 2 ? "twice" : `${ids.length} times`}: by the parts ${named(ids)}. Every part needs its own name. Change the "number" or the "name" of all but one, or remove "number" there.`);
  }
  if (problems.length > 0) return { ok: false, problems };
  const numbered = settle(read, names);
  const doc = missing.size ? layout(numbered, missing, names) : numbered;
  prepareSections(doc,names);

  // No new ID can repeat an ID in use, whatever the file says.
  for (const id of reader.ids()) reserveItemId(counts,id);
  for (const id of stateIds.keys()) {
    const match = COUNTED_STATE.exec(id);
    if (match) counts.state = Math.max(counts.state, Number(match[1]));
  }
  // A file with no states gets the Default State. Its ID was never used before.
  if (states.length === 0) states.push(newState(`s${++counts.state}`, DEFAULT_STATE_NAME));

  for (const p of parts.filter(isUse)) if (Object.keys(p[childLink].states).some(id=>!states.some(s=>s.id===id)))
    problems.push("Child "+p.id+" selects a state for a missing parent state.");
  if (problems.length) return {ok:false,problems};
  const more: { [key: string]: Json } = {};
  for (const [name, value] of Object.entries(top)) if (!TOP.includes(name)) more[name] = value;

  return {
    ok: true,
    ...(missing.size && {message: placedMessage(missing.size)}),
    file: {
      title,
      style,
      lastId: { ...lastIdMore, ...counts },
      doc,
      states, fluids, naming, revisions, children, library, more,
    },
  };
}

/** Check a file text. Gives the schematic, or the problems that keep it from opening. */
export function read(text: string, exactNumbers = false): ReadResult {
  try {
    const parsed = parseFileText(text, exactNumbers);
    return parsed.ok ? decodeDrawing(parsed.value) : parsed;
  } catch (error) {
    return { ok: false, problems: [`FluidDraw could not read the file (${error instanceof Error ? error.message : String(error)}).`] };
  }
}

/** Check that an unattended save can reopen the entire drawing without loss. */
export function checkedWrite(file: Schematic) {
  const text = write(file), reopened = read(text);
  if (!reopened.ok) return reopened;
  // The editable naming object replaces the original copy in the library.
  const content = (f: Schematic) => {
    const {library, ...plain} = f.doc;
    const empty = library && !library.types.length && !library.symbols.length && Object.keys(library).length === 2;
    return {...f, doc: empty ? plain : f.doc,
      library: {...(library?.types.length && {types: []}), ...(library?.symbols.length && {symbols: []}),
        ...f.library, naming: f.naming}};
  };
  if (!equalData(content(file), content(reopened.file)) || file.doc.parts.some(p=>p.type===CHILD_TYPE) && write(reopened.file)!==text) return {ok: false,
    problems: ["This file cannot be saved without losing data. Use coordinates with at most six decimal places and preserve all file fields."]} as const;
  return {ok: true, text} as const;
}
