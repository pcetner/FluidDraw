// Places that look connected and are not. A port or a loose end that lies
// exactly on a line or on a port that it has no connection to reads as a
// joint on the page. The page marks these places.

import { sectionSource } from "./section";
import type { Document, Line, Vec } from "./model";
import { builtInType } from "./model";
import { hasLineBetween, looseEnds, sameEnd } from "./connect";
import { partPorts } from "./geometry";
import { lineRoute } from "./route";

export interface FalseConnection {
  /** Where the port or loose end is. */
  readonly at: Vec;
  /** The line that it lies on, if it lies on a line. */
  readonly line?: string;
}

interface Span { readonly lo: number; readonly hi: number; readonly line: Line; readonly order: number }

const cache = new WeakMap<Document, FalseConnection[]>();

/** Mark a false connection only when it is also visible in the folded geometry. */
export function visibleFalseConnections(doc: Document): FalseConnection[] {
  const marks = falseConnections(doc), source = sectionSource(doc);
  if (!source || !marks.length) return marks;
  const actual = falseConnections(source);
  return marks.filter(mark => actual.some(a => a.line === mark.line && a.at[0] === mark.at[0] && a.at[1] === mark.at[1]));
}

/** Every port and loose end that lies on a line or port without a connection to it. */
export function falseConnections(doc: Document): FalseConnection[] {
  const known = cache.get(doc);
  if (known) return known;
  const found: FalseConnection[] = [];

  // The segments of all lines, by the coordinate that they lie on.
  const rows = new Map<number, Span[]>(), columns = new Map<number, Span[]>();
  doc.lines.forEach((line, order) => {
    const route = lineRoute(doc, line);
    for (let i = 0; i + 1 < route.length; i++) {
      const p = route[i]!, q = route[i + 1]!;
      const horizontal = p[1] === q[1];
      if (!horizontal && p[0] !== q[0]) continue;
      const k = horizontal ? 0 : 1;
      const map = horizontal ? rows : columns, c = horizontal ? p[1] : p[0];
      let list = map.get(c);
      if (!list) { list = []; map.set(c, list); }
      list.push({ lo: Math.min(p[k], q[k]), hi: Math.max(p[k], q[k]), line, order });
    }
  });
  /** The first line that has this point on its route and that `skip` does not exclude. */
  const lineAt = (at: Vec, skip: (line: Line) => boolean): Line | undefined => {
    let best: Span | undefined;
    for (const s of rows.get(at[1]) ?? []) if (s.lo <= at[0] && s.hi >= at[0] && !skip(s.line) && (!best || s.order < best.order)) best = s;
    for (const s of columns.get(at[0]) ?? []) if (s.lo <= at[1] && s.hi >= at[1] && !skip(s.line) && (!best || s.order < best.order)) best = s;
    return best?.line;
  };

  const ports = doc.parts.flatMap((part) => partPorts(part, doc).map((port) => ({ end: { part: part.id, port: port.name }, at: port.at, tank: builtInType(part.type,doc) === "tank", direction: port.direction })));
  const portsAt = new Map<string, typeof ports>();
  for (const port of ports) {
    const key = `${port.at[0]},${port.at[1]}`;
    const list = portsAt.get(key);
    if (list) list.push(port); else portsAt.set(key, [port]);
  }
  // Ports: on a line that does not end at the port, or on a port with no line between the two.
  for (const port of ports) {
    const twins = portsAt.get(`${port.at[0]},${port.at[1]}`) ?? [];
    // Top and bottom ports on the common wall of stacked tanks can occupy one grid point.
    const seams = twins.filter(other => port.tank && other.tank && port.end.part !== other.end.part
      && port.direction[0] === 0 && port.direction[1] === -other.direction[1]);
    const attached = [port,...seams].map(p => p.end);
    const line = lineAt(port.at, l => attached.some(end => sameEnd(l.from,end) || sameEnd(l.to,end)));
    if (line) { found.push({ at: port.at, line: line.id }); continue; }
    if (twins.some(other => other !== port && !seams.includes(other) && !hasLineBetween(doc,port.end,other.end))) found.push({at:port.at});
  }
  // Loose ends: on another line, or on a port.
  for (const end of looseEnds(doc)) {
    const line = lineAt(end.at, (l) => l.id === end.line);
    if (line) found.push({ at: end.at, line: line.id });
    else if (portsAt.has(`${end.at[0]},${end.at[1]}`)) found.push({ at: end.at });
  }
  cache.set(doc, found);
  return found;
}
