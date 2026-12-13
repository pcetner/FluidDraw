// The three part types of step 1. Every port is on the 10-unit grid at every
// 90-degree turn, because every port offset is a multiple of 10.

import type { PartType, PartTypeId } from "./model";

const H = Math.sqrt(3) * 10; // half the base of the pump triangle

const pump: PartType = {
  type: "pump",
  name: "Pump",
  bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
  ports: [
    { name: "in", at: [-20, 0], direction: [-1, 0] },
    { name: "out", at: [20, 0], direction: [1, 0] },
  ],
  shapes: [
    { kind: "circle", centre: [0, 0], radius: 20, fill: "panel" },
    { kind: "polygon", points: [[-10, -H], [20, 0], [-10, H]], fill: "none" },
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
  shapes: [
    { kind: "polygon", points: [[-20, -10], [0, 0], [-20, 10]], fill: "panel" },
    { kind: "polygon", points: [[20, -10], [0, 0], [20, 10]], fill: "panel" },
    { kind: "circle", centre: [0, 0], radius: 5, fill: "panel" },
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
