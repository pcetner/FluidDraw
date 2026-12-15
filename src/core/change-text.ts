import { tankLooks } from "./tank-looks";
import { controls, fieldLabel, isField, partOptions } from "./part-types/fields";
import { readCapacity } from "./units";
import { isUse } from "./child";
import { diff } from "./diff";
import type { Difference } from "./diff";
import type { Schematic } from "./file";
import { differenceLines, fileFields } from "./file";
import { linesAt } from "./connect";
import { normalise } from "./edit";
import { add, same, sameRoute, sub, throughPairs } from "./geometry";
import { equalData } from "./json";
import type { End, Line } from "./model";
import { findJunction, findLine, findPart, isPortEnd } from "./model";
import { lineName, partLabel, partNames } from "./names";
import { allTypes, findPosition, partType, styles } from "./parts";
import { flowEntry, flowRateOf, levelEntry, levelOf, positionOf } from "./states";
import { levelText } from "./levels";

export interface ChangeRow {
  difference: Difference;
  /** Other differences covered by the same sentence. */
  related?: Difference[];
  text: string;
  /** The item to select on the drawing, if this change has one. */
  item?: string;
}

const fieldLists = {section:"Section", note:"Note", part:"Part", line:"Line", junction:"Junction", state:"State", fluid:"Fluid", drawing:"Drawing"} as const;
const words = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").toLowerCase();
function value(v: unknown): string {
  if (v === undefined) return "unspecified";
  if (Array.isArray(v)) return v.map(value).join(", ");
  if (v && typeof v === "object") {
    if ("value" in v && "marks" in v && Array.isArray(v.marks))
      return String(v.value) + (v.marks.length ? " (" + v.marks.join(", ") + ")" : "");
    return Object.entries(v).map(([k, data]) => words(k) + " " + value(data)).join(", ");
  }
  return String(v);
}

function endLabel(file: Schematic, end: End, detail = false): string {
  if (isPortEnd(end)) return partLabel(file.doc, file, findPart(file.doc, end.part)!) + (detail ? " port " + end.port : "");
  const junction = "junction" in end;
  const label = junction ? "a junction" : end.use ? "a "+end.use : "a loose end";
  return detail ? label + " at (" + value(junction ? findJunction(file.doc,end.junction)!.at : end.point) + ")" : label;
}

function lineSubject(file: Schematic, id: string, ends = false, detail = false): string {
  const line = findLine(file.doc, id)!;
  const name = lineName(file.fluids, line);
  const subject = "the " + (name === "Line" ? "line" : name);
  return ends || name === "Line" ? `${subject} from ${endLabel(file,line.from,detail)} to ${endLabel(file,line.to,detail)}` : subject;
}

function positionName(file: Schematic, partId: string, position: unknown): string {
  const part = findPart(file.doc, partId);
  return part && typeof position === "string" ? findPosition(part.type, position, file.doc)?.name ?? "unspecified" : "unspecified";
}

function neighbors(file: Schematic, id: string): string {
  const names = partNames(file.doc, file), adjacent = new Set<string>();
  for (const {from, to} of file.doc.lines) {
    if (!isPortEnd(from) || !isPortEnd(to)) continue;
    if (from.part === id) adjacent.add(names.get(to.part)!);
    if (to.part === id) adjacent.add(names.get(from.part)!);
  }
  return adjacent.size === 2 ? " between " + [...adjacent].join(" and ") : "";
}

function symbolName(file: Schematic, id: string): string {
  const symbol = file.doc.library?.symbols.find(s => s.type + "/" + s.style === id);
  if (!symbol) return "the symbol";
  const style = styles.find(s => s.id === symbol.style)?.name ?? symbol.style;
  return `the ${partType(symbol.type, file.doc).name.toLowerCase()} symbol in the ${style} style`;
}

