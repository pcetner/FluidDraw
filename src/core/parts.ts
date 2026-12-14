// The three part types of step 1. Every port is on the 10-unit grid at every
// 90-degree turn, because every port offset is a multiple of 10.
//
// A type can have positions, such as "open" and "closed". Each position has a
// name for the page and a colour role, and a shape can have another fill in a
// position, so that two positions differ in shape and not only in colour.
// A new part type needs only data here.

import type { Part, PartType, PartTypeId, Position } from "./model";

const H = Math.sqrt(3) * 10; // half the base of the pump triangle

const pump: PartType = {
  type: "pump",
  name: "Pump",
  bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  // Running: a filled triangle. Stopped: a hollow triangle.
  shapes: [
    { kind: "circle", centre: [0, 0], radius: 20, fill: "body" },
    { kind: "polygon", points: [[-10, -H], [20, 0], [-10, H]], fill: "none", fillIn: { running: "ink" } },
  ],
  positions: [
    { id: "running", name: "Running", role: "go" },
    { id: "stopped", name: "Stopped", role: "stop" },
  ],
};

const ballValve: PartType = {
  type: "ball-valve",
  name: "Ball valve",
  bounds: { x0: -20, y0: -10, x1: 20, y1: 10 },
  ports: [
    { name: "a", at: [-20, 0], direction: [-1, 0] },
    { name: "b", at: [20, 0], direction: [1, 0] },
  ],
  // Open: a hollow centre ball. Closed: a filled centre ball.
  shapes: [
    { kind: "polygon", points: [[-20, -10], [0, 0], [-20, 10]], fill: "body" },
    { kind: "polygon", points: [[20, -10], [0, 0], [20, 10]], fill: "body" },
    { kind: "circle", centre: [0, 0], radius: 5, fill: "panel", fillIn: { closed: "ink" } },
  ],
  positions: [
    { id: "open", name: "Open", role: "go", normal: "NO" },
    { id: "closed", name: "Closed", role: "stop", normal: "NC" },
  ],
};

const pressureGauge: PartType = {
  type: "pressure-gauge",
  name: "Pressure gauge",
  bounds: { x0: -14, y0: -14, x1: 14, y1: 20 },
  ports: [{ name: "process", at: [0, 20], direction: [0, 1] }],
  shapes: [
    { kind: "polyline", points: [[0, 14], [0, 20]] },
    { kind: "circle", centre: [0, 0], radius: 14, fill: "panel" },
    { kind: "polyline", points: [[0, 0], [7, -8]] },
    { kind: "circle", centre: [0, 0], radius: 1.6, fill: "ink" },
  ],
};

export const partTypes: readonly PartType[] = [pump, ballValve, pressureGauge];

const byId: Record<PartTypeId, PartType> = {
  "pump": pump,
  "ball-valve": ballValve,
  "pressure-gauge": pressureGauge,
};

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
