// Names and numbers of parts, and the fluid of a line.
//
// Every part has a suggested name, such as WBV-001: the letter of the fluid
// (W), the letters of the part type (BV), the digit of the number range (0)
// and the number of the part (01). A part can have a typed name in its place.
// No two parts of a drawing have the same name.
//
// A line can have a fluid. A part takes the letter of its fluid from the
// lines at its ports.
//
// Every function takes a document and returns a new document. No function
// changes its input, and each returns its input when there is nothing to change.

import { instruments, fittings, reverseOsmosisUnit } from "./part-types/water-system";
import { fluidPaint, resolveColor } from "./drawing-colors";
import { connectorPartners } from "./part-settings";
import { expanded } from "./child-path";
import { hasChildren } from "./child-geometry";
import { endKey, portKey, linesByEnd } from "./connect";
import type { TypeContext, Document, Line, Part, PartType, PartTypeId, Position } from "./model";
import { builtInType, findLine, findPart, isJunctionEnd, isPortEnd } from "./model";
import { partBounds } from "./geometry";
import { allTypes, partType } from "./parts";

// ----------------------------------------------------------------- fluids

export interface Fluid {
  /** Permanent. Lines name the fluid by it. */
  readonly id: string;
  /** The name on the page, for example "Water". */
  readonly name: string;
  /** The letter in the names of parts, for example "W". */
  readonly letter: string;
  /** The colour of the lines, as "#rgb" or "#rrggbb". Without it, the page chooses a colour that fits its theme. */
  readonly color?: string;
}

/** The implicit fluids of early files. */
export const BUILT_IN_FLUIDS: readonly Fluid[] = [
  { id: "water", name: "Water", letter: "W" },
  { id: "air", name: "Compressed air", letter: "A" },
];

/** Mid-tone colours for strokes on both backgrounds. */
export const FLUID_PALETTE = [
  { name: "Blue", color: "#4885b4" }, { name: "Violet", color: "#9770c7" },
  { name: "Cyan", color: "#298d9d" }, { name: "Copper", color: "#b57142" },
  { name: "Indigo", color: "#707ac4" },
] as const;
export const NEW_DRAWING_FLUIDS: readonly Fluid[] = [
  ...BUILT_IN_FLUIDS,
  { id: "nitrogen", name: "Nitrogen", letter: "N", color: FLUID_PALETTE[2].color },
  { id: "oil", name: "Hydraulic oil", letter: "H", color: FLUID_PALETTE[3].color },
  { id: "glycol", name: "Glycol mix", letter: "G", color: FLUID_PALETTE[4].color },
];

export function addFluid(fluids: readonly Fluid[]): readonly Fluid[] {
  const taken = new Set(fluids.map((f) => f.name.toLowerCase()));
  let n = 1;
  while (findFluid(fluids, `fluid-${n}`) || taken.has(`fluid ${n}`)) n++;
  return [...fluids, { id: `fluid-${n}`, name: `Fluid ${n}`, letter: "F", color: FLUID_PALETTE[fluids.length % FLUID_PALETTE.length]!.color }];
}

/** One fluid always stays, because an empty list in a file means the built-in fluids. */
export function removeFluid(doc: Document, fluids: readonly Fluid[], id: string): readonly Fluid[] {
  if (fluids.length < 2 || !findFluid(fluids, id) || doc.lines.some((line) => line.fluid === id)) return fluids;
  return fluids.filter((fluid) => fluid.id !== id);
}

export function setFluidColor(fluids: readonly Fluid[], id: string, color: string): readonly Fluid[] {
  const old = findFluid(fluids, id);
  if (!old || old.color === color || !COLOR.test(color)) return fluids;
  return fluids.map((fluid) => fluid === old ? { ...fluid, color } : fluid);
}

export const MAX_FLUID_NAME = 60;
/** The letter of a fluid has at most this many characters. */
export const MAX_FLUID_LETTER = 3;
export const COLOR = fluidPaint;

/** The fluids of a drawing: its own, and then each built-in fluid that it does not have. */
export function withBuiltInFluids(fluids: readonly Fluid[]): readonly Fluid[] {
  const missing = BUILT_IN_FLUIDS.filter((fluid) => !fluids.some((own) => own.id === fluid.id));
  return missing.length === 0 ? fluids : [...fluids, ...missing];
}

