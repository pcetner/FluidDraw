// Edits. Every function takes a document and returns a new document.
// No function changes its input.

import { cleanSections, sectionSource } from "./section";
import { GRID } from "./geometry";
import { isUse } from "./child-geometry";
import type { Angle, Document, End, Line, Part, Selection, Vec } from "./model";
import { joinValues, splitValues } from "./values";
import { offersNormal } from "./part-types/fields";
import { builtInType, findJunction, findLine, findPart, isJunctionEnd, isPointEnd, isPortEnd } from "./model";
import { hasLineBetween, linesAt, portIsFree, sameEnd } from "./connect";
import { exitId } from "./section-end";
import { ANGLES, STUB, add, distance, dot, endPosition, repairLine, keepCorners, inRect, nearestOnRoute, partPort, partPorts, rectOf, resolveEnd, rotate, same, sameRoute, scale, simplify, snapToGrid, sub, throughPairs, turn } from "./geometry";
import { floatParts, lineRoute } from "./route";
import type { RouteEnd } from "./geometry";
import { findPosition, partType } from "./parts";

export type IdKind = "part" | "junction" | "line" | "state";
/** Gives a new ID on every call. IDs are never used twice. */
export type IdSource = (kind: IdKind) => string;
/** An ID source that also tells the highest number that it gave out for each kind. */
export interface CountedIds extends IdSource { readonly last: () => Record<IdKind, number> }

/**
 * IDs "p1", "j1", "l1", "s1" and up. `start` is the highest number that each
 * kind had before, for example in a saved file, so that no old ID comes back.
 */
export function idSource(start: Partial<Record<IdKind, number>> = {}): CountedIds {
  const count: Record<IdKind, number> = { part: start.part ?? 0, junction: start.junction ?? 0, line: start.line ?? 0, state: start.state ?? 0 };
  const prefix: Record<IdKind, string> = { part: "p", junction: "j", line: "l", state: "s" };
  const next = (kind: IdKind): string => `${prefix[kind]}${++count[kind]}`;
  return Object.assign(next, { last: () => ({ ...count }) });
}

/** The length of the line made when a port docks on a port or a gauge tees into a line. */
export const LINK = 40;
/** The least length of line left on each side of an inserted part. */
const MARGIN = 10;

export type Which = "from" | "to";
export type Refusal = "same-end" | "duplicate" | "missing" | "section-port";
/** The two input lines and the line left by a join. Closing a loop can remove both lines. */
export interface LineJoin { readonly first: Line; readonly second: Line; readonly result: Line | null }
export type EditResult = { readonly ok: true; readonly doc: Document; readonly joins?: readonly LineJoin[] } | { readonly ok: false; readonly reason: Refusal };

const refuse = (reason: Refusal): EditResult => ({ ok: false, reason });
const other = (which: Which): Which => (which === "from" ? "to" : "from");
export const withEnd = (line: Line, which: Which, end: End): Line =>
  which === "from" ? { ...line, from: end } : { ...line, to: end };
export const replaceLine = (doc: Document, line: Line): Document =>
  ({ ...doc, lines: doc.lines.map((l) => (l.id === line.id ? line : l)) });
export const replacePart = (doc: Document, part: Part): Document =>
  ({ ...doc, parts: doc.parts.map((p) => (p.id === part.id ? part : p)) });

/** The bends that make a line keep `route`. */
export const bendsOf = (route: readonly Vec[]): Vec[] => simplify(route).slice(1, -1);

/** Return these lines to the automatic route where it draws the same route as their bends. */
export function relax(doc: Document, ids: readonly string[]): Document {
  let d = doc;
  for (const id of ids) {
    const line = findLine(d, id);
    if (!line || line.bends.length === 0) continue;
    const auto: Line = { ...line, bends: [] };
    const trial = replaceLine(d, auto);
    if (sameRoute(lineRoute(trial, auto), lineRoute(d, line))) d = trial;
  }
  return d;
}

/**
 * After an end moved: make every user route orthogonal again and store its
 * real corners. A user route that now goes through the body of its part or
 * doubles back on itself, also after the repair of its ends, becomes automatic.
 */
