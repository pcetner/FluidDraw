// Small builders for the shapes of a symbol, and what the page and the tests
// need to know about a shape: when it is drawn, which fill it has, and how
// far it reaches. Pure functions. A builder gives plain data.

import type { Fill, PartType, Shape, Step, Vec } from "./model";
import { verticalRadius } from "./model";

const round = (value: number): number => Math.round(value * 100) / 100 + 0;
const point = (x: number, y: number): Vec => [round(x), round(y)];

// --------------------------------------------------------------- builders

export const line = (...points: Vec[]): Shape => ({ kind: "polyline", points });
export const dashed = (...points: Vec[]): Shape => ({ kind: "polyline", points, dash: true });
export const circle = (centre: Vec, radius: number, fill: Fill): Shape => ({ kind: "circle", centre, radius, fill });
export const polygon = (fill: Fill, ...points: Vec[]): Shape => ({ kind: "polygon", points, fill });
/** A rectangle from the corner (x0, y0) to the corner (x1, y1). */
export const box = (x0: number, y0: number, x1: number, y1: number, fill: Fill): Shape =>
  polygon(fill, [x0, y0], [x1, y0], [x1, y1], [x0, y1]);
export const text = (at: Vec, letters: string, size: number): Shape => ({ kind: "text", at, text: letters, size });

/** The same shapes, drawn only in these positions. */
export const only = (positions: readonly string[], ...shapes: Shape[]): Shape[] =>
  shapes.map((shape) => ({ ...shape, in: positions }));

/** The point on a circle at an angle in degrees. 0 is to the right, and the angle grows clockwise on the page. */
export function onCircle(centre: Vec, radius: number, degrees: number): Vec {
  const a = (degrees * Math.PI) / 180;
  return point(centre[0] + radius * Math.cos(a), centre[1] + radius * Math.sin(a));
}

/** An open arc of a circle, clockwise on the page from one angle to another, in degrees. */
export function arc(centre: Vec, radius: number, from: number, to: number): Shape {
  // Pieces of at most 120 degrees, so that no piece is the long way round.
  const pieces = Math.max(1, Math.ceil((to - from) / 120));
  const steps: Step[] = [];
  for (let i = 1; i <= pieces; i++) steps.push({ to: onCircle(centre, radius, from + ((to - from) * i) / pieces), radius, clockwise: true });
  return { kind: "path", start: onCircle(centre, radius, from), steps, fill: "none" };
}

/** A solid arrowhead with its tip at a point. `direction` is where the arrow points. */
export function arrowHead(tip: Vec, direction: Vec, length: number, width: number): Shape {
  const size = Math.hypot(direction[0], direction[1]);
  const u: Vec = [direction[0] / size, direction[1] / size];
  const back: Vec = [tip[0] - u[0] * length, tip[1] - u[1] * length];
  const half = width / 2;
  return polygon("ink", point(tip[0], tip[1]), point(back[0] - u[1] * half, back[1] + u[0] * half), point(back[0] + u[1] * half, back[1] - u[0] * half));
}

/** A straight arrow: a line from `from`, and a solid head with its tip at `to`. */
export function arrow(from: Vec, to: Vec, length = 6, width = 5): Shape[] {
  const d: Vec = [to[0] - from[0], to[1] - from[1]];
  const size = Math.hypot(d[0], d[1]);
  // The line stops inside the head, so that its round end does not show at the tip.
  const end = point(to[0] - (d[0] / size) * length * 0.6, to[1] - (d[1] / size) * length * 0.6);
  return [line(from, end), arrowHead(to, d, length, width)];
}

/** An arrow along a circle, clockwise on the page: the mark of a machine that turns. */
export function turnArrow(centre: Vec, radius: number, from: number, to: number): Shape[] {
  const a = (to * Math.PI) / 180;
  const tangent: Vec = [-Math.sin(a), Math.cos(a)];
  const end = onCircle(centre, radius, to);
  const tip = point(end[0] + tangent[0] * 2.5, end[1] + tangent[1] * 2.5);
  return [arc(centre, radius, from, to), arrowHead(tip, tangent, 5.5, 5.5)];
}

/** A spring: a zigzag line from one point to another, with `turns` corners that reach `reach` to each side. */
export function spring(from: Vec, to: Vec, turns: number, reach: number): Shape {
  const d: Vec = [to[0] - from[0], to[1] - from[1]];
  const size = Math.hypot(d[0], d[1]);
  const n: Vec = [-d[1] / size, d[0] / size];
  const points: Vec[] = [from];
  for (let i = 0; i < turns; i++) {
    const t = (i + 0.5) / turns, side = i % 2 === 0 ? reach : -reach;
    points.push(point(from[0] + d[0] * t + n[0] * side, from[1] + d[1] * t + n[1] * side));
  }
  points.push(to);
  return { kind: "polyline", points };
}

