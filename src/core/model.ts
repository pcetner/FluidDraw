// The schematic as plain data. Nothing here knows about the page.

export type Vec = readonly [number, number];
export type Angle = 0 | 90 | 180 | 270;
export type PartTypeId = "pump" | "ball-valve" | "pressure-gauge";

export interface Part {
  readonly id: string;
  readonly type: PartTypeId;
  readonly at: Vec;
  readonly angle: Angle;
}

export interface Junction {
  readonly id: string;
  readonly at: Vec;
}

export interface PortEnd { readonly part: string; readonly port: string }
export interface JunctionEnd { readonly junction: string }
export interface PointEnd { readonly point: Vec }
/** A line end is at a port, at a junction, or at a free point (a loose end). */
export type End = PortEnd | JunctionEnd | PointEnd;

export interface Line {
  readonly id: string;
  readonly from: End;
  readonly to: End;
  /** Interior points that the user fixed. Empty means the route is automatic. */
  readonly bends: readonly Vec[];
}

export interface Document {
  readonly parts: readonly Part[];
  readonly junctions: readonly Junction[];
  readonly lines: readonly Line[];
}

export interface Rect { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

export interface Port {
  readonly name: string;
  /** Position relative to the part position, at angle 0. */
  readonly at: Vec;
  /** Unit vector that points away from the part, at angle 0. */
  readonly direction: Vec;
}

export type Fill = "panel" | "ink" | "none";
export type Shape =
  | { readonly kind: "circle"; readonly centre: Vec; readonly radius: number; readonly fill: Fill }
  | { readonly kind: "polygon"; readonly points: readonly Vec[]; readonly fill: Fill }
  | { readonly kind: "polyline"; readonly points: readonly Vec[] };

export interface PartType {
  readonly type: PartTypeId;
  readonly name: string;
  /** The body at angle 0, relative to the part position. */
  readonly bounds: Rect;
  readonly ports: readonly Port[];
  /** The symbol at angle 0, drawn in order. */
  readonly shapes: readonly Shape[];
}

/** The items that an edit acts on, by ID. */
export interface Selection {
  readonly parts: readonly string[];
  readonly junctions: readonly string[];
  readonly lines: readonly string[];
}

export const emptyDocument: Document = { parts: [], junctions: [], lines: [] };

export const isPortEnd = (end: End): end is PortEnd => "part" in end;
export const isJunctionEnd = (end: End): end is JunctionEnd => "junction" in end;
export const isPointEnd = (end: End): end is PointEnd => "point" in end;

export const findPart = (doc: Document, id: string): Part | undefined => doc.parts.find((p) => p.id === id);
export const findJunction = (doc: Document, id: string): Junction | undefined => doc.junctions.find((j) => j.id === id);
export const findLine = (doc: Document, id: string): Line | undefined => doc.lines.find((l) => l.id === id);