function describe(d: Difference, before: Schematic, after: Schematic, joined?: Line[], qualified?: string): ChangeRow {
  const file = d.kind === "removed" ? before : after;
  const part = d.entity === "part" ? findPart(file.doc, d.id) : undefined;
  const item = ["part", "junction", "line","note"].includes(d.entity) ? d.id : undefined;
  const typeName = part && partType(part, file.doc).name.toLowerCase();
  const subject = qualified ?? (part ? "the " + typeName + (typeName === d.name.toLowerCase() ? "" : " " + d.name)
    : d.entity === "line" ? lineSubject(file, d.id)
    : d.entity === "note" ? (d.name.startsWith("ellipse") ? "an " : "a ") + d.name
    : d.entity === "junction" ? "a junction"
    : d.entity === "symbol" ? symbolName(file, d.id)
    : d.entity === "drawing" ? "the drawing"
    : (d.entity === "type" ? "the part type" : "the " + (d.entity === "section" ? "sub-schematic" : d.entity)) + " " + d.name);
  const row = (text: string): ChangeRow => ({difference: d, item, text});
  if (d.entity === "section") {
    if (d.field === "collapsed") return row((d.after ? "Collapsed " : "Opened ") + subject + ".");
    if (d.field === "members") return row("Changed the member parts of " + subject + ".");
    if (d.field === "extraMembers") return row("Changed which notes and pipes belong to " + subject + ".");
    if (d.field === "box") return row("Changed the size or position of " + subject + ".");
    if (d.field === "bends") return row("Rerouted the boundary pipes of " + subject + ".");
    if (d.field === "portNames") return row("Changed the port names of " + subject + ".");
  }
  if (part && isUse(part)) {
    if (!d.field) return row((d.kind==="added" ? "Added " : "Removed ")+d.name+".");
    if (d.field==="revision") return row("Changed "+d.name+" from revision "+d.before+" to revision "+d.after+".");
    if (d.field==="states") return row("Changed the selected child states of "+d.name+".");
    if (d.field==="display") return row("Changed "+d.name+" to "+String(d.after).replace("-"," ")+".");
    if (d.field==="child content") return row("Replaced the stored revision of "+d.name+".");
  }
  if (!d.field) {
    const verb = d.kind === "added" ? "Added" : "Removed";
    if (joined) {
      const ends = joined.map(line => [endLabel(before, line.from), endLabel(before, line.to)]);
      if (ends.length === 1) return row(`Removed ${subject} between ${ends[0]!.join(" and ")}, and joined the pipe.`);
      return row(`Removed ${subject} and joined the pipes ${ends.map(pair => "from " + pair.join(" to ")).join(" and ")}.`);
    }
    return row(verb + " " + subject + (part ? neighbors(file, d.id) : "") + ".");
  }
  const field = d.field;
  if (d.entity === "line" && (field === "from.use" || field === "to.use")) {
    const end = `the ${field==="from.use" ? "start" : "end"} of ${subject}`;
    if (!d.after) return row(`Removed the ${d.before} mark from ${end}.`);
    if (!d.before) return row(`Marked ${end} as a ${d.after}.`);
    return row(`Changed ${end} from ${d.before} to ${d.after}.`);
  }
  if (part && field.startsWith("tank.") && !Object.hasOwn(part,field) && !Object.hasOwn(findPart(before.doc,d.id) ?? {},field)) {
    const key = field.slice(5);
    if (key === "capacity") {
      const capacity = (v: unknown) => {
        if (typeof v !== "string") return "no value";
        const {value,unit} = readCapacity(v);
        return value.replace(/^\d+(?=\.|$)/,s => s.replace(/\B(?=(\d{3})+(?!\d))/g,","))+" "+unit;
      };
      return row(`Changed the capacity of ${d.name} from ${capacity(d.before)} to ${capacity(d.after)}.`);
    }
    if (key === "useLook") return row(`Changed ${d.name} to use ${d.after ? "its own tank look" : "the library tank symbol"}.`);
    if (key === "doubleWall") return row(`${d.after ? "Added a second wall to" : "Removed the second wall from"} ${d.name}.`);
    if (key === "showCapacity") return row(`${d.after ? "Showed" : "Hid"} the capacity of ${d.name} on the drawing.`);
    if (key === "shape") {
      const look = (v: unknown) => tankLooks[v as keyof typeof tankLooks].toLowerCase();
      return row(`Changed the shape of ${d.name} from ${look(d.before)} to ${look(d.after)}.`);
    }
    return row(`Changed the ${key} of ${d.name} from ${value(d.before)} to ${value(d.after)}.`);
  }
  if (d.entity === "note" && field === "textPosition")
    return row(`Moved the text in ${subject} from ${words(String(d.before ?? "top-left"))} to ${words(String(d.after ?? "top-left"))}.`);
  if (d.entity === "note" && field === "noOutline")
    return row(d.after ? `Removed the outline from ${subject}.` : `Restored the outline of ${subject}.`);
  if (d.entity === "state" && field.startsWith("flow rate of ")) {
    const id = field.slice("flow rate of ".length), subject = `the flow rate of pipe ${id} in ${d.name}`;
    const old = flowRateOf(before.states,d.id,id), next = flowRateOf(after.states,d.id,id);
    let text: string;
    if (d.after === undefined && d.id !== after.states[0]!.id && flowEntry(before.states.find(s => s.id === d.id)?.flows,id))
      text = `Set pipe ${id} in ${d.name} to follow the flow rate in ${after.states[0]!.name}.`;
    else if (next === undefined) text = `Cleared ${subject}.`;
    else if (!old || old === next) text = `Set ${subject} to ${next}.`;
    else text = `Changed ${subject} from ${old} to ${next}.`;
    return {difference:d,item:id,text};
  }
  if (d.entity === "state" && field.startsWith("level of ")) {
    const id = field.slice("level of ".length), name = partNames(after.doc,after).get(id) ?? id;
    const subject = `the level of ${name} in ${d.name}`;
    const old = levelOf(before.states,d.id,id), next = levelOf(after.states,d.id,id);
    let text: string;
    if (d.after === undefined && d.id !== after.states[0]!.id && levelEntry(before.states.find(s => s.id === d.id)?.levels,id) !== undefined)
      text = `Set ${name} in ${d.name} to follow the level in ${after.states[0]!.name}.`;
    else if (next === undefined) text = `Cleared ${subject}.`;
    else if (old === undefined || equalData(old,next)) text = `Set ${subject} to ${levelText(next)}.`;
    else text = `Changed ${subject} from ${levelText(old)} to ${levelText(next)}.`;
    return {difference:d,item:id,text};
  }
  if (d.entity === "state" && field.startsWith("position of ")) {
    const id = field.slice("position of ".length);
    const name = partLabel(after.doc, after, findPart(after.doc, id)!);
    const verb = d.after === undefined ? `Set ${name} in ${d.name} to follow the default position.`
      : `Changed the position of ${name} in ${d.name} from ${positionName(before, id, d.before)} to ${positionName(after, id, d.after)}.`;
    return {difference: d, item: id, text: verb};
  }
  if (field === "order" && d.kind === "moved") return row(`Moved ${subject} from position ${d.before} to ${d.after} in the list.`);
  // Extension fields can contain references to any file record.
  const fields = d.entity === "type" ? ["name","group","letters","ports","paths","positions","bounds","shapes","basedOn","endsPath"]
    : d.entity === "symbol" ? ["shapes"] : fileFields[fieldLists[d.entity]];
  if (!fields.includes(field)) return row(`Changed additional settings of ${subject}.`);
  if (part && field === "name" && d.before === undefined) return row(`Kept ${d.name} as the fixed name of the part.`);
  if (part && field === "name" && d.after === undefined) return row(`Set ${d.name} to use its suggested name.`);
  if (field === "name" && d.before !== undefined && d.after !== undefined) return row(`Renamed ${d.before} to ${d.after}.`);
  if (field === "at") return row(`Moved ${d.name === "Junction" ? subject : d.name} from (${value(d.before)}) to (${value(d.after)}).`);
  if (field === "angle") return row(`Turned ${d.name} from ${d.before} to ${d.after} degrees.`);
  if (d.entity === "line" && routeField(field)) return row(`Rerouted ${subject}.`);
  if (d.entity === "type" && field === "basedOn") {
    const base = (f: Schematic, id: unknown) => allTypes(f.doc).find(t => t.type === id)?.name ?? "unspecified";
    return row(`Changed the base type of ${subject} from ${base(before, d.before)} to ${base(after, d.after)}.`);
  }
  if (d.entity === "symbol" || d.entity === "type") return row(`Changed the ${words(field)} of ${subject}.`);
  if (field === "library") return row("Changed the drawing library settings.");
  if (field === "children") return row("Changed the child schematics.");
  const display = (v: unknown, f: Schematic) => field === "fluid" ? f.fluids.find(fluid => fluid.id === v)?.name ?? "unspecified"
    : field === "namePosition" ? String(v ?? "automatic")
    : field === "normal" ? positionName(f, d.id, v)
    : field === "style" ? styles.find(s => s.id === v)?.name ?? "unspecified"
    : field === "type" && typeof v === "string" ? partType(v, f.doc).name : value(v);
  const label = field === "normal" && part ? partOptions(part.type,file.doc).includes("normal") ? controls.normal.toLowerCase() : "normal position"
    : isField(field) ? fieldLabel(field,!!part).toLowerCase() : words(field);
  return row(`Changed the ${label} of ${part ? d.name : subject} from ${display(d.before, before)} to ${display(d.after, after)}.`);
}

