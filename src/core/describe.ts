import { sectionLayout } from "./section";
import { childLink } from "./model";
import { childState, isUse, parentPorts } from "./child";
import type { Schematic } from "./file";
import { flowOf } from "./flow";
import type { End, TypeContext } from "./model";
import { tankLooks } from "./tank-looks";
import { builtInType, findPart } from "./model";
import { linesAt, sameEnd } from "./connect";
import { findFluid, partLabel, partNames } from "./names";
import { endName } from "./references";
import { allTypes, partType } from "./parts";
import { compareStates, defaultState, flowRateOf, levelsIn, positionOf } from "./states";
import { flowRates, hasFlowRates, rateText } from "./flow-rates";
import { duration } from "./levels";
import { controls, partOptions } from "./part-types/fields";
import { fieldLabel, LINE_FIELDS, partFields } from "./values";
import type { Field, Values } from "./values";
import { DEFAULT_ATMOSPHERE_PSIA } from "./units";

function values(item: Values, fields: readonly Field[], part = false): string {
  return fields.flatMap((key) => item[key]?.map(({value, marks}) =>
    ` ${fieldLabel(key,part)} is ${value}${marks.length ? " (" + marks.join(", ") + ")" : ""}.`) ?? []).join("");
}

function flowLabels(file: Schematic, prefix="", title=""): {id:string; from:string; to:string}[] {
  const names=partNames(file.doc,file);
  const label=(end:End)=>"part" in end ? title+names.get(end.part) : "junction" in end
    ? "junction "+prefix+end.junction : title+endName(file,end);
  return [...file.doc.lines.map(l=>({id:prefix+l.id,from:label(l.from),to:label(l.to)})),
    ...file.doc.parts.filter(isUse).flatMap(p=>flowLabels(p[childLink].copy,prefix+p.id+"/",title+p.name+" / "))];
}

