// The schematic as plain data. Nothing here knows about the page.

import type { Values } from "./values";

export type Vec = readonly [number, number];
export type Angle = 0 | 90 | 180 | 270;
export type PartTypeId = string;
/**
 * A symbol style. A drawing has one style, and every part type has a symbol
 * in each style. "iso1219": fluid power. "isa": process plants (ISA-5.1 with
 * ISO 10628). "custom": the FluidDraw style.
 */
export type StyleId = "custom" | "iso1219" | "isa";
/** A group of part types in the parts library. */
export type GroupId = "pumps-tanks" | "valves" | "instruments" | "treatment" | "fittings" | "own";

export type Side = "top" | "bottom" | "left" | "right";
export interface TankPort { readonly name: string; readonly side: Side; readonly place: number }
export interface TankGeometry {
  readonly width: number;
  readonly height: number;
  readonly shape: "box" | "vertical" | "dished" | "cone" | "basin" | "horizontal" | "flat-ends";
  readonly doubleWall?: boolean;
  readonly useLook?: boolean;
  readonly capacity?: string;
  readonly showCapacity?: boolean;
  /** False for a vessel that drains at once, such as a wash chamber or a sink. Its ports then share no liquid. */
  readonly holdsLiquid?: boolean;
  readonly ports: readonly TankPort[];
}

/** The browser can run on a local HTTP origin without randomUUID. */
export const permanentId = () => globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + Math.random().toString(36).slice(2);
export const childLink = Symbol("child revision");
export interface ParentPort { readonly id: string; readonly name: string }
/** A side of a part on the page. It does not turn with the part. */
export type LabelSide = "below" | "above" | "right" | "left";

export interface Part extends Pick<Values, Exclude<keyof Values,"material" | "pressure">> {
  readonly [childLink]?: import("./child").ChildLink;
  readonly parentPort?: ParentPort;
  readonly id: string;
  readonly type: PartTypeId;
  readonly at: Vec;
  readonly angle: Angle;
  readonly mirrored?: boolean;
  readonly tank?: TankGeometry;
  readonly symbolSize?: "normal" | "small" | "smallest";
  readonly connectorName?: string;
  /** The length of a hose on the drawing, as an even number of grid steps. It says nothing about the real length. */
  readonly visibleLength?: number;
  /**
   * The position of the hardware with no signal and no power, for example
   * "open" for a normally open (NO) valve. It does not depend on the state.
   */
  readonly normal?: string;
  /**
   * The number in the suggested name: 2 in WBV-002. Numbers count within one
   * prefix. A part gets its number when it comes into a drawing.
   */
  readonly number?: number;
  /** A name that the user typed. It is on the page in place of the suggested name, and it never changes by itself. */
  readonly name?: string;
  /** The side for the name that the user chose. Without it FluidDraw finds a clear side. */
  readonly namePosition?: LabelSide;
}

export type NoteKind = "text" | "rectangle" | "ellipse" | "line";
export interface DrawingNote {
  readonly id: string;
  readonly kind: NoteKind;
  readonly at: Vec;
  /** For a line these are signed offsets to its second endpoint. */
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly stroke: string;
  readonly weight: number;
  readonly dashed: boolean;
  readonly noOutline?: boolean;
  readonly textPosition?: `${"top" | "middle" | "bottom"}-${"left" | "middle" | "right"}`;
  readonly textSize: number;
  readonly text: string;
  readonly layer: "back" | "front";
}

export interface Junction {
  readonly id: string;
  readonly at: Vec;
}

export interface PortEnd { readonly part: string; readonly port: string }
export interface JunctionEnd { readonly junction: string }
export type EndUse = "supply" | "drain";
export interface PointEnd { readonly point: Vec; readonly parentPort?: ParentPort; readonly use?: EndUse }
/** A line end is at a port, at a junction, or at a free point (a loose end). */
export type End = PortEnd | JunctionEnd | PointEnd;

export interface Line extends Pick<Values, "size" | "material" | "pressure" | "pressureRating" | "length"> {
  readonly id: string;
  readonly from: End;
  readonly to: End;
  /** Interior points that the user fixed. Empty means the route is automatic. */
  readonly bends: readonly Vec[];
  /** The ID of the fluid in the line. Without it, the fluid is not known. */
  readonly fluid?: string;
}