export const findFluid = (fluids: readonly Fluid[], id: string | undefined): Fluid | undefined =>
  (id === undefined ? undefined : fluids.find((fluid) => fluid.id === id));

export function fluidColor(fluid: Fluid | undefined, water: string, air: string, token?: (key:string) => string): string | null {
  if (!fluid) return null;
  if (fluid.color === "ink") return null;
  if (fluid.color !== undefined && COLOR.test(fluid.color)) return resolveColor(fluid.color,token);
  return fluid.id === "water" ? water : fluid.id === "air" ? air : null;
}

export function lineName(fluids: readonly Fluid[], line: Line): string {
  const fluid = findFluid(fluids, line.fluid);
  return fluid ? `${fluid.name} line` : "Line";
}

// ------------------------------------------------------------ name styles

export type NameStyleId = "fluiddraw" | "fluiddraw-2" | "fluiddraw-3" | "isa" | "iso";

/** One way to name parts, with its default letters. */
export interface NameStyle {
  readonly id: NameStyleId;
  /** The name on the page. */
  readonly name: string;
  /** What the settings say about the style. */
  readonly about: string;
  /** True if a name starts with the letter of the fluid. */
  readonly fluid: boolean;
  /** The built-in types whose names never start with the letter of the fluid. */
  readonly noFluid?: readonly string[];
  /** The default letters of each part type. */
  readonly letters: Readonly<Record<PartTypeId, string>>;
  /** What the settings say about the default letters of a part type, where they do not come from the standard. */
  readonly notes: Readonly<Partial<Record<PartTypeId, string>>>;
  /** The name from the prefix, the digit of the number range and the number. */
  readonly form: (prefix: string, area: number, number: number) => string;
}

/** WBV-001: a hyphen, the digit of the number range, and the number with two digits or more. */
const hyphenForm = (prefix: string, area: number, number: number): string => `${prefix}-${area}${String(number).padStart(2, "0")}`;

const NOT_ISA = "Not from ISA-5.1";
const ISO_OTHER = "The letter for all other equipment";

const presentAbout = (own: string) => "The first letter comes from the fluid of the line. A water pump is WP, a water valve is WV, an air valve is AV, and an air solenoid valve is ASV. "
  + `A part on a line with no fluid has no first letter. ${own} always use only their own letters.`;
