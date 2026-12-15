import type { Schematic } from "./file";
import { fileCoordinate, MAX_COORDINATE } from "./file";
import type { Document, End, Part, Vec } from "./model";
import { builtInType, findJunction } from "./model";
import { ANGLES, GRID, partBounds, partPort, rectsOverlap, rotate, same, scale, sub } from "./geometry";
import type { Connection, Operation, Placement, Side } from "./operation-schema";
import type { IdSource } from "./edit";
import { LINK, addLine, addPart, splitLine } from "./edit";
import { label, lineRef, partInfo, partRef } from "./references";
import { isBlocked, lineRoute } from "./route";
import { partType } from "./parts";
import { portIsFree } from "./connect";
import { branchPoints, sideTee } from "./tee-route";
import type { BranchEnd } from "./tee-route";

export function placement(file: Schematic, part: Part, at: Placement): Vec {
  if (!("gap" in at)) return at;
  const [direction, ref] = Object.entries(at).find(([k]) => k !== "gap")!;
  const gap = at.gap ?? 120;
  if (typeof ref !== "string") throw new Error("Give the name or identifier of the other part.");
  const other = partRef(file, ref), body = partBounds({...part, at: [0, 0]}, file.doc), target = partBounds(other, file.doc);
  const x = (target.x0 + target.x1 - body.x0 - body.x1) / 2;
  const y = (target.y0 + target.y1 - body.y0 - body.y1) / 2;
  const placed = (x: number, y: number): Vec => [fileCoordinate(x), fileCoordinate(y)];
  switch (direction) {
    case "right_of": return placed(target.x1 + gap - body.x0, y);
    case "left_of": return placed(target.x0 - gap - body.x1, y);
    case "above": return placed(x, target.y0 - gap - body.y1);
    default: return placed(x, target.y1 + gap - body.y0);
  }
}

function portEnd(file: Schematic, input: {part: string; port: string}) {
  const part = partRef(file, input.part);
  const port = partPort(part, input.port, file.doc);
  if (!port) throw new Error(`Port "${input.port}" is missing on ${part.id}. Choose ${partType(part, file.doc).ports.map((p) => p.name).join(" or ")}.`);
  return {part, port};
}

function join(doc: Document, id: string, a: End, b: End) {
  const result = addLine(doc, id, a, b);
  if (!result.ok) throw new Error(result.reason === "duplicate" ? "These ends already share a line. Choose another pair."
    : "Choose two different existing ends for the line.");
  return result.doc;
}

function tee(doc: Document, line: string, at: Vec, ids: IdSource) {
  const split = splitLine(doc, line, at, ids);
  if (!split) throw new Error(`Choose a point inside line ${line} for the tee, away from its port ends.`);
  return split;
}

function branchEnd(file: Schematic, input: Connection): BranchEnd {
  if ("line" in input) return {line: lineRef(file, input.line), at: input.at};
  if ("part" in input) return {end: {...input, part: portEnd(file, input).part.id}};
  if ("point" in input && input.use === undefined) return {end:{point:input.point}};
  if ("junction" in input && !findJunction(file.doc, input.junction))
    throw new Error(`Junction "${input.junction}" is missing. Use a junction listed by describe.`);
  return {end: input};
}

export function connect(file: Schematic, from: Connection, to: Connection, ids: IdSource): Document {
  const a = branchEnd(file, from), b = branchEnd(file, to);
  if ("end" in a && "end" in b) return join(file.doc, ids("line"), a.end, b.end);
  if ("line" in a && "line" in b && a.line === b.line)
    throw new Error("Two tees on the same line already share the pipe between them. Choose ends on different lines.");
  const points = ("line" in a && !a.at || "line" in b && !b.at) ? branchPoints(file.doc, a, b) : undefined;
  let doc = file.doc;
  function endpoint(input: BranchEnd, index: 0 | 1): End {
    if ("end" in input) return input.end;
    const split = tee(doc, input.line.id, input.at ?? points![index], ids);
    doc = split.doc;
    return {junction: split.junction};
  }
  const head = endpoint(a, 0), tail = endpoint(b, 1);
  return join(doc, ids("line"), head, tail);
}

const outward: Record<Side, Vec> = {above: [0,-1], below: [0,1], left: [-1,0], right: [1,0]};
type Attached = Extract<Operation, {op: "add_part"; from: unknown}>;