/** The two triangles of a valve body, tip to tip, 40 long and 20 high. */
export const bowTie = (fill: Fill = "body"): Shape[] => [
  polygon(fill, [-20, -10], [0, 0], [-20, 10]),
  polygon(fill, [20, -10], [0, 0], [20, 10]),
];

// ----------------------------------------------------------------- facts

/** True if the shape is drawn in a position. With no position, the first position of the type counts. */
export function isDrawn(shape: Shape, type: Pick<PartType, "positions">, position: string | undefined): boolean {
  if (!shape.in) return true;
  const shown = position ?? type.positions?.[0]?.id;
  return shown !== undefined && shape.in.includes(shown);
}

/** The fill of a shape in a position. A line has none. */
export function fillOf(shape: Shape, position: string | undefined): Fill | "text" {
  if (shape.kind === "polyline") return "none";
  if (shape.kind === "text") return "text";
  return (position !== undefined && shape.fillIn?.[position]) || shape.fill;
}

export const stepTo = (step: Step): Vec => ("to" in step ? step.to : step);

/** The centre of the circle of an arc from `a` to `b`. */
export function arcCentre(a: Vec, b: Vec, radius: number, clockwise: boolean): Vec {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const half = Math.hypot(dx, dy) / 2;
  const h = Math.sqrt(Math.max(0, radius * radius - half * half));
  // The short arc. For a clockwise arc on the page, the centre is to the right of the way from a to b.
  const side = clockwise ? 1 : -1;
  return [mx - (dy / (2 * half)) * h * side, my + (dx / (2 * half)) * h * side];
}

/** Points on the outline of a shape. The shape reaches no further than these points, but for the width of its line. */
export function outline(shape: Shape): Vec[] {
  switch (shape.kind) {
    case "circle": {
      const [x, y] = shape.centre, r = shape.radius;
      return [[x - r, y], [x + r, y], [x, y - r], [x, y + r]];
    }
    case "polygon":
    case "polyline":
      return [...shape.points];
    case "text": {
      // A capital letter is about 0.65 of the size wide and 0.72 high.
      const w = shape.text.length * shape.size * 0.65, h = shape.size * 0.72;
      const [x, y] = shape.at;
      return [[x - w / 2, y - h / 2], [x + w / 2, y + h / 2]];
    }
    case "path": {
      const points: Vec[] = [shape.start];
      let at = shape.start;
      for (const step of shape.steps) {
        const to = stepTo(step);
        if ("to" in step) {
          const sy = (step[verticalRadius] ?? step.radius) / step.radius;
          const c = arcCentre([at[0],at[1]/sy], [to[0],to[1]/sy], step.radius, step.clockwise);
          const a0 = Math.atan2(at[1]/sy - c[1], at[0] - c[0]);
          let sweep = Math.atan2(to[1]/sy - c[1], to[0] - c[0]) - a0;
          if (step.clockwise && sweep < 0) sweep += 2 * Math.PI;
          if (!step.clockwise && sweep > 0) sweep -= 2 * Math.PI;
          // A circular arc reaches its extreme coordinates at quarter turns.
          const quarter = Math.PI / 2;
          const lo = Math.min(a0, a0 + sweep), hi = Math.max(a0, a0 + sweep);
          for (let i = Math.ceil(lo / quarter); i <= Math.floor(hi / quarter); i++) {
            const a = i * quarter;
            points.push([c[0] + step.radius * Math.cos(a), sy*(c[1] + step.radius * Math.sin(a))]);
          }
        }
        points.push(to);
        at = to;
      }
      return points;
    }
  }
}

/**
 * What a symbol looks like in a position, without the colour of the position:
 * the shapes that are drawn, each with its fill. Two positions with the same
 * text differ in colour only.
 */
export function look(shapes: readonly Shape[], type: Pick<PartType, "positions">, position: string): string {
  return shapes.filter((shape) => isDrawn(shape, type, position)).map((shape) => {
    const { in: _in, ...rest } = shape;
    const drawn = "fillIn" in rest ? (({ fillIn: _fillIn, ...bare }) => bare)(rest) : rest;
    return JSON.stringify({ ...drawn, fill: fillOf(shape, position) });
  }).join("\n");
}

export function transformShape(s: Shape, map: (p: Vec) => Vec, factor = 1, reflect = false): Shape {
  switch (s.kind) {
    case "polygon": case "polyline": return { ...s, points: s.points.map(map) };
    case "circle": return { ...s, centre: map(s.centre), radius: s.radius * factor };
    case "text": return { ...s, at: map(s.at), size: s.size * factor };
    case "path": return { ...s, start: map(s.start), steps: s.steps.map(step => "to" in step
      ? { ...step, to: map(step.to), radius: step.radius * factor, clockwise: reflect ? !step.clockwise : step.clockwise,
        ...(step[verticalRadius] !== undefined && {[verticalRadius]:step[verticalRadius]*factor}) }
      : map(step)) };
  }
}
