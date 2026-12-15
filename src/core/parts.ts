// The part types, the symbol styles and the groups of the parts library.
// Every port is on the 10-unit grid at every 90-degree turn, because every
// port offset is a multiple of 10.
//
// A part type has one set of ports, one set of positions and one body for all
// styles, and one symbol for each style. So a change of the style keeps every
// connection, every position and every route.
//
// A type can have positions, such as "open" and "closed". Each position has a
// name for the page and a colour role. In every style, the symbol of a position
// differs from the others in shape and not only in colour.
//
// Built-in types come from part-types. Each document can extend this catalog.

import { childType, blockType, CHILD_TYPE, isUse } from "./child-geometry";
import { instanceType } from "./part-geometry";
import type { Instance } from "./part-geometry";
import { instruments, fittings, reverseOsmosisUnit } from "./part-types/water-system";
import type { TypeContext, TypeLibrary, GroupId, PartSymbol, PartType, PartTypeId, Position, StyleId } from "./model";
import { automatedBallValve } from "./part-types/automated-ball-valve";
import { lastChanceFilter } from "./part-types/last-chance-filter";
import { ballValve } from "./part-types/ball-valve";
import { checkValve } from "./part-types/check-valve";
import { filter } from "./part-types/filter";
import { flowMeter } from "./part-types/flow-meter";
import { pressureGauge, temperatureGauge } from "./part-types/gauges";
import { waterSoftener } from "./part-types/water-softener";
import { aoddPump, threeWayBallValve, orifice, muffler } from "./part-types/skid-parts";
import { pump } from "./part-types/pump";
import { reliefValve } from "./part-types/relief-valve";
import { pressureReducingValve } from "./part-types/pressure-reducing-valve";
import { solenoidValve } from "./part-types/solenoid-valve";
import { tank } from "./part-types/tank";

const searchWords: Record<string, string> = {
  pump: "centrifugal pump water pump", tank: "vessel storage tank",
  "ball-valve": "isolation valve manual valve", "solenoid-valve": "2-way solenoid",
  "check-valve": "non-return valve", "relief-valve": "pressure relief safety valve",
  "pressure-gauge": "gage dial", "temperature-gauge": "thermometer gage dial",
  "flow-meter": "flowmeter flow indicator", filter: "filter housing cartridge bag filter",
  "aodd-pump": "diaphragm AODD air-operated pump Wilden double diaphragm",
  "three-way-ball-valve": "3-way diverter selector three way valve",
  orifice: "restriction bleed flow restrictor", muffler: "silencer vent exhaust bleed",
  "last-chance-filter": "y strainer Y-strainer last chance filter",
  "automated-ball-valve": "actuated pneumatic valve automatic valve motor valve AV",
  "water-softener": "resin ion exchange twin tank duplex brine",
  "reverse-osmosis-unit": "RO skid membrane",
  "conductivity-sensor": "conductance water quality probe",
  "pressure-reducing-valve": "PRV PCV pressure regulator",
  "flow-sensor": "in-line flow element", "level-transmitter": "liquid level probe",
  "flexible-hose": "flex tubing hose assembly", "pipe-cap": "plug end stop", "reducer": "concentric pipe adapter sizes",
  "off-page-connector": "continuation page link partner", "hose-reel": "spool",
  "qd-coupling": "QD quick disconnect coupling cam and groove camlock", "pressure-transducer": "gauge pressure transmitter",
  "differential-pressure-sensor": "DP dP delta P sensor differential pressure transmitter PDT",
};

export const libraryWords = (type: string) => Object.hasOwn(searchWords, type) ? searchWords[type] : undefined;

// ------------------------------------------------------------------ styles

/** One symbol style, as a list shows it. */
export interface Style {
  readonly id: StyleId;
  /** The name on the page. */
  readonly name: string;
  /** What the style is for, in a few words. */
  readonly about: string;
}

/** The symbol styles, in the order of a list. */
export const styles: readonly Style[] = [
  { id: "custom", name: "FluidDraw", about: "The FluidDraw style" },
  { id: "iso1219", name: "ISO 1219", about: "Fluid power: hydraulics and pneumatics" },
  { id: "isa", name: "ISA-5.1", about: "Process plants: ISA-5.1 with ISO 10628" },
];

/** The style of a new drawing, and of a file that names no style. */
export const DEFAULT_STYLE: StyleId = "custom";