/** The part definitions carried with this drawing. */
export interface TypeContext { readonly library?: TypeLibrary }

/** An own definition with the same identifier replaces the built-in behavior in this drawing. */
export const builtInType = (id: string, doc?: TypeContext): string | undefined =>
  doc?.library?.types.some(t => t.id === id) ? undefined : id;

export interface TypeLibrary {
  readonly types: readonly OwnType[];
  readonly symbols: readonly ChangedSymbol[];
}

export interface OwnType extends Pick<PartType, "name" | "group" | "bounds" | "ports" | "paths" | "positions" | "endsPath"> {
  readonly id: string;
  readonly letters: string;
  readonly shapes: readonly Shape[];
  readonly basedOn?: string;
}

export interface ChangedSymbol {
  readonly type: string;
  readonly style: StyleId;
  readonly shapes: readonly Shape[];
}

export interface SectionBox { readonly at: Vec; readonly width: number; readonly height: number }
export interface Section {
  readonly id: string;
  readonly name: string;
  readonly members: readonly string[];
  /** Notes, junctions and pipes whose loose ends belong to this section. */
  readonly extraMembers?: readonly string[];
  readonly outline?: string;
  readonly collapsed: boolean;
  readonly box?: SectionBox;
  readonly portNames?: Readonly<Record<string,string>>;
  readonly bends?: Readonly<Record<string,readonly Vec[]>>;
}

/** Offsets in the collapsed view. Missing entries mean zero. */
export interface CloseUp {
  readonly at?: Readonly<Record<string,Vec>>;
  readonly size?: Readonly<Record<string,Vec>>;
  readonly bends?: Readonly<Record<string,readonly Vec[]>>;
  readonly from?: Readonly<Record<string,Vec>>;
  readonly to?: Readonly<Record<string,Vec>>;
}

export interface Document extends TypeContext {
  readonly sections?: readonly Section[];
  readonly closeUp?: CloseUp;
  readonly atmosphericPressure?: string;
  readonly extraMarks?: readonly string[];
  readonly notes?: readonly DrawingNote[];
  readonly parts: readonly Part[];
  readonly junctions: readonly Junction[];
  readonly lines: readonly Line[];
}

