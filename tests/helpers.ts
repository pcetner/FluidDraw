import type { Angle, Document, Part, PartTypeId, Vec } from "../src/core/model";

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

export const part = (id: string, type: PartTypeId, at: Vec, angle: Angle = 0): Part => ({ id, type, at, angle });

export const doc = (d: Partial<Document>): Document =>
  deepFreeze({ parts: d.parts ?? [], junctions: d.junctions ?? [], lines: d.lines ?? [] });

/** A route is clean if it is orthogonal and has no repeated or collinear points. */
export function routeProblem(route: readonly Vec[]): string | undefined {
  if (route.length < 2) return "fewer than two points";
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i]!, b = route[i + 1]!;
    if (a[0] === b[0] && a[1] === b[1]) return `repeated point at ${i}`;
    if (a[0] !== b[0] && a[1] !== b[1]) return `diagonal segment at ${i}`;
  }
  for (let i = 0; i + 2 < route.length; i++) {
    const a = route[i]!, b = route[i + 1]!, c = route[i + 2]!;
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) return `collinear point at ${i + 1}`;
  }
  return undefined;
}