const routeField = (field?: string) => field === "from" || field === "to" || field === "bends";

/** Qualify the lines in the visible list. Multiple edits to one line use the same name. */
function qualifyLines(rows: ChangeRow[], before: Schematic, after: Schematic): void {
  const lines = new Map<string, {file: Schematic; subject: string}>();
  for (const {difference:d} of rows) {
    if (d.entity !== "line" || lines.has(d.id)) continue;
    const file = d.kind === "removed" ? before : after;
    lines.set(d.id, {file, subject:lineSubject(file, d.id)});
  }
  // Use the part names first. Add port names or coordinates if the ends still match.
  for (const detail of [false, true]) {
    const used = new Set<string>(), repeated = new Set<string>();
    for (const {subject} of lines.values()) {
      if (used.has(subject)) repeated.add(subject);
      used.add(subject);
    }
    if (!repeated.size && !detail) return;
    if (!repeated.size) break;
    for (const [id, line] of lines) if (repeated.has(line.subject)) {
      line.subject = lineSubject(line.file, id, true, detail);
    }
  }
  for (const row of rows) {
    const d = row.difference, line = lines.get(d.id);
    if (d.entity === "line" && line) row.text = describe(d, before, after, undefined, line.subject).text;
  }
}

function recordLocation(file: Schematic, d: Difference): string {
  if (d.entity === "drawing") return "drawing settings";
  const records = {section:file.doc.sections ?? [],note:file.doc.notes ?? [], part:file.doc.parts, junction:file.doc.junctions, line:file.doc.lines, state:file.states,
    fluid:file.fluids, type:file.doc.library?.types ?? []};
  const index = d.entity === "symbol"
    ? file.doc.library!.symbols.findIndex(s => s.type + "/" + s.style === d.id)
    : records[d.entity].findIndex(r => r.id === d.id);
  return `${d.entity === "type" ? "part type" : d.entity} ${index + 1} in the file`;
}