export function normalise(doc: Document): Document {
  let changed = false;
  const lines = doc.lines.map((line) => {
    const next = repairLine(doc,line);
    if (next !== line) changed = true;
    return next;
  });
  return changed ? { ...doc, lines } : doc;
}

// ------------------------------------------------------------------ parts

export function addPart(doc: Document, part: Part): Document {
  return { ...doc, parts: [...doc.parts, part] };
}

/** Put a part at a position and an angle. Its lines follow. */
export function placePart(doc: Document, id: string, at: Vec, angle?: Angle): Document {
  const part = findPart(doc, id);
  if (!part) return doc;
  return normalise(replacePart(doc, { ...part, at, angle: angle ?? part.angle }));
}

export function turnParts(doc: Document, ids: readonly string[], by: 90 | -90): Document {
  const chosen = new Set(ids);
  if (!doc.parts.some((p) => chosen.has(p.id))) return doc;
  return normalise({
    ...doc,
    parts: doc.parts.map((p) => (chosen.has(p.id) ? { ...p, angle: turn(p.angle, by) } : p)),
  });
}

/** Flip each part in its place: left to right, or top to bottom, as the page shows it. */
export function flipParts(doc: Document, ids: readonly string[], axis: "horizontal" | "vertical"): Document {
  const chosen = new Set(ids);
  if (!doc.parts.some((p) => chosen.has(p.id) && !isUse(p))) return doc;
  return normalise({
    ...doc,
    parts: doc.parts.map((p) => {
      if (!chosen.has(p.id) || isUse(p)) return p;
      const { mirrored, ...rest } = p;
      return { ...rest, angle: turn(axis === "horizontal" ? 0 : 180, -p.angle), ...(!mirrored && { mirrored: true }) };
    }),
  });
}

/**
 * Set or clear the normal position of parts: the position of the hardware
 * with no signal, for example "open" for a normally open valve. A part whose
 * type has no such position does not change.
 */
export function setNormal(doc: Document, ids: readonly string[], normal: string | undefined): Document {
  const chosen = new Set(ids);
  let changed = false;
  const parts = doc.parts.map((p) => {
    if (!chosen.has(p.id) || p.normal === normal) return p;
    if (!offersNormal(p,doc)) return p;
    if (normal !== undefined && findPosition(p.type, normal, doc)?.normal === undefined) return p;
    changed = true;
    const { normal: _old, ...rest } = p;
    return normal === undefined ? rest : { ...rest, normal };
  });
  return changed ? { ...doc, parts } : doc;
}

/**
 * Move parts, junctions and lines by one offset. A free end moves with its
 * line. The bends of a line move only if both ends of the line move.
 */
export function moveItems(doc: Document, sel: Selection, delta: Vec): Document {
  if (delta[0] === 0 && delta[1] === 0) return doc;
  const parts = new Set(sel.parts), junctions = new Set(sel.junctions), lines = new Set(sel.lines);
  const moves = (end: End, line: Line): boolean =>
    isPortEnd(end) ? parts.has(end.part) : isJunctionEnd(end) ? junctions.has(end.junction) : !exitId(end) && lines.has(line.id);
  const shifted = (end: End): End => (isPointEnd(end) ? { ...end, point: add(end.point, delta) } : end);
  const next: Document = {
    ...doc,
    ...(sel.notes?.length && {notes:doc.notes?.map(n => sel.notes!.includes(n.id) ? {...n,at:add(n.at,delta)} : n) ?? []}),
    parts: doc.parts.map((p) => (parts.has(p.id) ? { ...p, at: add(p.at, delta) } : p)),
    junctions: doc.junctions.map((j) => (junctions.has(j.id) ? { ...j, at: add(j.at, delta) } : j)),
    lines: doc.lines.map((line) => {
      const f = moves(line.from, line), t = moves(line.to, line);
      if (!f && !t) return line;
      return {
        ...line,
        from: f ? shifted(line.from) : line.from,
        to: t ? shifted(line.to) : line.to,
        bends: f && t ? line.bends.map((b) => add(b, delta)) : line.bends,
      };
    }),
  };
  return normalise({...next,lines:next.lines.map((l,i) => l === doc.lines[i] ? l : keepCorners(doc,doc.lines[i]!,next,l))});
}