const waterParts = [...instruments,reverseOsmosisUnit,...fittings];
const waterLetters = Object.fromEntries(waterParts.map(t => [t.type,t.letters!]));
const earlierLetters = {
  ...waterLetters,
  "aodd-pump": "DP", "three-way-ball-valve": "TV", orifice: "OR", muffler: "MUF",
  "pump": "PU", "tank": "TK", "ball-valve": "BV", "solenoid-valve": "SV", "check-valve": "CK", "relief-valve": "RV",
  "pressure-reducing-valve": "PRV", "automated-ball-valve": "ABV", "last-chance-filter": "LCF", "water-softener": "SF",
  "pressure-gauge": "PG", "temperature-gauge": "TG", "flow-meter": "FM", "filter": "FL",
};
const secondLetters = { ...earlierLetters, "pump": "P", "aodd-pump": "P", "ball-valve": "V", "automated-ball-valve": "V", "three-way-ball-valve": "V", "last-chance-filter": "STR" };
export const nameStyles: readonly NameStyle[] = [
  {
    // The style of a file that names no style. New drawings use "fluiddraw-3".
    id: "fluiddraw",
    name: "FluidDraw, earlier letters",
    about: "The first letter comes from the fluid of the line. Water gives W, so a water flow meter is WFM. A part on a line with no fluid has no first letter. A muffler always uses its own letters.",
    fluid: true,
    noFluid: ["muffler"],
    letters: earlierLetters,
    notes: {},
    form: hyphenForm,
  },
  {
    // As the next style, but a water check valve is WCK.
    id: "fluiddraw-2",
    name: "FluidDraw, check valve CK",
    about: presentAbout("A muffler and an orifice"),
    fluid: true,
    noFluid: ["muffler", "orifice"],
    letters: secondLetters,
    notes: {},
    form: hyphenForm,
  },
  {
    id: "fluiddraw-3",
    name: "FluidDraw",
    about: presentAbout("A check valve (CV), a muffler and an orifice"),
    fluid: true,
    noFluid: ["muffler", "orifice", "check-valve"],
    letters: { ...secondLetters, "check-valve": "CV", "filter": "F", "last-chance-filter": "F" },
    notes: {},
    form: hyphenForm,
  },
  {
    // Letters of ANSI/ISA-5.1-2009. The first letter is the measured variable, and the next letters are the function.
    id: "isa",
    name: "ISA",
    about: "Letters of ISA-5.1: the first letter is what the part measures or starts, and the next letters are what it does. "
      + "A name has no letter for the fluid. ISA-5.1 names instruments and valves, so the letters for a pump, a tank, a filter and a check valve are common ones. "
      + "The letters are not checked by a person who knows the standard.",
    fluid: false,
    letters: {
      ...waterLetters,
      // Not instruments, so ISA-5.1 has no letters for them. P, TK and F are common equipment letters.
      "aodd-pump": "P", orifice: "OR", muffler: "MUF",
      "pump": "P", "tank": "TK", "filter": "F", "last-chance-filter": "LCF", "water-softener": "SF",
      // Table 4.1: H is hand, V is valve. Table A.3.2 allows HV. Clause 3.1.21: a hand block valve is not a control valve, so a tag is the choice of the user.
      "ball-valve": "HV",
      // Table 4.1: X is unclassified, V is valve. Table A.3.2 allows XV. Clause 4.2 note 25 and A.13.4 give Y to a solenoid valve that pilots another valve, with the letter of its loop, such as FY.
      "solenoid-valve": "XV", "automated-ball-valve": "XV", "three-way-ball-valve": "XV",
      // Clause 3.1.21 leaves a self-actuated check valve out of the control valves. ISA-5.1 has no letters for it.
      "check-valve": "CK",
      // Clause 4.2 note 14 (a) and Table A.3.2: pressure safety valve, for a relief valve too.
      "relief-valve": "PSV",
      // ANSI/ISA-5.1-2009 A.9.3(b) gives PCV for a self-actuated pressure control valve.
      "pressure-reducing-valve": "PCV",
      // Table 4.1: P is pressure, T is temperature, I is indicate. A.13.3: PI and TI are the common usage. A.13.2 recommends PG and TG.
      "pressure-gauge": "PI", "temperature-gauge": "TI",
      // Table 4.1: F is flow, I is indicate. Table A.3.1 allows FI.
      "flow-meter": "FI",
    },
    notes: {
      ...Object.fromEntries([...fittings,reverseOsmosisUnit].map(t => [t.type,NOT_ISA])),
      "conductivity-sensor": NOT_ISA, orifice: NOT_ISA, muffler: NOT_ISA, "aodd-pump": NOT_ISA, "pump": NOT_ISA, "tank": NOT_ISA,
      "filter": NOT_ISA, "last-chance-filter": NOT_ISA, "water-softener": NOT_ISA, "check-valve": NOT_ISA,
    },
    form: hyphenForm,
  },
  {
    // The component code of ISO 1219-2:1995: the number of the circuit, a letter and the number of the component, as in 1V2.
    // Compared with the text of the 1995 edition as IS 7513-2:2002 prints it (law.resource.org) and with two Festo
    // Didactic textbooks (TP 101 and TP 501). They agree on P for a pump, V for a valve and Z for other equipment, and
    // Festo names a filter 0Z1. No source that was opened names a tank, a gauge or a flow meter: Z is the rule for
    // "all other equipment". The 2012 edition has no letters at all.
    id: "iso",
    name: "ISO",
    about: "The code of ISO 1219-2, 1995 edition: the digit of the number range, one letter for the kind of part, and the number. "
      + "A name has no letter for the fluid. The 2012 edition of the standard uses no letters. Not checked against the standard.",
    fluid: false,
    letters: {
      ...Object.fromEntries(waterParts.map(t => [t.type,"Z"])),
      "aodd-pump": "P", "three-way-ball-valve": "V", orifice: "Z", muffler: "MUF",
      "pump": "P", "tank": "Z", "ball-valve": "V", "solenoid-valve": "V", "check-valve": "V", "relief-valve": "V",
      "pressure-reducing-valve": "V", "automated-ball-valve": "V", "last-chance-filter": "Z", "water-softener": "Z",
      "pressure-gauge": "Z", "temperature-gauge": "Z", "flow-meter": "Z", "filter": "Z",
    },
    notes: { "aodd-pump": "The letter for a pump", "water-softener": ISO_OTHER, orifice: ISO_OTHER, muffler: "FluidDraw letters for a muffler", "tank": ISO_OTHER, "pressure-gauge": ISO_OTHER, "temperature-gauge": ISO_OTHER, "flow-meter": ISO_OTHER, "filter": ISO_OTHER, "last-chance-filter": ISO_OTHER },
    form: (prefix, area, number) => `${area}${prefix}${number}`,
  },
];