/** Match both outer ends, so an unrelated reconnection still gets its own sentence. */
function joinedPipes(before: Schematic, after: Schematic, changes: readonly Difference[]) {
  const joined = new Map<string, Line[]>(), lineOwners = new Map<string, string>();
  for (const d of changes) {
    if (d.entity !== "part" || d.kind !== "removed") continue;
    const part = findPart(before.doc, d.id)!;
    for (const [p,q] of throughPairs(partType(part, before.doc))) {
      const atP = linesAt(before.doc, {part:d.id, port:p.name}), atQ = linesAt(before.doc, {part:d.id, port:q.name});
      if (atP.length !== 1 || atQ.length !== 1) continue;
      const first = atP[0]!, second = atQ[0]!;
      const keptP = findLine(after.doc, first.id), keptQ = findLine(after.doc, second.id);
      const result = keptP ?? keptQ;
      if (!result || (keptP && keptQ)) continue;
      const outer = (line: Line) => isPortEnd(line.from) && line.from.part === d.id ? line.to : line.from;
      const a = outer(first), b = outer(second);
      if (!(equalData(result.from, a) && equalData(result.to, b) || equalData(result.from, b) && equalData(result.to, a))) continue;
      joined.set(d.id, [...joined.get(d.id) ?? [], result]);
      lineOwners.set(first.id, d.id);
      lineOwners.set(second.id, d.id);
    }
  }
  return {joined, lineOwners};
}

