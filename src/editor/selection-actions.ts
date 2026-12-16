// What the properties panel shows for the selection, and the commands that
// act on it. Nothing here knows the markup of the page, so the panel can
// change its look and tests can run every command.

import { selectedSection } from "./section-actions";
import { focusSource } from "../core/section-focus";
import type { Section } from "../core/model";
import { configurePart, connectorPartners, nameSides } from "../core/part-settings";
import type { LabelSide } from "../core/model";
import type { DrawingNote } from "../core/model";
import { noteNames } from "../core/notes";
import type { Document, End, Line, Part, PartTypeId, Vec } from "../core/model";
import { isUse, parentPorts } from "../core/child";
import { childLink, findJunction, findLine, findPart, isJunctionEnd, isPortEnd } from "../core/model";
import { linesAt, portIsFree } from "../core/connect";
import { idSource, resetRoute } from "../core/edit";
import { mergeBeside } from "../core/merge-pipes";
import { distance, partBounds } from "../core/geometry";
import type { Fluid, Names } from "../core/names";
import { findFluid, partFluid, partLabel } from "../core/names";
import { partType } from "../core/parts";
import { lineRoute } from "../core/route";
import type { App } from "./app";
import { MERGED } from "./drag-lines";
import { newPart } from "./drag-parts";
import type { FluidChoice, NameInfo } from "./name-actions";
import { fluidChoices, lineTitle, nameInfo } from "./name-actions";
import type { Card, StateRow } from "./state-actions";
import { card, positionsInStates } from "./state-actions";

// ---------------------------------------------------------- name position

export type NameSide = LabelSide | "automatic";

/** The choices for the side of the name. No choice is current if the parts differ. */
export function nameChoices(app: App): {readonly id: NameSide; readonly label: string; readonly current: boolean; readonly help: string}[] {
  const parts = namedParts(app);
  if (!parts.length) return [];
  return (["automatic",...nameSides] as const).map(id => ({
    id, label: id === "automatic" ? "Auto" : id[0]!.toUpperCase() + id.slice(1),
    current: parts.every(p => (p.namePosition ?? "automatic") === id),
    help: id === "automatic" ? "FluidDraw finds a clear side for the name" : id === "left" || id === "right"
      ? `Put the name on the ${id} side of the part` : `Put the name ${id} the part`,
  }));
}
const namedParts = (app: App): Part[] => app.doc.parts.filter(p => app.selection.has(p.id) && !isUse(p));

export function setNameSide(app: App, side: NameSide): void {
  const doc = namedParts(app).filter(p => (p.namePosition ?? "automatic") !== side)
    .reduce((next, part) => configurePart(next, part, {namePosition:side}).doc, app.doc);
  if (doc !== app.doc) app.commit(doc);
}

// ------------------------------------------------------------ connections

/** A part at the other end of the lines from one port. */
export interface Link {
  readonly part: Part;
  /** The name of the part: "WBV-002". */
  readonly label: string;
  /** The name of its type: "Ball valve". */
  readonly type: string;
  /** The fluid of the part, if its lines have one. */
  readonly fluid: Fluid | null;
  /** The port of the selected part that the lines start from. */
  readonly port: string;
}

/**
 * The parts that lines join to a part, through junctions too. Each part is in
 * the list one time, at the first port that reaches it. A loose end is no part.
 */
export function connectedParts(doc: Document, names: Names, partId: string): Link[] {
  const part = findPart(doc, partId);
  if (!part) return [];
  const links: Link[] = [];
  const found = new Set<string>([partId]);
  for (const port of partType(part, doc).ports) {
    const seenLines = new Set<string>(), seenJunctions = new Set<string>();
    const queue: End[] = [{ part: partId, port: port.name }];
    while (queue.length > 0) {
      const at = queue.shift()!;
      for (const line of linesAt(doc, at)) {
        if (seenLines.has(line.id)) continue;
        seenLines.add(line.id);
        for (const end of [line.from, line.to]) {
          if (isPortEnd(end)) {
            const other = findPart(doc, end.part);
            if (other && !found.has(other.id)) {
              found.add(other.id);
              links.push({
                part: other, label: partLabel(doc, names, other), type: partType(other.type, doc).name,
                fluid: findFluid(names.fluids, line.fluid ?? partFluid(doc, other)) ?? null, port: port.displayName ?? port.name,
              });
            }
          } else if (isJunctionEnd(end) && !seenJunctions.has(end.junction)) {
            seenJunctions.add(end.junction);
            queue.push(end);
          }
        }
      }
    }
  }
  return links;
}