export const DEFAULT_NAME_STYLE: NameStyleId = "fluiddraw";
export const findNameStyle = (id: unknown): NameStyle | undefined => nameStyles.find((style) => style.id === id);
const styleOf = (naming: Naming): NameStyle => findNameStyle(naming.style) ?? nameStyles[0]!;

// ----------------------------------------------------------------- naming

/** How the parts of one drawing get their names. It is in the file as `library.naming`. */
export interface Naming {
  readonly style: NameStyleId;
  /** The letters that the user changed, by part type. Every other type has the default letters of the style. */
  readonly letters: Readonly<Partial<Record<PartTypeId, string>>>;
  /** The number range: the digit before the number. 0 gives 001, and 1 gives 101. */
  readonly area: number;
}

/** The naming of a file that names no style. */
export const DEFAULT_NAMING: Naming = { style: DEFAULT_NAME_STYLE, letters: {}, area: 0 };
export const NEW_DRAWING_NAMING: Naming = { ...DEFAULT_NAMING, style: "fluiddraw-3" };
/** Styles that a drawing leaves when it gets a new part. The settings list one only while the drawing uses it. */
export const earlierStyle = (id: NameStyleId): boolean => id === "fluiddraw" || id === "fluiddraw-2";
export const MAX_AREA = 9;
/** The letters of a part type have at most this many characters. */
export const MAX_LETTERS = 6;
export const MAX_NAME = 40;
/** A number in a file is at most this. */
export const MAX_NUMBER = 99999;

/** What the names of a drawing depend on, besides its parts and lines. */
export interface Names {
  readonly fluids: readonly Fluid[];
  readonly naming: Naming;
}

const defaultLetters = (naming: Naming, type: PartTypeId, doc?: TypeContext): string =>
  doc?.library?.types.find(t => t.id === type)?.letters ?? styleOf(naming).letters[type] ?? partType(type, doc).letters!;
export const lettersOf = (naming: Naming, type: PartTypeId, doc?: TypeContext): string =>
  Object.hasOwn(naming.letters, type) ? naming.letters[type]! : defaultLetters(naming, type, doc);

export const lettersFree = (doc: TypeContext, naming: Naming, letters: string, except?: string): boolean =>
  !allTypes(doc).some((t) => t.type !== except && nameKey(lettersOf(naming, t.type, doc)) === nameKey(letters));

export type LettersProblem = "empty" | "long" | "space";

/** Why a part type or a fluid cannot have these letters, or undefined. */
export function lettersProblem(text: string, max: number = MAX_LETTERS): LettersProblem | undefined {
  if (text === "") return "empty";
  if (/\s/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) return "space";
  if (text.length > max) return "long";
  return undefined;
}

/** Give a part type other letters. The default letters of the style remove the entry. */
export function setLetters(naming: Naming, type: PartTypeId, letters: string, doc?: TypeContext): Naming {
  if (lettersOf(naming, type, doc) === letters || lettersProblem(letters)) return naming;
  const { [type]: _old, ...rest } = naming.letters;
  return { ...naming, letters: letters === defaultLetters(naming, type, doc) ? rest : { ...rest, [type]: letters } };
}

/** Use another name style. The table has the default letters of that style. */
export function setNameStyle(naming: Naming, style: NameStyleId): Naming {
  return naming.style === style ? naming : { ...naming, style, letters: {} };
}