function followsMovedPart(before: Schematic, after: Schematic, id: string): boolean {
  const old = findLine(before.doc, id)!, line = findLine(after.doc, id)!;
  if (!equalData(old.from, line.from) || !equalData(old.to, line.to)) return false;
  function movement(end: End) {
    if (!isPortEnd(end)) return;
    const a = findPart(before.doc, end.part)!, b = findPart(after.doc, end.part)!;
    if (!same(a.at, b.at) || a.angle !== b.angle) return sub(b.at, a.at);
  }
  const from = movement(line.from), to = movement(line.to);
  if (!from && !to) return false;
  // Repair the original bends at the new port locations, just as the editor does.
  // A group drag also translates the bends when both ends move together.
  const candidates = [old.bends];
  if (from && to && same(from, to)) candidates.push(old.bends.map(p => add(p, from)));
  return candidates.some(bends => sameRoute(line.bends, normalise({...after.doc, lines:[{...line, bends}]}).lines[0]!.bends));
}

export function changeRows(before: Schematic, after: Schematic, options: { moved?: boolean; state?: string } = {}): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const changes = diff(before, after), {joined, lineOwners} = joinedPipes(before, after, changes);
  function add(d: Difference) {
    const pipe = d.entity === "part" ? joined.get(d.id) : undefined;
    const row = describe(d, before, after, pipe);
    if (pipe) row.related = changes.filter(c => c.entity === "line" && lineOwners.get(c.id) === d.id && (c.kind === "removed" || routeField(c.field)));
    if (row.text.startsWith("Rerouted") && rows.some(r => r.item === row.item && r.text === row.text)) return;
    if (row.text.startsWith("Changed additional settings")) {
      const existing = rows.find(r => r.difference.entity === d.entity && r.difference.id === d.id && r.text === row.text);
      if (existing) { (existing.related ??= []).push(d); return; }
    }
    rows.push(row);
  }
  for (const d of changes) {
    if (d.entity === "drawing" && d.field === "revisions") continue;
    if (d.entity === "line" && lineOwners.has(d.id) && (d.kind === "removed" || routeField(d.field))) continue;
    if (d.entity === "line" && d.field === "bends" && !options.moved && followsMovedPart(before, after, d.id)) continue;
    if (options.moved === false && d.entity === "part" && d.field === "at") continue;
    if (d.entity === "state" && d.field?.startsWith("flow rate of ")) {
      const id = d.field.slice("flow rate of ".length);
      if (options.state || !findLine(before.doc,id) || !findLine(after.doc,id)) continue;
    }
    if (d.entity === "state" && d.field?.startsWith("level of ")) {
      const id = d.field.slice("level of ".length);
      if (options.state || !findPart(before.doc,id) || !findPart(after.doc,id)) continue;
    }
    if (d.entity === "state" && d.field?.startsWith("position of ")) {
      const id = d.field.slice(12);
      // Adding or removing the whole part already explains its state entries.
      if (!findPart(before.doc, id) || !findPart(after.doc, id) || options.state) continue;
      const oldPart = findPart(before.doc, id)!;
      if (d.before === undefined && d.after !== undefined) {
        const was = positionOf(before.states, d.id, oldPart, before.doc)?.position;
        if (was === d.after) {
          rows.push({difference:d, item:id, text:`Set ${partNames(after.doc, after).get(id)} to stay ${positionName(after, id, was)} in ${d.name}.`});
          continue;
        }
        add({...d, before: was});
        continue;
      }
    }
    add(d);
  }
  if (options.state) {
    const state = after.states.find(s => s.id === options.state);
    if (state && before.states.some(s => s.id === state.id) && [...before.states,...after.states].some(s => s.flows)) {
      for (const {id} of after.doc.lines) {
        const a = flowRateOf(before.states,state.id,id), b = flowRateOf(after.states,state.id,id);
        if (a !== b && findLine(before.doc,id)) add({entity:"state",kind:"changed",id:state.id,name:state.name,field:"flow rate of "+id,before:a,after:b});
      }
    }
    if (state && before.states.some(s => s.id === state.id)) for (const part of after.doc.parts) {
      const old = findPart(before.doc, part.id);
      if (!old) continue;
      const a = levelOf(before.states,state.id,part.id), b = levelOf(after.states,state.id,part.id);
      if (!equalData(a,b)) add({entity:"state",kind:"changed",id:state.id,name:state.name,field:"level of "+part.id,before:a,after:b});
      const was = positionOf(before.states, state.id, old, before.doc)?.position;
      const now = positionOf(after.states, state.id, part, after.doc)?.position;
      if (was !== now) add({entity:"state", kind:"changed", id:state.id, name:state.name, field:"position of " + part.id, before:was, after:now});
    }
  }
  qualifyLines(rows, before, after);
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.text)) repeated.add(row.text);
    seen.add(row.text);
  }
  for (const row of rows) if (repeated.has(row.text)) {
    const d = row.difference;
    const place = recordLocation(d.kind === "removed" ? before : after, d);
    row.text = row.text.slice(0, -1) + " (" + place + ").";
  }
  return rows;
}

