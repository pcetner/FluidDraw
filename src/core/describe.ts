import type { Schematic } from "./file";
import { findPart } from "./model";
import { linesAt, sameEnd } from "./connect";
import { findFluid, partLabel } from "./names";
import { endName } from "./references";
import { partType, partTypes } from "./parts";
import { compareStates, defaultState, positionOf } from "./states";
import { LABELS, LINE_FIELDS, PART_FIELDS } from "./values";
import type { Field, Values } from "./values";
import { DEFAULT_ATMOSPHERE_PSIA } from "./units";

function values(item: Values, fields: readonly Field[]): string {
  return fields.flatMap((key) => item[key]?.map(({value, marks}) =>
    ` ${LABELS[key]} is ${value}${marks.length ? " (" + marks.join(", ") + ")" : ""}.`) ?? []).join("");
}

export function describe(file: Schematic): string {
  const {doc, states} = file;
  const name = (id: string) => partLabel(doc, file, findPart(doc, id)!);
  const out = [file.title, `Fluids: ${file.fluids.map((f) => `${f.name} (${f.id})`).join(", ")}.`];
  out.push(`Atmospheric pressure is ${doc.atmosphericPressure ?? DEFAULT_ATMOSPHERE_PSIA + " psia"}.`);
  for (const part of doc.parts) {
    out.push(`${name(part.id)} is a ${partType(part.type).name.toLowerCase()} (${part.id}) at (${part.at.join(", ")}), turned ${part.angle} degrees.${part.normal ? " Its normal position is " + part.normal + "." : ""}${values(part, PART_FIELDS)}`);
    for (const {name: port} of partType(part.type).ports) {
      const end = {part: part.id, port};
      const peers = linesAt(doc, end).map((l) => `${endName(file, sameEnd(l.from, end) ? l.to : l.from)} (${l.id})`);
      out.push(`  ${port} -> ${peers.join(", ") || "open"}.`);
    }
  }
  for (const line of doc.lines) {
    out.push(`Line ${line.id} joins ${endName(file, line.from)} to ${endName(file, line.to)}. ${line.fluid ? "It carries " + findFluid(file.fluids, line.fluid)!.name : "Its fluid is unspecified"}.${values(line, LINE_FIELDS)}`);
  }
  const base = defaultState(states);
  for (const state of states) {
    out.push(`State "${state.name}" (${state.id})${state === base ? " is the default" : ""}.`);
    if (state === base) {
      for (const part of doc.parts) {
        const pos = positionOf(states, state.id, part);
        if (pos && partType(part.type).group !== "valves") out.push(`  ${name(part.id)} is ${pos.position}.`);
      }
    } else {
      const changes = compareStates(states, base.id, state.id, doc.parts);
      out.push(...(changes.length ? changes.map((c) => `  ${name(c.part)} changes from ${c.from} to ${c.to}.`)
        : ["  All positions match the default."]));
    }
    for (const pos of ["open", "closed"]) {
      const valves = doc.parts.filter((p) => partType(p.type).group === "valves" && positionOf(states, state.id, p)?.position === pos);
      out.push(`  ${pos === "open" ? "Open" : "Closed"} valves: ${valves.map((p) => name(p.id)).join(", ") || "none"}.`);
    }
  }
  return out.join("\n");
}

export function listPartTypes(): string {
  return partTypes.map((type) => {
    const {x0, y0, x1, y1} = type.bounds;
    return `${type.type} has ports ${type.ports.map((p) => p.name).join(", ")}. Positions: ${type.positions?.map((p) => p.id).join(", ") || "none"}. Its body is ${x1-x0} by ${y1-y0} page units.`;
  }).join("\n");
}