/** Put the default letters of the style back. */
export function resetLetters(naming: Naming): Naming {
  return Object.keys(naming.letters).length === 0 ? naming : { ...naming, letters: {} };
}

export function setArea(naming: Naming, area: number): Naming {
  if (!Number.isInteger(area) || area < 0 || area > MAX_AREA || area === naming.area) return naming;
  return { ...naming, area };
}

// ------------------------------------------------------------ connections

/** The ports of a part type that share a fluid path with a port, with the port itself. */
export function sharedPorts(type: Pick<PartType,"paths" | "ports">, port: string): readonly string[] {
  if (!type.paths) return type.ports.map((p) => p.name);
  return type.paths.find((path) => path.includes(port)) ?? [port];
}

/** A coupling or a hose that is not connected separates the fluids on its two sides. */
const separable = new Set(["qd-coupling","flexible-hose"]);
export const canSeparate = (type: string, doc?: TypeContext): boolean => separable.has(builtInType(type,doc) ?? "");

/** Without a position override, flow follows the type's fluid paths. */
export function positionPaths(type: Pick<PartType,"group">, position?: Position, coupling = false) {
  if (position?.paths) return position.paths;
  if (position?.role === "stop" && (type.group === "valves" || coupling)) return [];
  return undefined;
}

/** The connected group includes the entry port. A closed leg has no group. */
export function openPorts(type: PartType, id: string | undefined, port: string, doc?: TypeContext): readonly string[] {
  const position = id === undefined ? type.positions?.[0] : type.positions?.find(p => p.id === id);
  const paths = positionPaths(type, position, canSeparate(type.type,doc));
  if (paths) return paths.find(path => path.length > 1 && path.includes(port)) ?? [];
  return sharedPorts(type, port);
}

/**
 * The lines that share their fluid with a line: those that are connected to
 * it through junctions and through parts. A tank stops the search, because
 * its ports share no fluid path. The line itself is first, and the nearest
 * lines come before the others.
 */
export function connectedLines(doc: Document, lineId: string, positions?: Readonly<Record<string,string>>, state = "", names?: Names): Line[] {
  if (hasChildren(doc)) {
    const graph = expanded(doc,state,positions,names);
    return connectedLines(graph.doc,lineId,graph.positions);
  }
  const start = findLine(doc, lineId);
  if (!start) return [];
  const index = linesByEnd(doc);
  const found: Line[] = [start];
  const seenLines = new Set<string>([start.id]), seenEnds = new Set<string>();
  const visit = (key: string): void => {
    if (seenEnds.has(key)) return;
    seenEnds.add(key);
    for (const line of index.get(key) ?? []) {
      if (!seenLines.has(line.id)) { seenLines.add(line.id); found.push(line); }
    }
  };
  for (let at = 0; at < found.length; at++) {
    for (const end of [found[at]!.from, found[at]!.to]) {
      if (isJunctionEnd(end)) visit(endKey(end)!);
      if (!isPortEnd(end)) continue;
      const part = findPart(doc,end.part), type = part && partType(part, doc);
      if (part && canSeparate(part.type,doc) && positions?.[part.id] === "disconnected") {
        visit(portKey(end.part,end.port));
        continue;
      }
      if (part?.type === "off-page-connector")
        for (const partner of connectorPartners(doc,part)) visit(portKey(partner.id,"port"));
      for (const port of type ? sharedPorts(type, end.port) : [end.port]) visit(portKey(end.part, port));
    }
  }
  return found;
}

const withFluid = (line: Line, fluid: string | undefined): Line => {
  const { fluid: _old, ...rest } = line;
  return fluid === undefined ? rest : { ...rest, fluid };
};

/**
 * Give a line a fluid, or none with undefined. Every line that shares its
 * fluid with the line gets it too. `changed` is the number of lines that changed.
 */
export function setFluid(doc: Document, lineId: string | readonly string[], fluid: string | undefined, positions?: Readonly<Record<string,string>>, state = ""): { readonly doc: Document; readonly changed: number } {
  const selected = typeof lineId === "string" ? [lineId] : lineId;
  const paths = new Set(selected);
  if (!doc.lines.every((line) => paths.has(line.id))) {
    paths.clear();
    for (const id of selected) {
      if (!paths.has(id)) for (const line of connectedLines(doc, id, positions,state)) paths.add(line.id);
    }
  }
  const change = new Set(doc.lines.filter((line) => paths.has(line.id) && line.fluid !== fluid).map((line) => line.id));
  if (change.size === 0) return { doc, changed: 0 };
  return { doc: { ...doc, lines: doc.lines.map((line) => (change.has(line.id) ? withFluid(line, fluid) : line)) }, changed: change.size };
}