export const findStyle = (id: unknown): Style | undefined => styles.find((style) => style.id === id);

// ------------------------------------------------------------------ groups

/** One group of the parts library. */
export interface Group { readonly id: GroupId; readonly name: string }

/** The groups, in the order of the parts library. */
export const groups: readonly Group[] = [
  { id: "pumps-tanks", name: "Pumps and tanks" },
  { id: "treatment", name: "Treatment" },
  { id: "valves", name: "Valves" },
  { id: "instruments", name: "Instruments" },
  { id: "fittings", name: "Pipe fittings and hoses" },
];

const ownGroup: Group = { id: "own", name: "Own symbols" };
export const groupsOf = (doc?: TypeContext): readonly Group[] =>
  doc?.library?.types.some((t) => t.group === "own") ? [...groups, ownGroup] : groups;

// ------------------------------------------------------------- part types

/** The part types, in the order of the parts library. */
export const partTypes: readonly PartType[] = [
  pump, aoddPump, tank, filter, lastChanceFilter, waterSoftener, reverseOsmosisUnit,
  ballValve, automatedBallValve, threeWayBallValve, solenoidValve, checkValve, reliefValve, pressureReducingValve,
  pressureGauge, temperatureGauge, flowMeter,
  ...instruments, ...fittings, orifice, muffler,
];

const catalog = (list: readonly PartType[]) => ({ list, byId: new Map(list.map((t) => [t.type, t])) });
const builtIns = catalog(partTypes);
const catalogs = new WeakMap<TypeLibrary, ReturnType<typeof catalog>>();

function catalogOf(doc?: TypeContext) {
  const library = doc?.library;
  if (!library) return builtIns;
  let known = catalogs.get(library);
  if (known) return known;
  const list = new Map(builtIns.byId);
  for (const { type, style, shapes } of library.symbols) {
    const base = list.get(type)!;
    list.set(type, { ...base, symbols: { ...base.symbols, [style]: { shapes, status: "own design", sources: [] } } });
  }
  for (const own of library.types) {
    const symbol: PartSymbol = { shapes: own.shapes, status: "own design", sources: [] };
    list.set(own.id, { ...own, type: own.id, symbols: { custom: symbol, iso1219: symbol, isa: symbol } });
  }
  known = { list: [...list.values()], byId: list };
  catalogs.set(library, known);
  return known;
}

export const allTypes = (doc?: TypeContext): readonly PartType[] => catalogOf(doc).list;
/** A hidden built-in still reserves its name for new types. */
export function typeNameTaken(doc: TypeContext, name: string, exceptOwnId?: string): boolean {
  const key = name.toLowerCase();
  return partTypes.some(t => t.name.toLowerCase() === key)
    || !!doc.library?.types.some(t => t.id !== exceptOwnId && t.name.toLowerCase() === key);
}
export const typesIn = (group: GroupId, doc?: TypeContext): PartType[] => allTypes(doc).filter((type) => type.group === group);

export const symbolOf = (type: PartType, style: StyleId): PartSymbol => type.symbols[style];

const instances = new WeakMap<Instance,{base:PartType; type:PartType}>();

export function partType(input: PartTypeId | Instance, doc?: TypeContext): PartType {
  const type = typeof input === "string" ? input : input.type;
  if (type === CHILD_TYPE) return typeof input !== "string" && isUse(input) ? childType(input) : blockType;
  const found = catalogOf(doc).byId.get(type);
  if (!found) throw new Error(`The drawing has no part type "${type}".`);
  if (typeof input === "string" || !(input.tank || input.connectorName || input.mirrored || input.symbolSize || input.visibleLength)) return found;
  const cached = instances.get(input);
  if (cached?.base === found) return cached.type;
  const resolved = instanceType(found,input,builtIns.byId.get(type));
  instances.set(input,{base:found,type:resolved});
  return resolved;
}

const NONE: readonly Position[] = [];
export const positionsOf = (type: PartTypeId, doc?: TypeContext): readonly Position[] => partType(type, doc).positions ?? NONE;
export const findPosition = (type: PartTypeId, id: string, doc?: TypeContext): Position | undefined =>
  positionsOf(type, doc).find((position) => position.id === id);
export const normalPositionsOf = (type: PartTypeId, doc?: TypeContext): readonly Position[] =>
  positionsOf(type, doc).filter((position) => position.normal !== undefined);
