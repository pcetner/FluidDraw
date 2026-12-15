import { fileCoordinate, type Schematic } from "../file";
import { add, rotate } from "../geometry";
import { verticalRadius, type Part, type Shape, type Vec } from "../model";
import { findPosition, partType, symbolOf } from "../parts";
import { arcCentre, fillOf, isDrawn } from "../shapes";
import { positionOf } from "../states";
import { palette } from "../svg";

export type Graphic = {points: Vec[]; fill?: string; dash?: boolean; ink?: string} | {text: string; at: Vec; size: number};
export const light = palette("light");

export function channels(hex: string): [number, number, number] {
  const digits = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join("") : hex.slice(1);
  const rgb = parseInt(digits, 16);
  return [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255];
}

function vertices(shape: Exclude<Shape, {kind: "text"}>): Vec[] {
  if (shape.kind === "polyline") return [...shape.points];
  if (shape.kind === "polygon") return [...shape.points, shape.points[0]!];
  if (shape.kind === "circle") {
    return Array.from({length: 33}, (_, i) => {
      const angle = i * Math.PI / 16;
      return [shape.centre[0] + shape.radius * Math.cos(angle), shape.centre[1] + shape.radius * Math.sin(angle)];
    });
  }
  const points: Vec[] = [shape.start];
  for (const step of shape.steps) {
    if (!("to" in step)) { points.push(step); continue; }
    const a = points[points.length - 1]!, b = step.to;
    if (a[0] === b[0] && a[1] === b[1]) continue;
    const sy = (step[verticalRadius] ?? step.radius) / step.radius;
    const c = arcCentre([a[0], a[1] / sy], [b[0], b[1] / sy], step.radius, step.clockwise);
    const start = Math.atan2(a[1] / sy - c[1], a[0] - c[0]);
    let sweep = Math.atan2(b[1] / sy - c[1], b[0] - c[0]) - start;
    if (step.clockwise && sweep < 0) sweep += 2 * Math.PI;
    if (!step.clockwise && sweep > 0) sweep -= 2 * Math.PI;
    const count = Math.ceil(Math.abs(sweep) / (Math.PI / 16));
    const radius = Math.hypot(a[0] - c[0], a[1] / sy - c[1]);
    for (let i = 1; i < count; i++) {
      const angle = start + sweep * i / count;
      points.push([c[0] + radius * Math.cos(angle), (c[1] + radius * Math.sin(angle)) * sy]);
    }
    points.push(b);
  }
  if (shape.closed) points.push(shape.start);
  return points;
}

export function symbolGraphics(file: Schematic, part: Part, state: string, roundCoordinates = false): Graphic[] {
  const type = partType(part, file.doc);
  const position = positionOf(file.states, state, part, file.doc)?.position;
  const world = (p: Vec): Vec => {
    const at = add(part.at, rotate(p, part.angle));
    return roundCoordinates ? [fileCoordinate(at[0]), fileCoordinate(at[1])] : at;
  };
  const role = position && findPosition(part.type, position, file.doc)?.role;
  const fills = {go: light("go-fill"), stop: light("stop-fill"), body: light(role && role !== "none" ? role + "-fill" : "paper"), panel: light("paper"),
    ink: light("ink"), none: undefined, text: undefined};
  return symbolOf(type, file.style).shapes.filter(s => isDrawn(s, type, position)).map(s =>
    s.kind === "text" ? {text: s.text, size: s.size, at: world(s.at)} :
      {points: vertices(s).map(world), fill: fills[fillOf(s, position)], dash: !!s.dash});
}