/**
 * The fluid of a part: that of the line at its first port, in the order of
 * the part type, whose line has a fluid. Undefined if no line at the part has one.
 */
export function partFluid(doc: Document, part: Pick<Part, "id" | "type">): string | undefined {
  const index = linesByEnd(doc);
  for (const port of partType(part, doc).ports) {
    for (const line of index.get(portKey(part.id, port.name)) ?? []) if (line.fluid !== undefined) return line.fluid;
  }
  return undefined;
}

interface BeforeEdit {
  readonly doc: Document;
  readonly names: Names;
  /** Off-page connectors can reach existing lines outside the edited section. */
  readonly editableLines?: ReadonlySet<string> | undefined;
}

/**
 * A line with no fluid that is new, or that has an end at another place than
 * in `before`, takes the fluid of the nearest line that it is connected to.
 */
function takeFluids(doc: Document, {doc:before, editableLines}: BeforeEdit, names: Names, positions?: Readonly<Record<string,string>>, state?:string): Document {
  const old = new Map(before.lines.map((line) => [line.id, line]));
  let next = doc;
  for (const line of doc.lines) {
    if (line.fluid !== undefined) continue;
    const was = old.get(line.id);
    if (was && endKey(was.from) === endKey(line.from) && endKey(was.to) === endKey(line.to)) continue;
    const fluid = connectedLines(next, line.id, positions,state,names).find((other) => other.fluid && findFluid(names.fluids,other.fluid))?.fluid;
    if (fluid !== undefined) next = { ...next, lines: next.lines.map((l) => (l.id === line.id ? { ...l, fluid } : l)) };
  }
  // Giving an existing connector a partner also joins its already drawn lines.
  const joined = doc.parts.filter(p => p.type === "off-page-connector" && p.connectorName
    && before.parts.find(was => was.id === p.id)?.connectorName !== p.connectorName);
  for (const part of joined) {
    if (!connectorPartners(doc,part).length) continue;
    for (const start of linesByEnd(next).get(portKey(part.id,"port")) ?? []) {
      const path = connectedLines(next,start.id,positions,state,names);
      const fluids = new Set(path.flatMap(line => line.fluid ? [line.fluid] : []));
      const fluid = fluids.size === 1 ? [...fluids][0] : undefined;
      if (fluid && findFluid(names.fluids,fluid) && path.some(l => !l.fluid)) {
        const empty = new Set(path.filter(l => !l.fluid && (!editableLines || !old.has(l.id) || editableLines.has(l.id))).map(l => l.id));
        if (!empty.size) continue;
        next = {...next,lines:next.lines.map(l => empty.has(l.id) ? {...l,fluid} : l)};
      }
    }
  }
  return next;
}

// ------------------------------------------------------------------ names

/** Two names are the same name if they differ only in capital letters. */
export const nameKey = (name: string): string => name.toUpperCase();

const startsWithFluid = (naming: Naming, type: PartTypeId, doc?: TypeContext): boolean => {
  const style = styleOf(naming);
  return style.fluid && !style.noFluid?.includes(builtInType(type, doc) ?? "");
};

/** The prefix of a part: the letter of its fluid, if the style has one, and the letters of its type. */
export function prefixOf(doc: Document, part: Pick<Part, "id" | "type">, names: Names): string {
  const letters = lettersOf(names.naming, part.type, doc);
  if (!startsWithFluid(names.naming, part.type, doc)) return letters;
  return `${findFluid(names.fluids, partFluid(doc, part))?.letter ?? ""}${letters}`;
}

/** The suggested name for a prefix and a number, for example WBV-001. */
export const suggestedName = (prefix: string, naming: Naming, number: number): string => styleOf(naming).form(prefix, naming.area, number);