// ------------------------------------------------------------------ lines

export function addLine(doc: Document, id: string, from: End, to: End, bends: readonly Vec[] = []): EditResult {
  if (boxPort(doc,from) || boxPort(doc,to)) return refuse("section-port");
  if (!resolveEnd(doc, from) || !resolveEnd(doc, to)) return refuse("missing");
  if (sameEnd(from, to)) return refuse("same-end");
  if (hasLineBetween(doc, from, to)) return refuse("duplicate");
  return { ok: true, doc: normalise({ ...doc, lines: [...doc.lines, { id, from, to, bends }] }) };
}

function boxPort(doc: Document, end: End): boolean {
  return !!exitId(end) || isPortEnd(end) && !!doc.sections?.some(s => s.collapsed && s.id === end.part);
}

/** Put one end of a line at a port, a junction or a free point. */
export function setEnd(doc: Document, lineId: string, which: Which, end: End): EditResult {
  if (boxPort(doc,end)) return refuse("section-port");
  const line = findLine(doc, lineId);
  if (!line || !resolveEnd(doc, end)) return refuse("missing");
  const prior = line[which];
  if (exitId(prior)) return refuse("section-port");
  if (isPointEnd(prior) && prior.use && isPointEnd(end) && !end.use) end = {...end, use: prior.use};
  if (isPointEnd(prior) && prior.parentPort && isPointEnd(end) && !end.parentPort) end={...end,parentPort:prior.parentPort};
  const far = line[other(which)];
  if (sameEnd(end, far)) return refuse("same-end");
  if (hasLineBetween(doc, end, far, line.id)) return refuse("duplicate");
  return { ok: true, doc: normalise(replaceLine(doc, keepCorners(doc, line, doc, withEnd(line, which, end)))) };
}

/** Return a user-routed line to the automatic route. */
export function resetRoute(doc: Document, lineId: string): Document {
  const line = findLine(doc, lineId);
  if (!line || line.bends.length === 0) return doc;
  return replaceLine(doc, { ...line, bends: [] });
}

const needsStub = (end: RouteEnd | undefined, along: Vec): boolean => !!end?.dir && dot(end.dir, along) > 0;

/**
 * Move one segment of a line across itself by `offset`. The line stays
 * orthogonal. A free end moves with the segment. A junction gets a corner.
 * A port keeps a short stub and gets two corners.
 */
export function moveSegment(doc: Document, lineId: string, index: number, offset: number): Document {
  const line = findLine(doc, lineId);
  if (!line || offset === 0) return doc;
  const route = lineRoute(doc, line);
  const p = route[index], q = route[index + 1];
  if (!p || !q || same(p, q)) return doc;
  const shift: Vec = p[1] === q[1] ? [0, offset] : [offset, 0];
  const lastIndex = route.length - 2;
  const a = resolveEnd(doc, line.from), b = resolveEnd(doc, line.to);
  const stubA = index === 0 && needsStub(a, sub(q, p));
  const stubB = index === lastIndex && needsStub(b, sub(p, q));
  const stub = Math.min(STUB, distance(p, q) / (stubA && stubB ? 4 : 2));
  let from = line.from, to = line.to;

  const head: Vec[] = [];
  if (index > 0) head.push(...route.slice(0, index), add(p, shift));
  else if (isPointEnd(from) && !exitId(from)) { from = { ...from, point: add(p, shift) }; head.push(add(p, shift)); }
  else if (stubA && a?.dir) { const c = add(p, scale(a.dir, stub)); head.push(p, c, add(c, shift)); }
  else head.push(p, add(p, shift));

  const tail: Vec[] = [];
  if (index < lastIndex) tail.push(add(q, shift), ...route.slice(index + 2));
  else if (isPointEnd(to) && !exitId(to)) { to = { ...to, point: add(q, shift) }; tail.push(add(q, shift)); }
  else if (stubB && b?.dir) { const c = add(q, scale(b.dir, stub)); tail.push(add(c, shift), c, q); }
  else tail.push(add(q, shift), q);

  const bends = simplify([...head, ...tail]).slice(1, -1);
  return replaceLine(doc, { ...line, from, to, bends });
}