export interface Rect { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

export interface Port {
  readonly name: string;
  readonly displayName?: string;
  /** Position relative to the part position, at angle 0. */
  readonly at: Vec;
  /** Unit vector that points away from the part, at angle 0. */
  readonly direction: Vec;
}

/** "body" takes the colour of the position of the part. A part with no position has a panel body. */
export type Fill = "panel" | "ink" | "none" | "body" | "go" | "stop";
/** The fill that a shape has in some positions, by position. It makes the positions differ in shape too. */
export type FillIn = Readonly<Record<string, Fill>>;

/** What every shape can have. */
interface ShapeBase {
  /** Use the standard dashes, or give the lengths of a dash and a gap in drawing units. */
  readonly dash?: boolean | readonly [number, number];
  /** The positions in which the shape is drawn. Without it, the shape is drawn in every position. */
  readonly in?: readonly string[];
}
/** Resizing a symbol can stretch a circular arc. This radius is only used
 * for drawing the instance. File arcs always have one radius. */
export const verticalRadius = Symbol("vertical arc radius");
export type Step =
  | Vec
  | { readonly to: Vec; readonly radius: number; readonly [verticalRadius]?: number; /** The arc turns clockwise on the page (y points down). */ readonly clockwise: boolean };
export type Shape = ShapeBase & (
  | { readonly kind: "circle"; readonly centre: Vec; readonly radius: number; readonly fill: Fill; readonly fillIn?: FillIn }
  | { readonly kind: "polygon"; readonly points: readonly Vec[]; readonly fill: Fill; readonly fillIn?: FillIn }
  | { readonly kind: "polyline"; readonly points: readonly Vec[] }
  /** An outline with straight edges and arcs. An open path with a fill has no line on the edge that closes it. */
  | { readonly kind: "path"; readonly start: Vec; readonly steps: readonly Step[]; readonly closed?: boolean; readonly fill: Fill; readonly fillIn?: FillIn }
  /** Letters around a centre point. They stay horizontal when the part turns. */
  | { readonly kind: "text"; readonly at: Vec; readonly text: string; readonly size: number }
);

/** A page or a document that shows or describes a symbol. A document that is not on the web has no address. */
export interface Source { readonly title: string; readonly url?: string }

/** The source comparison for this drawing and edition. */
export type SymbolStatus = "not checked against the standard" | "compared with ISA-5.1-2009" | "own design";

/** The symbol of a part type in one style. */
export interface PartSymbol {
  /** The symbol at angle 0, drawn in order. */
  readonly shapes: readonly Shape[];
  readonly status: SymbolStatus;
  /** The pages and documents that the symbol was compared with. */
  readonly sources: readonly Source[];
  /** The style whose drawing this symbol uses, where the standard of this style has no symbol of its own for the part. */
  readonly uses?: StyleId;
  /** What differs from the sources, where the sources disagree, and what FluidDraw adds. */
  readonly note?: string;
}

/** What a position means for the flow. It selects the colour. */
export type Role = "go" | "stop" | "none";

/** One position that a part can have in a state, for example "open". */
export interface Position {
  readonly id: string;
  /** The name on the page, for example "Open". */
  readonly name: string;
  readonly role: Role;
  /** Port groups that allow flow in this position. An unlisted port is closed. */
  readonly paths?: readonly (readonly string[])[];
  /** The short name of this position as a normal position, for example "NO". Without it, the position cannot be one. */
  readonly normal?: string;
}

export interface PartType {
  /** Default name letters supplied by an own type. Built-ins use the naming tables. */
  readonly letters?: string;
  readonly type: PartTypeId;
  readonly name: string;
  /** The body at angle 0, relative to the part position. One body for all styles, so a change of the style keeps every route. */
  readonly bounds: Rect;
  readonly group: GroupId;
  /** The same ports in every style, so a change of the style keeps every connection. */
  readonly ports: readonly Port[];
  /**
   * The groups of ports that share a fluid path. Without it, all the ports
   * share one path, as in a valve. A tank has no group: the fluid of one
   * port says nothing about the fluid of another.
   */
  readonly paths?: readonly (readonly string[])[];
  /** A pump outlet can discharge here, as at a tank. */
  readonly endsPath?: boolean;
  /** The symbol in each style. Every symbol fits in `bounds`. */
  readonly symbols: Readonly<Record<StyleId, PartSymbol>>;
  /** The positions that a part of this type can have. The first is the position of a new part. */
  readonly positions?: readonly Position[];
}

/** The items that an edit acts on, by ID. */
export interface Selection {
  readonly notes?: readonly string[];
  readonly parts: readonly string[];
  readonly junctions: readonly string[];
  readonly lines: readonly string[];
}

export const emptyDocument: Document = { parts: [], junctions: [], lines: [] };

export const isPortEnd = (end: End): end is PortEnd => "part" in end;
export const isJunctionEnd = (end: End): end is JunctionEnd => "junction" in end;
export const isPointEnd = (end: End): end is PointEnd => "point" in end;

// Flow checks revisit many ports on the same immutable list of parts.
const partsById = new WeakMap<Document["parts"],Map<string,Part>>();
export function findPart(doc: Document, id: string): Part | undefined {
  if (doc.parts.length < 32) return doc.parts.find(p => p.id === id);
  let index = partsById.get(doc.parts);
  if (!index) {
    index = new Map();
    for (const p of doc.parts) if (!index.has(p.id)) index.set(p.id,p);
    partsById.set(doc.parts,index);
  }
  return index.get(id);
}
export const findJunction = (doc: Document, id: string): Junction | undefined => doc.junctions.find((j) => j.id === id);
export const findLine = (doc: Document, id: string): Line | undefined => doc.lines.find((l) => l.id === id);

/** A hose reel can take its inlet directly at the hub. */
export const isReelHub = (type: unknown, port: unknown) => type === "hose-reel" && port === "in";