/** The suggested name of a part, or "" for a part that has no number yet. */
export function suggestionFor(doc: Document, part: Part, names: Names): string {
  return part.number === undefined ? "" : suggestedName(prefixOf(doc, part, names), names.naming, part.number);
}

/** What the settings show as an example for a part type: the name of its first part on a line of the first fluid. */
export function exampleName(names: Names, type: PartTypeId, doc?: TypeContext): string {
  const style = styleOf(names.naming);
  return style.form(`${startsWithFluid(names.naming, type, doc) ? names.fluids[0]?.letter ?? "" : ""}${lettersOf(names.naming, type, doc)}`, names.naming.area, 1);
}

const nameCache = new WeakMap<Document, { readonly fluids: readonly Fluid[]; readonly naming: Naming; readonly map: ReadonlyMap<string, string> }>();

/** The name of each part, by part ID: the typed name, or the suggested name. A part with no number yet has the name "". */
export function partNames(doc: Document, names: Names): ReadonlyMap<string, string> {
  const known = nameCache.get(doc);
  if (known && known.fluids === names.fluids && known.naming === names.naming) return known.map;
  const map = new Map(doc.parts.map((part) => [part.id, part.name ?? suggestionFor(doc, part, names)]));
  nameCache.set(doc, { fluids: names.fluids, naming: names.naming, map });
  return map;
}

/** Each duplicate display name and the identifiers of the parts using it. */
export function duplicatePartNames(doc: Document, names: Names) {
  const groups = new Map<string, {name: string; parts: string[]}>();
  for (const [id, name] of partNames(doc, names)) {
    if (!name) continue;
    const key = nameKey(name), group = groups.get(key);
    if (group) group.parts.push(id);
    else groups.set(key, {name, parts: [id]});
  }
  return [...groups.values()].filter((group) => group.parts.length > 1);
}

/** The name of a part as a sentence uses it. A part with no name yet has the name of its type. */
export function partLabel(doc: Document, names: Names, part: Pick<Part, "id" | "type">): string {
  return partNames(doc, names).get(part.id) || partType(part, doc).name;
}

/** The lowest number that gives the prefix a name that no part has. The name is then taken. */
function takeNumber(taken: Set<string>, prefix: string, naming: Naming): number {
  for (let number = 1; ; number++) {
    const key = nameKey(suggestedName(prefix, naming, number));
    if (!taken.has(key)) { taken.add(key); return number; }
  }
}

const withNumbers = (doc: Document, numbers: ReadonlyMap<string, number>): Document =>
  (numbers.size === 0 ? doc : { ...doc, parts: doc.parts.map((part) => (numbers.has(part.id) ? { ...part, number: numbers.get(part.id)! } : part)) });

/**
 * Give every part a name of its own. A part with no number gets the lowest
 * free number of its prefix. Where two parts have the same name, the part
 * whose name is not its name in `was` takes the lowest free number. A typed
 * name never changes.
 */
function numberParts(doc: Document, names: Names, was?: ReadonlyMap<string, string>): Document {
  const taken = new Set<string>();
  for (const part of doc.parts) if (part.name !== undefined) taken.add(nameKey(part.name));
  const waiting: Part[] = [];
  // The parts that keep their names come first, so that a part that changed gives way to them.
  for (const kept of [true, false]) {
    for (const part of doc.parts) {
      if (part.name !== undefined) continue;
      if (part.number === undefined) { if (!kept) waiting.push(part); continue; }
      const name = suggestionFor(doc, part, names);
      if ((was?.get(part.id) === name) !== kept) continue;
      if (taken.has(nameKey(name))) waiting.push(part); else taken.add(nameKey(name));
    }
  }
  const numbers = new Map<string, number>();
  for (const part of waiting) numbers.set(part.id, takeNumber(taken, prefixOf(doc, part, names), names.naming));
  return withNumbers(doc, numbers);
}

/**
 * The document after a change, as the drawing keeps it. A line with no fluid
 * that is new or newly connected takes the fluid of what it connects to.
 * Every part then has a number, and no two parts have the same name: see
 * `numberParts`. `before` is the drawing before the change. Without it,
 * no line takes a fluid, and of two parts with one name the first keeps it.
 */