/**
 * Put a junction on a line and split the line there. Both halves keep the
 * route. The first half keeps the ID of the line.
 * If the point is an end of the line: a junction end is returned as it is, a
 * free end becomes a junction, and a port end gives undefined.
 */
export function splitLine(
  doc: Document, lineId: string, at: Vec, ids: IdSource,
): { doc: Document; junction: string } | undefined {
  const line = findLine(doc, lineId);
  if (!line) return undefined;
  const route = lineRoute(doc, line);
  const hit = nearestOnRoute(route, at);
  if (!hit) return undefined;
  const point = hit.point;
  const first = route[0]!, last = route[route.length - 1]!;
  if (same(point, first) || same(point, last)) {
    const which: Which = same(point, first) ? "from" : "to";
    const end = line[which];
    if (isJunctionEnd(end)) return { doc, junction: end.junction };
    if (isPortEnd(end) || exitId(end)) return undefined;
    const junction = ids("junction");
    const next = replaceLine(doc, withEnd(line, which, { junction }));
    return { doc: { ...next, junctions: [...doc.junctions, { id: junction, at: point }] }, junction };
  }
  const junction = ids("junction");
  const end: End = { junction };
  const withJunction: Document = { ...doc, junctions: [...doc.junctions, { id: junction, at: point }] };
  const before = route.slice(0, hit.segment + 1).filter((p) => !same(p, point));
  const after = route.slice(hit.segment + 1).filter((p) => !same(p, point));
  const [firstValues, secondValues] = splitValues(line);
  const half1: Line = { ...firstValues, to: end, bends: bendsOf([...before, point]) };
  const half2: Line = { ...secondValues, id: ids("line"), from: end, bends: bendsOf([point, ...after]) };
  const next = { ...withJunction, lines: doc.lines.flatMap((l) => (l.id === line.id ? [half1, half2] : [l])) };
  return { doc: relax(next, [half1.id, half2.id]), junction };
}

/**
 * Split a straight segment across two free ports. Prefer a pair that fits
 * without turning the part. Other ports keep their connections.
 */
export function insertPart(
  doc: Document, partId: string, lineId: string, near: Vec, ids: IdSource, round = snapToGrid,
): Document | undefined {
  const part = findPart(doc, partId), line = findLine(doc, lineId);
  if (!part || !line || [line.from, line.to].some(end => isPortEnd(end) && end.part === partId)) return undefined;
  const free = throughPairs(partType(part, doc)).filter(pair => pair.every(port => portIsFree(doc,partId,port.name)));
  if (!free.length) return undefined;

  // The route as it is without this part in its way.
  const route = lineRoute(floatParts(doc, [partId]), line);
  const hit = nearestOnRoute(route, near);
  if (!hit) return undefined;
  const s = route[hit.segment]!, e = route[hit.segment + 1]!;
  const length = distance(s, e);
  const k = s[1] === e[1] ? 0 : 1;                    // the axis the segment runs along
  const sign = e[k] > s[k] ? 1 : -1;
  const u: Vec = k === 0 ? [sign, 0] : [0, sign];
  const pairs = free.filter(([a,b]) => distance(a.at, b.at) + 2 * MARGIN <= length);
  const pair = pairs.find(([a]) => rotate(a.direction, part.angle)[k] !== 0) ?? pairs[0];
  if (!pair) return undefined;
  const [p0, p1] = pair, axis = sub(p1.at, p0.at), span = distance(p0.at, p1.at);

  // Keep the angle if the part already lies along the segment. Else the first port faces the start.
  const along = (angle: Angle): number => dot(rotate(axis, angle), u);
  const angle = along(part.angle) !== 0 ? part.angle : ANGLES.find((a) => along(a) > 0) ?? part.angle;

  // The middle of the two ports, on the grid if the grid point leaves room on both sides.
  const lo = span / 2 + MARGIN, hi = length - span / 2 - MARGIN;
  const t = Math.max(lo, Math.min(hi, (round(hit.point[k]) - s[k]) * sign));
  const mid = add(s, scale(u, t));
  const localMid = scale(add(p0.at, p1.at), 0.5);
  const placed: Part = { ...part, angle, at: sub(mid, rotate(localMid, angle)) };
  const [first, second] = along(angle) > 0 ? [p0, p1] : [p1, p0];

  const base = replacePart(doc, placed);
  const end1: End = { part: part.id, port: first.name }, end2: End = { part: part.id, port: second.name };
  const at1 = partPort(placed, first.name, doc)!.at, at2 = partPort(placed, second.name, doc)!.at;
  const [firstValues, secondValues] = splitValues(line);
  const half1: Line = { ...firstValues, to: end1, bends: bendsOf([...route.slice(0, hit.segment + 1), at1]) };
  const half2: Line = { ...secondValues, id: ids("line"), from: end2, bends: bendsOf([at2, ...route.slice(hit.segment + 1)]) };
  const next = { ...base, lines: doc.lines.flatMap((l) => (l.id === line.id ? [half1, half2] : [l])) };
  const routed = normalise(next);
  // Preserve the user's corners on a hand-routed pipe, including when it doubles back.
  return line.bends.length ? routed : relax(routed, [half1.id, half2.id]);
}