/** Show each affected file row once, even when several fields changed. */
export function fileDiff(before: Schematic, after: Schematic, rows: readonly ChangeRow[]): string {
  const sections = new Set<string>(), lines: string[] = [];
  for (const d of rows.flatMap(row => [row.difference, ...row.related ?? []])) {
    const key = JSON.stringify([d.entity, d.id, d.entity === "drawing" ? d.field : ""]);
    if (sections.has(key)) continue;
    sections.add(key);
    const old = differenceLines(before, d), next = differenceLines(after, d);
    if (d.field === "order" && old === next) {
      lines.push(`@@ ${d.entity} ${d.before} to ${d.after} @@`, "- " + old, "+ " + next);
      continue;
    }
    // Inherited positions can change through the default state.
    if (old === next && d.entity === "state") {
      const prior = differenceLines(before, {...d, id: before.states[0]!.id});
      const current = differenceLines(after, {...d, id: after.states[0]!.id});
      if (prior !== current) append(prior, current);
    } else append(old, next);
  }
  function append(old: string, next: string) {
    const a = old ? old.split("\n") : [], b = next ? next.split("\n") : [];
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    lines.push(...a.slice(start, endA).map(s => "- " + s.trim()), ...b.slice(start, endB).map(s => "+ " + s.trim()));
  }
  return lines.join("\n") || (rows.length ? "No file lines changed." : "No changes.");
}
