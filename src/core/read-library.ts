import { isReelHub } from "./model";
import type { ChangedSymbol, OwnType, Rect, TypeLibrary } from "./model";
import { FORBIDDEN_NAMES } from "./json";
import { lettersProblem, MAX_LETTERS } from "./names";
import { findStyle, groups, partTypes } from "./parts";
import { coordinate, flag, labelText, list, readShapes, vector } from "./read-shapes";
import { fail, record } from "./schema";

export const MAX_TYPES = 256;

function identifier(value: unknown, where: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value) || FORBIDDEN_NAMES.has(value) || Object.hasOwn(Object.prototype, value))
    fail(`Give ${where} a distinct identifier of 1 to 64 letters, digits, hyphens or underscores.`);
  return value;
}

function unique(used: Set<string>, value: string, where: string) {
  if (used.has(value)) fail(`The value "${value}" occurs twice in ${where}. Choose a different value.`);
  used.add(value);
}

function readBounds(raw: unknown, where: string): Rect {
  if (!record(raw)) fail(`Give ${where} as an object with x0, y0, x1 and y1.`);
  const x0 = coordinate(raw.x0, where), y0 = coordinate(raw.y0, where);
  const x1 = coordinate(raw.x1, where), y1 = coordinate(raw.y1, where);
  if (x0 >= x1 || y0 >= y1) fail(`Give ${where} a positive width and height.`);
  return { x0, y0, x1, y1 };
}

function checkPaths(raw: unknown, ports: Set<string>, where: string) {
  if (raw === undefined) return;
  const used = new Set<string>();
  for (const path of list(raw, where, 64)) {
    for (const name of list(path, where, 64, 1)) {
      if (typeof name !== "string" || !ports.has(name)) fail(`Use a port of this type in ${where}.`);
      unique(used, name, where);
    }
  }
}

export function readOwnType(raw: unknown, where: string): OwnType {
  if (!record(raw)) fail(`Give ${where} as a part type in braces.`);
  identifier(raw.id, where + ".id");
  labelText(raw.name, where + ".name");
  if (raw.group !== "own" && !groups.some((g) => g.id === raw.group))
    fail(`Choose an existing group or "own" for ${where}.group.`);
  if (typeof raw.letters !== "string" || lettersProblem(raw.letters))
    fail(`Give ${where}.letters as 1 to ${MAX_LETTERS} characters without spaces.`);
  if (raw.basedOn !== undefined) identifier(raw.basedOn, where + ".basedOn");
  if (raw.endsPath !== undefined) flag(raw.endsPath, where + ".endsPath");
  const bounds = readBounds(raw.bounds, where + ".bounds");
  const ports = new Set<string>(), places = new Set<string>();
  for (const [i, port] of list(raw.ports, where + ".ports", 64).entries()) {
    const at = `${where}.ports[${i}]`;
    if (!record(port)) fail(`Give ${at} as a named port in braces.`);
    unique(ports, labelText(port.name, at + ".name", 64), where + ".ports");
    const [x, y] = vector(port.at, at + ".at"), [dx, dy] = vector(port.direction, at + ".direction");
    const hub = isReelHub(raw.basedOn,port.name);
    if (x % 10 || y % 10 || x < bounds.x0 || x > bounds.x1 || y < bounds.y0 || y > bounds.y1 ||
      !hub && !(x === bounds.x0 || x === bounds.x1 || y === bounds.y0 || y === bounds.y1))
      fail(`Place ${at} on the 10-unit grid on the border of the bounds.`);
    if (hub ? Math.abs(dx)+Math.abs(dy) !== 1 || dx*dy !== 0 : !(dy === 0 && (dx === -1 && x === bounds.x0 || dx === 1 && x === bounds.x1) ||
      dx === 0 && (dy === -1 && y === bounds.y0 || dy === 1 && y === bounds.y1)))
      fail(`Point ${at}.direction straight out from its border with a unit vector.`);
    unique(places, `${x},${y}`, where + ".ports");
  }
  checkPaths(raw.paths, ports, where + ".paths");
  const positions = new Set<string>(), names = new Set<string>(), normals = new Set<string>();
  if (raw.positions !== undefined) for (const p of list(raw.positions, where + ".positions", 64)) {
    if (!record(p)) fail(`Give each position in ${where} as an object in braces.`);
    unique(positions, identifier(p.id, where + ".positions.id"), where + ".positions");
    unique(names, labelText(p.name, where + ".positions.name").toLowerCase(), where + ".positions");
    checkPaths(p.paths, ports, where + ".positions." + p.id + ".paths");
    if (p.role !== "go" && p.role !== "stop" && p.role !== "none") fail(`Choose go, stop or none for the position role in ${where}.`);
    if (p.normal !== undefined) unique(normals, labelText(p.normal, where + ".positions.normal", 24), where + ".positions");
  }
  readShapes(raw.shapes, bounds, positions, where + ".shapes");
  return raw as unknown as OwnType;
}

export function readSymbol(raw: unknown, where: string): ChangedSymbol {
  if (!record(raw)) fail(`Give ${where} as a symbol in braces.`);
  const type = partTypes.find((t) => t.type === raw.type);
  if (!type) fail(`Choose a built-in part type for ${where}.type.`);
  if (!findStyle(raw.style)) fail(`Choose custom, isa or iso1219 for ${where}.style.`);
  readShapes(raw.shapes, type.bounds, new Set(type.positions?.map((p) => p.id)), where + ".shapes");
  return raw as unknown as ChangedSymbol;
}

/** The file reader also keeps the old reserved port-name lists as opaque data. */
export const reservedType = (v: unknown): boolean => record(v) && v.id === undefined && typeof v.type === "string" &&
  Array.isArray(v.ports) && v.ports.every((p) => typeof p === "string") && v.shapes === undefined;

export function readTypeLibrary(raw: Record<string, unknown>): TypeLibrary | undefined {
  const types = list(raw.types === undefined ? [] : raw.types, "library.types", MAX_TYPES).flatMap((v, i) =>
    reservedType(v) ? [] : [readOwnType(v, `library.types[${i}]`)]);
  const ids = new Set<string>(), names = new Set<string>();
  for (const t of types) {
    unique(ids, t.id, "the part type identifiers");
    unique(names, t.name.toLowerCase(), "the part type names");
  }
  const symbols = list(raw.symbols === undefined ? [] : raw.symbols, "library.symbols", partTypes.length * 3)
    .map((v, i) => readSymbol(v, `library.symbols[${i}]`));
  const used = new Set<string>();
  for (const s of symbols) unique(used, s.type + "/" + s.style, "library.symbols");
  return types.length || symbols.length ? { types, symbols } : undefined;
}