/**
 * Connect a one-port part to a line with a tee. A junction goes on the line.
 * The part turns to face the line and moves so that its port is 40 units from
 * the junction, straight across the line. A straight line joins the two.
 */
export function teePart(
  doc: Document, partId: string, lineId: string, near: Vec, ids: IdSource, round = snapToGrid,
): Document | undefined {
  const part = findPart(doc, partId), line = findLine(doc, lineId);
  if (!part || !line) return undefined;
  const ports = partType(part, doc).ports;
  const port = ports[0];
  if (ports.length !== 1 || !port || !portIsFree(doc, partId, port.name)) return undefined;
  // The route as it is without this part in its way.
  const clear = floatParts(doc, [partId]);
  const route = lineRoute(clear, line);
  const hit = nearestOnRoute(route, near);
  if (!hit) return undefined;
  const s = route[hit.segment]!, e = route[hit.segment + 1]!;
  const k = s[1] === e[1] ? 0 : 1;
  const c = Math.max(Math.min(s[k], e[k]), Math.min(Math.max(s[k], e[k]), round(hit.point[k])));
  const at: Vec = k === 0 ? [c, s[1]] : [s[0], c];

  // The part stays on the side of the line where it is. On the line itself: above, or left.
  const side = part.at[1 - k]! - at[1 - k]! > 0 ? 1 : -1;
  const normal: Vec = k === 0 ? [0, side] : [side, 0];
  const angle = ANGLES.find((a) => same(rotate(port.direction, a), scale(normal, -1)));
  if (angle === undefined) return undefined;

  const split = splitLine(clear, lineId, at, ids);
  if (!split) return undefined;
  const junction = findJunction(split.doc, split.junction);
  if (!junction) return undefined;
  const placed: Part = { ...part, angle, at: sub(add(junction.at, scale(normal, LINK)), rotate(port.at, angle)) };
  const linked = addLine(replacePart(split.doc, placed), ids("line"),
    { part: partId, port: port.name }, { junction: split.junction });
  return linked.ok ? linked.doc : undefined;
}

/**
 * Join a free port to a free port of another part. The first part moves so
 * that the ports are 40 units apart, and a line joins them.
 */
export function dockPorts(
  doc: Document, partId: string, portName: string, targetPartId: string, targetPortName: string, ids: IdSource,
): Document | undefined {
  const part = findPart(doc, partId), target = findPart(doc, targetPartId);
  if (!part || !target || partId === targetPartId) return undefined;
  const port = partPort(part, portName, doc), targetPort = partPort(target, targetPortName, doc);
  if (!port || !targetPort) return undefined;
  if (!portIsFree(doc, partId, portName) || !portIsFree(doc, targetPartId, targetPortName)) return undefined;
  const wanted = add(targetPort.at, scale(targetPort.direction, builtInType(part.type,doc) === "tank" && target.type === "tank" ? GRID : LINK));
  const moved = moveItems(doc, { parts: [partId], junctions: [], lines: [] }, sub(wanted, port.at));
  const linked = addLine(moved, ids("line"),
    { part: targetPartId, port: targetPortName }, { part: partId, port: portName });
  return linked.ok ? linked.doc : undefined;
}

