import type { Rect, Shape, Vec } from "./model";
import { outline } from "./shapes";
import { fail, record } from "./schema";

export function list(value: unknown, where: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    fail(`Give ${where} as a list with ${min} to ${max} entries.`);
  return value;
}

export function labelText(value: unknown, where: string, max = 80): string {
  if (typeof value !== "string" || !value || value.trim() !== value || value.length > max || /[\u0000-\u001f\u007f]/.test(value))
    fail(`Give ${where} as visible text of 1 to ${max} characters without spaces at either end.`);
  return value;
}

export function coordinate(n: unknown, where: string): number {
  if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 10000)
    fail(`Give ${where} as a finite number between -10000 and 10000.`);
  return n;
}

export function vector(value: unknown, where: string): Vec {
  const pair = list(value, where, 2, 2);
  return [coordinate(pair[0], where), coordinate(pair[1], where)];
}

function positive(value: unknown, where: string): void {
  if (coordinate(value, where) <= 0) fail(`Give ${where} as a positive number.`);
}

export function flag(value: unknown, where: string): void {
  if (typeof value !== "boolean") fail(`Use true or false for ${where}.`);
}

function fill(value: unknown, where: string): void {
  if (!["body", "ink", "panel", "go", "stop", "none"].some((f) => f === value))
    fail(`Choose body, ink, panel, go, stop or none for ${where}.`);
}

export function readShapes(value: unknown, bounds: Rect, positions: Set<string>, where: string): readonly Shape[] {
  const shapes = list(value, where, 256, 1);
  let points = 0;
  for (const [i, s] of shapes.entries()) {
    const at = `${where}[${i}]`;
    if (!record(s)) fail(`Give ${at} as a shape in braces.`);
    if (Array.isArray(s.dash)) {
      for (const length of list(s.dash, at + ".dash", 2, 2)) positive(length, at + ".dash");
    } else if (s.dash !== undefined) flag(s.dash, at + ".dash");
    if (s.in !== undefined) {
      const shown = list(s.in, at + ".in", positions.size);
      if (shown.some((p) => typeof p !== "string" || !positions.has(p)) || new Set(shown).size !== shown.length)
        fail(`Use distinct positions of this type in ${at}.in.`);
    }
    switch (s.kind) {
      case "polyline": case "polygon": {
        const vertices = list(s.points, at + ".points", 256, s.kind === "polygon" ? 3 : 2);
        for (const p of vertices) vector(p, at + ".points");
        points += vertices.length;
        break;
      }
      case "circle":
        vector(s.centre, at + ".centre");
        positive(s.radius, at + ".radius");
        points++;
        break;
      case "text":
        vector(s.at, at + ".at");
        labelText(s.text, at + ".text", 120);
        positive(s.size, at + ".size");
        points++;
        break;
      case "path": {
        let from = vector(s.start, at + ".start");
        const steps = list(s.steps, at + ".steps", 256, 1);
        for (const step of steps) {
          if (!record(step)) { from = vector(step, at + ".steps"); continue; }
          const to = vector(step.to, at + ".steps.to");
          positive(step.radius, at + ".steps.radius");
          flag(step.clockwise, at + ".steps.clockwise");
          const chord = Math.hypot(to[0] - from[0], to[1] - from[1]);
          if (!chord || chord > 2 * Number(step.radius) + 0.011)
            fail(`Give the arc in ${at} distinct ends at most two radii apart.`);
          from = to;
        }
        points += steps.length + 1;
        if (s.closed !== undefined) flag(s.closed, at + ".closed");
        break;
      }
      default: fail(`Choose polyline, polygon, circle, path or text for ${at}.kind.`);
    }
    if (s.kind !== "text" && s.kind !== "polyline") {
      fill(s.fill, at + ".fill");
      if (s.fillIn !== undefined) {
        if (!record(s.fillIn)) fail(`Give ${at}.fillIn as an object of positions and fills.`);
        for (const [id, v] of Object.entries(s.fillIn)) {
          if (!positions.has(id)) fail(`Use a position of this type in ${at}.fillIn.`);
          fill(v, at + ".fillIn");
        }
      }
    }
    if (points > 4096) fail(`Use at most 4096 points in ${where}.`);
    if (outline(s as unknown as Shape).some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || x < bounds.x0 - 0.011 || x > bounds.x1 + 0.011 ||
      y < bounds.y0 - 0.011 || y > bounds.y1 + 0.011)) fail(`Keep ${at} inside the bounds of the part.`);
  }
  return shapes as Shape[];
}