/** "2 of 2 ports connected" */
function portsText(doc: Document, part: Part): string {
  const ports = partType(part, doc).ports;
  const used = ports.filter((port) => !portIsFree(doc, part.id, port.name)).length;
  if (ports.length === 1) return used === 1 || connectorPartners(doc,part).length ? "Its port is connected" : "Its port is not connected";
  return `${used} of ${ports.length} ports connected`;
}

// ------------------------------------------------------------------ lines

/** One end of a line, as the panel shows it. */
export interface EndInfo {
  readonly which: "from" | "to";
  /** The name of a part such as "WPU-001", "Junction" or "Loose end". */
  readonly text: string;
  /** More about the end: the name of the port, or the number of lines at the junction. */
  readonly detail: string;
  /** The part at this end, which a click selects. Null for a junction and for a loose end. */
  readonly part: string | null;
  /** True for an end that is connected to nothing. */
  readonly loose: boolean;
}

function endInfo(doc: Document, names: Names, which: "from" | "to", end: End): EndInfo {
  if (isPortEnd(end)) {
    const part = findPart(doc, end.part);
    const port=part && (isUse(part) ? parentPorts(part[childLink].copy.doc).find(p=>p.id===end.port)?.name
      : partType(part,doc).ports.find(p=>p.name===end.port)?.displayName);
    return { which, text: part ? partLabel(doc, names, part) : "A part that is gone", detail: `Port ${port ?? end.port}`, part: part?.id ?? null, loose: false };
  }
  if (isJunctionEnd(end)) {
    const count = linesAt(doc, end).length;
    return { which, text: "Junction", detail: count === 1 ? "1 line ends here" : `${count} lines meet`, part: null, loose: false };
  }
  if (end.parentPort) return {which,text:end.parentPort.name,detail:"Connection to the parent",part:null,loose:false};
  if (end.use) return {which,text:end.use === "supply" ? "Supply" : "Drain",detail:"Pipe end",part:null,loose:false};
  return { which, text: "Loose end", detail: "Not connected", part: null, loose: true };
}

export const lineEnds = (doc: Document, names: Names, line: Line): EndInfo[] =>
  [endInfo(doc, names, "from", line.from), endInfo(doc, names, "to", line.to)];

/** The drawing after one of these pipes merges with a pipe close beside it. Undefined if none can. */
export function mergePlan(app: App, ids: readonly string[]) {
  for (const id of ids) {
    const plan = mergeBeside(app.canvasDoc, id, () => idSource(app.ids.last()));
    if (plan) return plan;
  }
  return undefined;
}

/** Merge a pipe with the pipe that runs beside it, as one undo step. */
export function mergePipes(app: App, ids: readonly string[]): void {
  const plan = mergePlan(app, ids);
  if (!plan) return;
  app.ids = plan.ids;
  app.commit(plan.doc, undefined, plan.joins, [MERGED]);
}

/** Give lines the automatic route, as one undo step. Returns the number of lines that changed. */
export function autoRoute(app: App, ids: readonly string[]): number {
  let doc = app.canvasDoc, count = 0;
  for (const id of ids) {
    const line = findLine(doc, id);
    if (!line || line.bends.length === 0) continue;
    doc = resetRoute(doc, id);
    count++;
  }
  if (count > 0) app.commit(doc);
  return count;
}

/** True if a line of the list has a route that the user made. */
export function hasOwnRoute(doc: Document, ids: readonly string[]): boolean {
  return ids.some((id) => (findLine(doc, id)?.bends.length ?? 0) > 0);
}

// ------------------------------------------------------------- the panel

export interface PartPanel {
  readonly kind: "part";
  readonly part: Part;
  /** The name of the part: "WBV-002". */
  readonly title: string;
  /** The name of its type: "Ball valve". */
  readonly sub: string;
  /** The name, and whether the user typed it. */
  readonly name: NameInfo;
  /** "2 of 2 ports connected" */
  readonly ports: string;
  /** The position in the state on the screen, and the normal position. Null for a part with no positions. */
  readonly card: Card | null;
  /** The position in every other state. */
  readonly others: readonly StateRow[];
  readonly links: readonly Link[];
}

export interface LinePanel {
  readonly kind: "line";
  readonly line: Line;
  /** "Water line", or "Line" for a line with no fluid. */
  readonly title: string;
  /** "WPU-001 to WBV-002" */
  readonly sub: string;
  /** The fluids that the line can have. */
  readonly fluids: readonly FluidChoice[];
  readonly ends: readonly EndInfo[];
  /** True if the line has the automatic route. */
  readonly automatic: boolean;
}

export interface JunctionPanel {
  readonly kind: "junction";
  readonly id: string;
  readonly title: string;
  readonly sub: string;
}