export function settle(doc: Document, names: Names, before?: BeforeEdit, positions?: Readonly<Record<string,string>>, state?:string): Document {
  if (before && before.doc === doc && before.names.fluids === names.fluids && before.names.naming === names.naming) return doc;
  const flowing = before ? takeFluids(doc, before, names, positions,state) : doc;
  return numberParts(flowing, names, before && partNames(before.doc, before.names));
}

/**
 * A drawing with the earlier letters changes to the present letters when it
 * gets a new part. Every part that it has keeps its name: a suggested name
 * that the present letters would change becomes a typed name.
 */
export function usePresentLetters(doc: Document, naming: Naming, before: { readonly doc: Document; readonly names: Names }): { readonly doc: Document; readonly naming: Naming } {
  if (naming !== before.names.naming || !earlierStyle(naming.style)) return { doc, naming };
  const old = new Map(before.doc.parts.map((part) => [part.id, part]));
  if (doc.parts.every((part) => old.has(part.id))) return { doc, naming };
  const next: Naming = { ...naming, style: NEW_DRAWING_NAMING.style };
  const had = partNames(before.doc, before.names), has = partNames(before.doc, { ...before.names, naming: next });
  const parts = doc.parts.map((part) => {
    const name = had.get(part.id);
    return part.name === undefined && old.get(part.id)?.name === undefined && name && name !== has.get(part.id) ? { ...part, name } : part;
  });
  return { doc: { ...doc, parts }, naming: next };
}

/**
 * Number all parts again from 1, within each prefix: from left to right, and
 * from top to bottom where parts are at one place from left to right. A part
 * with a typed name keeps it, and no other part takes that name.
 */
export function numberAgain(doc: Document, names: Names): Document {
  const taken = new Set<string>();
  for (const part of doc.parts) if (part.name !== undefined) taken.add(nameKey(part.name));
  const middle = (part: Part): readonly [number, number] => { const b = partBounds(part, doc); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; };
  const order = doc.parts.filter((part) => part.name === undefined)
    .map((part) => ({ part, at: middle(part) }))
    .sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  const numbers = new Map<string, number>();
  for (const { part } of order) {
    const number = takeNumber(taken, prefixOf(doc, part, names), names.naming);
    if (number !== part.number) numbers.set(part.id, number);
  }
  return withNumbers(doc, numbers);
}

// ------------------------------------------------------------ typed names

export type PartNameProblem = "empty" | "long" | "taken";

/** Why a part cannot have this typed name, or undefined. */
export function partNameProblem(doc: Document, names: Names, partId: string, name: string): PartNameProblem | undefined {
  if (name.trim() === "") return "empty";
  if (name.length > MAX_NAME) return "long";
  const key = nameKey(name);
  for (const [id, other] of partNames(doc, names)) if (id !== partId && other !== "" && nameKey(other) === key) return "taken";
  return undefined;
}

/** The part that has this name, if a part has it. */
export function partWithName(doc: Document, names: Names, name: string, except?: string): Part | undefined {
  const key = nameKey(name);
  for (const [id, other] of partNames(doc, names)) if (id !== except && other !== "" && nameKey(other) === key) return findPart(doc, id);
  return undefined;
}

/** Give a part a typed name, or remove it with undefined: the part then has its suggested name again. */
export function setPartName(doc: Document, partId: string, name: string | undefined): Document {
  const part = findPart(doc, partId);
  if (!part || part.name === name) return doc;
  const { name: _old, ...rest } = part;
  const next: Part = name === undefined ? rest : { ...rest, name };
  return { ...doc, parts: doc.parts.map((p) => (p.id === partId ? next : p)) };
}

/** The first rule that the names break, in words, or undefined. */
export function namesProblem(doc: Document, names: Names): string | undefined {
  const seen = new Map<string, string>();
  for (const [id, name] of partNames(doc, names)) {
    if (name === "") return `part "${id}" has no name`;
    const other = seen.get(nameKey(name));
    if (other !== undefined) return `the parts "${other}" and "${id}" both have the name "${name}"`;
    seen.set(nameKey(name), id);
  }
  for (const line of doc.lines) {
    if (line.fluid !== undefined && !findFluid(names.fluids, line.fluid)) return `line "${line.id}" has the fluid "${line.fluid}", which the drawing does not have`;
  }
  return undefined;
}