export function attachPart(file: Schematic, part: Part, op: Attached, ids: IdSource): Document {
  let doc = file.doc, at: Vec, dir: Vec, end: End;
  if ("side" in op) {
    const line = lineRef(file, op.from.line);
    dir = outward[op.side];
    at = sideTee(doc, line, dir, op.from.at);
    const split = tee(doc, line.id, at, ids);
    doc = split.doc;
    end = {junction: split.junction};
  } else {
    const source = portEnd(file, op.from);
    end = {part: source.part.id, port: source.port.name};
    if (!portIsFree(doc, end.part, end.port)) throw new Error(`Port ${end.port} on ${op.from.part} is occupied. Choose a free port or tee into its line.`);
    at = source.port.at;
    dir = source.port.direction;
  }
  const ports = partType(part, file.doc).ports;
  const port = op.port === undefined ? ports[0]! : ports.find((p) => p.name === op.port);
  if (!port) throw new Error(`Choose a port on the new ${part.type} from ${ports.map((p) => p.name).join(", ")}.`);
  const angle = ANGLES.find((a) => same(rotate(port.direction, a), scale(dir, -1)))!;
  if (op.angle !== undefined && op.angle !== angle)
    throw new Error(`At angle ${op.angle}, port ${port.name} does not face the connection. Use angle ${angle} or omit angle.`);
  const base = sub(at, rotate(port.at, angle));
  const axis = dir[0] === 0 ? 1 : 0, sign = dir[axis];
  if (base[1-axis]! % GRID !== 0) throw new Error("A straight connection cannot align on the 10-unit grid here. Move the source onto the grid.");
  const linkedPort = {part: part.id, port: port.name}, id = ids("line");
  const minimumGap = builtInType(part.type,file.doc) === "tank" && "part" in end && file.doc.parts.some(p => p.id === end.part && p.type === "tank") ? GRID : LINK;
  function trial(gap: number) {
    const center = sign * Math.ceil((base[axis]*sign + Math.max(minimumGap, gap))/GRID)*GRID;
    const at: Vec = axis === 0 ? [center, base[1]] : [base[0], center];
    if (Math.abs(center) > MAX_COORDINATE) return {outside: true};
    const placed = {...part, angle, at};
    const bounds = partBounds(placed, file.doc);
    const blocker = doc.parts.find((p) => rectsOverlap(bounds, partBounds(p, file.doc)));
    if (blocker) return {blocker};
    const next = join(addPart(doc, placed), id, end, linkedPort), line = next.lines.at(-1)!;
    if (lineRoute(next, line).length === 2 && !isBlocked(next, line)) return {doc: next};
    return {};
  }
  const gap = op.gap ?? minimumGap, result = trial(gap);
  if (result.doc) return result.doc;
  if (result.outside) throw new Error(`The gap places the part outside the drawing limit of ${MAX_COORDINATE} units. Reduce the gap or move the source.`);
  // The body can first fit just before or just after an obstacle. Verify the
  // suggested gap with the same grid rounding and straight-pipe check.
  const gaps = new Set([minimumGap]);
  const edges = (p: Part) => {
    const r = partBounds(p, file.doc);
    return (axis === 0 ? [r.x0*sign, r.x1*sign] : [r.y0*sign, r.y1*sign]).sort((a,b) => a-b);
  };
  const body = edges({...part, angle, at: base});
  const origin = base[axis]*sign;
  for (const obstacle of doc.parts) {
    const other = edges(obstacle);
    const before = Math.ceil((origin + other[0]! - body[1]!)/GRID)*GRID - GRID;
    const after = Math.floor((origin + other[1]! - body[0]!)/GRID)*GRID + GRID;
    gaps.add(fileCoordinate(before-origin));
    gaps.add(fileCoordinate(after-origin));
  }
  const alternative = [...gaps].filter((n) => n >= minimumGap).sort((a,b) => Math.abs(a-gap)-Math.abs(b-gap)).find((n) => trial(n).doc);
  const reason = result.blocker ? `The new ${part.type} overlaps ${label(partInfo(file, result.blocker))}.` : "The straight pipe is obstructed.";
  throw new Error(reason + (alternative === undefined ? " Move the obstacle or choose another port or tee point." : ` Use gap ${alternative}.`));
}