export interface SeveralPanel {
  readonly kind: "several";
  /** "3 selected" */
  readonly title: string;
  /** "2 parts, 1 line" */
  readonly sub: string;
  /** The position that the selected parts share: they all have one type. Null if they do not. */
  readonly card: Card | null;
  /** True if the selection has a part, which can turn. */
  readonly turn: boolean;
  /** True if a selected line has a route that the user made. */
  readonly ownRoute: boolean;
}

export type Panel = {kind:"section"; section:Section; title:string; sub:string} | {kind:"note"; note:DrawingNote; title:string; sub:string} | PartPanel | LinePanel | JunctionPanel | SeveralPanel;

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the properties panel shows, or null if nothing is selected. */
export function panel(app: App): Panel | null {
  const doc = app.doc, selected = app.selected();
  const section = selectedSection(app);
  if (section) return {kind:"section",section,title:section.name,sub:(section.collapsed ? "Collapsed" : "Open")+" sub-schematic, "+count(section.members.length,"part")};
  const groupsSelected = doc.sections?.filter(s => app.selection.has(s.id)).length ?? 0;
  const total = groupsSelected + (selected.notes?.length ?? 0) + selected.parts.length + selected.junctions.length + selected.lines.length;
  if (total === 0) return null;
  if (total === 1 && selected.notes?.length) {
    const note = app.canvasDoc.notes!.find(n => n.id === selected.notes![0])!;
    return {kind:"note", note, title:noteNames[note.kind], sub:"Drawing note"};
  }
  if (total === 1 && selected.parts.length === 1) {
    const part = findPart(doc, selected.parts[0]!)!;
    const name = nameInfo(app, part);
    return {
      kind: "part", part, title: name.name, sub: partType(part, doc).name, name, ports: portsText(doc, part), card: card(app),
      others: positionsInStates(app, part).filter((row) => !row.shown), links: connectedParts(doc, app.names, part.id),
    };
  }
  if (total === 1 && selected.lines.length === 1) {
    const line = findLine(doc, selected.lines[0]!)!;
    const exit = focusSource(app.canvasDoc)?.exits.get(line.id);
    const ends = lineEnds(doc, app.names, line).map(end => exit && end.which !== exit.which
      ? {...end, text:exit.name, detail:"Outside this sub-schematic", part:null, loose:false} : end);
    const name = (end: EndInfo): string => (end.part ? end.text : end.text.toLowerCase());
    return {
      kind: "line", line, title: lineTitle(app, line), sub: `${ends[0]!.text} to ${name(ends[1]!)}`,
      fluids: fluidChoices(app, line), ends, automatic: !findLine(app.canvasDoc,line.id)?.bends.length,
    };
  }
  if (total === 1) {
    const id = selected.junctions[0]!;
    const lines = linesAt(doc, { junction: id }).length;
    return { kind: "junction", id, title: "Junction", sub: `${count(lines, "line")} ${lines === 1 ? "ends" : "meet"} here` };
  }
  const groups = [
    groupsSelected ? count(groupsSelected,"section") : "",
    selected.notes?.length ? count(selected.notes.length,"note") : "",
    selected.parts.length > 0 ? count(selected.parts.length, "part") : "",
    selected.lines.length > 0 ? count(selected.lines.length, "line") : "",
    selected.junctions.length > 0 ? count(selected.junctions.length, "junction") : "",
  ].filter(Boolean);
  return {
    kind: "several", title: `${total} selected`, sub: groups.join(", "), card: card(app),
    turn: selected.parts.length > 0, ownRoute: hasOwnRoute(app.canvasDoc, selected.lines),
  };
}

// ---------------------------------------------------------------- places

/** The middle of an item on the page: a part or a junction, or the longest segment of a line. */
export function middleOf(doc: Document, id: string): Vec | null {
  const part = findPart(doc, id);
  const note = doc.notes?.find(n => n.id === id);
  if (note) return [note.at[0]+note.width/2,note.at[1]+note.height/2];
  if (part) { const b = partBounds(part, doc); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; }
  const junction = findJunction(doc, id);
  if (junction) return junction.at;
  const line = findLine(doc, id);
  if (!line) return null;
  const route = lineRoute(doc, line);
  let best: Vec | null = null, length = -1;
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i]!, b = route[i + 1]!;
    if (distance(a, b) > length) { length = distance(a, b); best = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
  }
  return best;
}

/**
 * Put a new part on the page at a point, as one undo step, and select it. It
 * snaps and connects as a part that is dropped there: on a line, it goes into the line.
 */
export function addPartAt(app: App, type: PartTypeId, at: Vec): string {
  app.cancelPending();
  const fresh = newPart(app, type);
  app.commitDrop(fresh.plan(at, false).commit(), [fresh.id], [fresh.id]);
  return fresh.id;
}