/**
 * Join two lines end to end into one line. The joined line keeps both routes
 * and the ID of `a`. Its fluid is that of `a`, or that of `b` if `a` has none.
 */
function mergeLines(
  doc: Document, a: Line, aWhich: Which, b: Line, bWhich: Which,
): { doc: Document; from: End; join: LineJoin } {
  const ra = lineRoute(doc, a), rb = lineRoute(doc, b);
  const head = aWhich === "to" ? ra : [...ra].reverse();
  const tail = bWhich === "from" ? rb : [...rb].reverse();
  const from = a[other(aWhich)], to = b[other(bWhich)];
  const merged = !sameEnd(from, to);
  const fluid = a.fluid ?? b.fluid;
  const joined: Line = { ...joinValues(a, b), from, to, bends: bendsOf([...head, ...tail]), ...(fluid === undefined ? {} : { fluid }) };
  const next = { ...doc, lines: doc.lines.flatMap((l) => (l.id === a.id ? (merged ? [joined] : []) : l.id === b.id ? [] : [l])) };
  return { doc: relax(next, [a.id]), from, join: { first: a, second: b, result: merged ? joined : null } };
}

/** Join the free end of line `a` to the free end of line `b`. The two lines become one line. */
export function joinLooseEnds(doc: Document, aId: string, aWhich: Which, bId: string, bWhich: Which): EditResult {
  const b = findLine(doc, bId);
  if (!b || aId === bId) return refuse("missing");
  const target = b[bWhich];
  if (!isPointEnd(target) || exitId(target)) return refuse("missing");
  const moved = setEnd(doc, aId, aWhich, { point: target.point });
  if (!moved.ok) return moved;
  const a = findLine(moved.doc, aId), b2 = findLine(moved.doc, bId);
  if (!a || !b2 || !isPointEnd(a[aWhich])) return refuse("missing");
  const from = a[other(aWhich)], to = b2[other(bWhich)];
  if (sameEnd(from, to)) return refuse("same-end");
  if (hasLineBetween(moved.doc, from, to)) return refuse("duplicate");
  const merge = mergeLines(moved.doc, a, aWhich, b2, bWhich);
  return { ok: true, doc: merge.doc, joins: [merge.join] };
}

// --------------------------------------------------------------- deletion

/**
 * After lines are deleted: a junction with two lines merges them into one
 * line, a junction with one line becomes a free end, and a junction with no
 * lines is removed.
 */
export function cleanUpJunctions(doc: Document, ids: Iterable<string>, onJoin?: (join: LineJoin) => void): Document {
  const queue = [...ids];
  let d = doc;
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    const junction = findJunction(d, id);
    if (!junction) continue;
    const end: End = { junction: id };
    const at = linesAt(d, end);
    if (at.length > 2) continue;
    const junctions = d.junctions.filter((j) => j.id !== id);
    const a = at[0], b = at[1];
    if (!a) {
      d = { ...d, junctions };
    } else if (!b) {
      const which: Which = sameEnd(a.from, end) ? "from" : "to";
      d = { ...replaceLine(d, withEnd(a, which, { point: junction.at })), junctions };
    } else {
      const merge = mergeLines(d, a, sameEnd(a.to, end) ? "to" : "from", b, sameEnd(b.from, end) ? "from" : "to");
      d = { ...merge.doc, junctions };
      onJoin?.(merge.join);
      // The two lines made a loop on one junction, and the loop is gone. Check that junction too.
      if (!merge.join.result && isJunctionEnd(merge.from)) queue.push(merge.from.junction);
    }
  }
  return d;
}

