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
// A new part type needs only data: a file in part-types, its ID in model.ts,
// and a line in the list here.

import type { GroupId, Part, PartSymbol, PartType, PartTypeId, Position, StyleId } from "./model";
import { ballValve } from "./part-types/ball-valve";
import { checkValve } from "./part-types/check-valve";
import { filter } from "./part-types/filter";
import { flowMeter } from "./part-types/flow-meter";
import { pressureGauge, temperatureGauge } from "./part-types/gauges";
import { pump } from "./part-types/pump";
import { reliefValve } from "./part-types/relief-valve";
import { solenoidValve } from "./part-types/solenoid-valve";
import { tank } from "./part-types/tank";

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
  { id: "valves", name: "Valves" },
  { id: "instruments", name: "Instruments" },
  { id: "treatment", name: "Treatment" },
];

// ------------------------------------------------------------- part types

/** The part types, in the order of the parts library. */
export const partTypes: readonly PartType[] = [
  pump, tank,
  ballValve, solenoidValve, checkValve, reliefValve,
  pressureGauge, temperatureGauge, flowMeter,
  filter,
];

const byId = Object.fromEntries(partTypes.map((type) => [type.type, type])) as Record<PartTypeId, PartType>;

/** The part types of one group, in the order of the parts library. */
export const typesIn = (group: GroupId): PartType[] => partTypes.filter((type) => type.group === group);

/** The symbol of a part type in a style. */
export const symbolOf = (type: PartType, style: StyleId): PartSymbol => type.symbols[style];

export const partType = (type: PartTypeId): PartType => byId[type];

const NONE: readonly Position[] = [];

/** The positions that a part of this type can have. Empty for a type with no positions, such as a gauge. */
export const positionsOf = (type: PartTypeId): readonly Position[] => byId[type].positions ?? NONE;

/** One position of a type, or undefined if the type does not have it. */
export const findPosition = (type: PartTypeId, id: string): Position | undefined =>
  positionsOf(type).find((position) => position.id === id);

/** The positions of a type that can be a normal position. Empty for a type with no such fact, such as a pump. */
export const normalPositionsOf = (type: PartTypeId): readonly Position[] =>
  positionsOf(type).filter((position) => position.normal !== undefined);

/**
 * The name of a part on the page, for example "Ball valve 2". The number is
 * the number of its ID until parts have names of their own.
 */
export function partLabel(part: Pick<Part, "id" | "type">): string {
  const name = byId[part.type].name;
  const match = /^p([1-9]\d*)$/.exec(part.id);
  return match ? `${name} ${match[1]}` : `${name} "${part.id}"`;
}