export function describe(file: Schematic, scope=""): string {
  const {doc, states} = file;
  const name = (id: string) => partLabel(doc, file, findPart(doc, id)!);
  const out = [file.title, `Fluids: ${file.fluids.map((f) => `${f.name} (${f.id})`).join(", ")}.`];
  for (const f of file.fluids) if (f.color) out.push(`The line color for ${f.name} is ${f.color}.`);
  out.push(`Atmospheric pressure is ${doc.atmosphericPressure ?? DEFAULT_ATMOSPHERE_PSIA + " psia"}.`);
  if (doc.sections?.length) for (const {section,boundary} of sectionLayout(doc).sections.values()) {
    const members = section.members.map(id => name(id)+" ("+id+")").join(", ");
    const pipes = boundary.length ? "Its boundary "+(boundary.length === 1 ? "pipe is " : "pipes are ")+boundary.map(b => b.line.id).join(", ")+"." : "It has no boundary pipes.";
    out.push(`Section "${section.name}" (${section.id}) is ${section.collapsed ? "collapsed" : "open"}. It contains ${members}. ${pipes}`);
  }
  for (const type of doc.library?.types ?? []) {
    const paths = type.paths ?? [type.ports.map((p) => p.name)];
    const pairs = paths.map((p) => p.join(" and ")).join(", ");
    out.push(`Own type "${type.name}" (${type.id}) ${pairs ? "groups these ports by fluid path: " + pairs : "keeps each port on a separate fluid path"}.`);
  }
  for (const s of doc.library?.symbols ?? []) out.push(`The drawing replaces the ${s.style} symbol for "${s.type}".`);
  for (const part of doc.parts) {
    if (isUse(part)) {
      const link=part[childLink];
      out.push(part.name+" ("+scope+part.id+") contains "+link.copy.title+", revision "+link.revision+", shown "+link.display+".");
      for (const s of states) out.push("  "+s.name+" uses "+link.copy.states.find(c=>c.id===childState(part,s.id))!.name+".");
      for (const p of parentPorts(link.copy.doc)) out.push("  Port "+p.name+" ("+p.id+").");
      out.push(...describe(link.copy,scope+part.id+"/").split("\n").map(line=>part.name+" / "+line));
      continue;
    }
    const type = partType(part, doc);
    const title = type.type === "aodd-pump" ? type.name : type.name.toLowerCase();
    out.push(`${name(part.id)} is ${/^[aeiou]/i.test(title) ? "an" : "a"} ${title} (${scope}${part.id}) at (${part.at.join(", ")}), turned ${part.angle} degrees.${part.normal ? " Its " + (partOptions(part.type,doc).includes("normal") ? controls.normal.toLowerCase() : "normal position") + " is " + part.normal + "." : ""}${values(part, partFields(part.type,doc,part),true)}`);
    if (part.tank && builtInType(part.type,doc) === "tank") {
      const t = part.tank;
      out.push(`  It uses the ${tankLooks[t.shape].toLowerCase()} look and measures ${t.width} by ${t.height} grid steps.`,
        t.holdsLiquid === false ? "  It holds no liquid." : "  It holds liquid.");
      if (t.useLook) out.push("  This tank uses its own look in the FluidDraw style.");
      if (t.doubleWall) out.push("  It has a double wall.");
      if (t.capacity) out.push(`  Its capacity is ${t.capacity}. The capacity is ${t.showCapacity ? "shown" : "hidden"} on the drawing.`);
      else if (t.showCapacity) out.push("  The drawing will show the capacity when a value is entered.");
    }
    if (builtInType(part.type, doc) === "aodd-pump") out.push("  The air inlet drives the diaphragms on a separate fluid path.");
    for (const position of type.positions ?? []) if (position.paths) {
      const paths = position.paths.filter(path => path.length > 1).map(path => path.join(" and "));
      out.push(`  In ${position.name}, ${paths.length ? "flow connects " + paths.join(", ") : "all ports are closed"}.`);
    }
    if (part.namePosition) out.push(`  Its name is ${part.namePosition === "left" || part.namePosition === "right" ? `on the ${part.namePosition} side of` : part.namePosition} the part.`);
    if (part.parentPort) out.push("  Its parent port is "+part.parentPort.name+".");
    if (part.connectorName) out.push('  Its connector name is "' + part.connectorName + '".');
    for (const {name: port} of type.ports) {
      const end = {part: part.id, port};
      const peers = linesAt(doc, end).map((l) => `${endName(file, sameEnd(l.from, end) ? l.to : l.from)} (${scope}${l.id})`);
      out.push(`  ${port} -> ${peers.join(", ") || "open"}.`);
    }
  }
  for (const line of doc.lines) {
    out.push(`Line ${scope}${line.id} joins ${endName(file, line.from)} to ${endName(file, line.to)}. ${line.fluid ? "It carries " + findFluid(file.fluids, line.fluid)!.name : "Its fluid is unspecified"}.${values(line, LINE_FIELDS)}`);
  }
  for (const note of doc.notes ?? []) out.push("The " + note.kind + " note " + note.id + " is at (" + note.at.join(", ")
    + ")" + (note.kind === "text" ? ' and reads "' + note.text + '"' : "") + "."
    + (note.textPosition && note.kind === "text" ? " The text position is "+note.textPosition.replace("-"," ")+"." : "")
    + (note.noOutline ? " It has no outline." : " Its line color is "+note.stroke+".")
    + (note.noOutline && note.kind === "text" ? " Its text color is "+note.stroke+"." : "")
    + (note.fill === "none" ? " It has no fill." : " Its fill color is "+note.fill+"."));
  const positionLabel = (id: string, position: string) => {
    const type = partType(findPart(doc,id)!,doc);
    const selected = type.positions?.find(p => p.id === position);
    return selected?.paths ? selected.name : position;
  };
  const base = defaultState(states);
  const labels = scope ? undefined : flowLabels(file);
  for (const state of states) {
    out.push(`State "${state.name}" (${state.id})${state === base ? " is the default" : ""}.`);
    if (state === base) {
      for (const part of doc.parts) {
        const pos = positionOf(states, state.id, part, doc);
        if (pos && (partType(part, doc).group !== "valves" || !["open", "closed"].includes(pos.position))) out.push(`  ${name(part.id)} is ${positionLabel(part.id,pos.position)}.`);
      }
    } else {
      const changes = compareStates(states, base.id, state.id, doc.parts, doc).filter(c => !c.level);
      out.push(...(changes.length ? changes.map((c) => `  ${name(c.part)} changes from ${positionLabel(c.part,c.from)} to ${positionLabel(c.part,c.to)}.`)
        : ["  All positions match the default."]));
    }
    for (const [id,value] of Object.entries(levelsIn(states,state.id) ?? {})) {
      const action = typeof value === "number" ? `is ${value}% full`
        : `goes from ${value.from}% to ${value.to}% full in ${duration(value.seconds)}`;
      out.push(`  In "${state.name}", ${name(id)} ${action}.`);
    }
    for (const pos of ["open", "closed"]) {
      const valves = doc.parts.filter((p) => partType(p.type, doc).group === "valves" && positionOf(states, state.id, p, doc)?.position === pos);
      out.push(`  ${pos === "open" ? "Open" : "Closed"} valves: ${valves.map((p) => name(p.id)).join(", ") || "none"}.`);
    }
    if (labels) {
      const flow=flowOf(file,state.id), {lines}=flow, idle:string[]=[], uncertain:string[]=[];
      const known = hasFlowRates(file,state.id) ? flowRates(file,state.id,flow) : undefined;
      out.push("  Flow comes from the pumps, valves, tanks and supplies in this state.");
      for (const {id,from,to} of labels) {
        const rate = known && flowRateOf(states,state.id,id);
        if (rate) out.push(`  The entered flow rate of pipe ${id} is ${rate}.`);
        else if (known?.rates[id]) out.push(`  The calculated flow rate of pipe ${id} is ${rateText(known.rates[id],known.units[id]!)}.`);
        const direction=lines[id];
        if (direction==="none") idle.push(id);
        else if (direction==="uncertain") uncertain.push(id);
        else out.push(`  ${id} carries flow from ${direction==="forward" ? from : to} to ${direction==="forward" ? to : from}.`);
      }
      out.push(idle.length ? `  ${idle.join(", ")} ${idle.length===1 ? "carries" : "carry"} no flow.` : "  No lines have confirmed zero flow.",
        uncertain.length ? "  Flow is uncertain on "+uncertain.join(", ")+"." : "  No lines have uncertain flow.");
    }
  }
  return out.join("\n");
}

export function listPartTypes(doc?: TypeContext): string {
  return allTypes(doc).map((type) => {
    const {x0, y0, x1, y1} = type.bounds;
    return `${type.type} has ports ${type.ports.map((p) => p.name).join(", ")}. Positions: ${type.positions?.map((p) => p.id).join(", ") || "none"}. Its body is ${x1-x0} by ${y1-y0} page units.`;
  }).join("\n");
}