/** Heal the run across a removed part. Both halves of a split pipe carry the same fluid assignment. */
function healThroughPart(doc: Document, part: Part, lines: Set<string>, removed: readonly string[], joined: (j: LineJoin)=>void,
  report?: (message:string) => void) {
  for (const [p,q] of throughPairs(partType(part, doc),partPorts(part,doc))) {
    const left = {part:part.id,port:p.name}, right = {part:part.id,port:q.name};
    const atLeft = linesAt(doc,left), atRight = linesAt(doc,right);
    if (atLeft.length !== 1 || atRight.length !== 1) continue;
    // Keep the ID and values of the first pipe in drawing order, just as for a junction.
    const [a,b] = doc.lines.filter(l => l === atLeft[0] || l === atRight[0]);
    if (!a || !b || lines.has(a.id) || lines.has(b.id)) continue;
    if (builtInType(part.type,doc) === "reducer" && a.size?.length && b.size?.length) {
      const sizes = new Set(a.size.map(entry => entry.value)), otherSizes = new Set(b.size.map(entry => entry.value));
      if (sizes.size !== otherSizes.size || [...sizes].some(size => !otherSizes.has(size))) {
        report?.(`Left ${a.id} and ${b.id} loose because the pipes have different sizes.`);
        continue;
      }
    }
    if (a.fluid !== b.fluid) continue;
    const which = (l: Line): Which => sameEnd(l.to,left) || sameEnd(l.to,right) ? "to" : "from";
    const aw = which(a), bw = which(b), from = a[other(aw)], to = b[other(bw)];
    if (sameEnd(from,to) || hasLineBetween(doc,from,to)) continue;
    const merge = mergeLines(doc,a,aw,b,bw);
    // Two separate automatic pipes can leave opposite ports and both return to the same side.
    // In that case heal only if the pipe between the far ends actually runs through this pair.
    const axis = p.direction[0] ? 0 : 1, middle = (p.at[axis]+q.at[axis])/2;
    const start = endPosition(doc,from), finish = endPosition(doc,to);
    if (!a.bends.length && !b.bends.length && start && finish && (start[axis]-middle)*(finish[axis]-middle) > 0) {
      const automatic = {...merge.join.result!,bends:[]};
      const clear = floatParts(replaceLine(merge.doc,automatic),removed);
      const route = lineRoute(clear,automatic);
      if (!route.slice(1).some((end,i) => {
        const segment = rectOf([route[i]!,end]);
        return inRect(p.at,segment) && inRect(q.at,segment);
      })) continue;
    }
    doc = floatParts(merge.doc,removed);
    joined(merge.join);
  }
  return doc;
}

/** Heal through runs, leave other connections loose, and clean up junctions that lost lines. */
export function deleteItems(doc: Document, sel: Selection, onJoin?: (join: LineJoin) => void, report?: (message:string) => void): Document {
  const parts = new Set(sel.parts), junctions = new Set(sel.junctions), lines = new Set(sel.lines);
  const touched = new Set<string>(), healed: string[] = [];
  for (const part of doc.parts) if (parts.has(part.id)) {
    doc = healThroughPart(doc,part,lines,sel.parts,join => { healed.push(join.first.id); onJoin?.(join); },report);
  }
  for (const line of doc.lines) {
    if (!lines.has(line.id)) continue;
    for (const end of [line.from, line.to]) {
      if (isJunctionEnd(end) && !junctions.has(end.junction)) touched.add(end.junction);
    }
  }
  const loosen = (end: End): End => {
    const gone = isPortEnd(end) ? parts.has(end.part) : isJunctionEnd(end) ? junctions.has(end.junction) : false;
    const at = gone ? endPosition(doc, end) : undefined;
    return at ? { point: at } : end;
  };
  const loosened: string[] = [];
  const next: Document = {
    ...doc,
    ...(sel.notes?.length && {notes:doc.notes?.filter(n => !sel.notes!.includes(n.id)) ?? []}),
    parts: doc.parts.filter((p) => !parts.has(p.id)),
    junctions: doc.junctions.filter((j) => !junctions.has(j.id)),
    lines: doc.lines.filter((l) => !lines.has(l.id)).map((line) => {
      const from = loosen(line.from), to = loosen(line.to);
      if (from === line.from && to === line.to) return line;
      // The line keeps the route that it had.
      loosened.push(line.id);
      return { ...line, from, to, bends: bendsOf(lineRoute(doc, line)) };
    }),
  };
  const result = cleanUpJunctions(relax(next, [...loosened, ...healed]), touched, onJoin);
  return sectionSource(doc) ? result : cleanSections(result,doc);
}
