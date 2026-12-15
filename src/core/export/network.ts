import type { Schematic } from "../file";
import { builtInType, type End, type Line, type Part } from "../model";
import { partNames, sharedPorts } from "../names";
import { partType } from "../parts";

export function portKey(part: string, port: string) {
  return JSON.stringify([part, port]);
}

export function endpointKey(end: End, line: string, side: string) {
  if ("part" in end) return portKey(end.part, end.port);
  if ("junction" in end) return "junction:" + end.junction;
  return "loose:" + line + ":" + side;
}

export class Groups {
  private readonly parents = new Map<string, string>();

  root(key: string): string {
    let root = key;
    while (this.parents.has(root)) root = this.parents.get(root)!;
    while (key !== root) {
      const next = this.parents.get(key)!;
      this.parents.set(key, root);
      key = next;
    }
    return root;
  }

  join(a: string, b: string) {
    const first = this.root(a), second = this.root(b);
    if (first !== second) this.parents.set(second, first);
  }
}

export interface System {
  id: string;
  label: string;
  fluid?: string;
  water: boolean;
  lines: Line[];
}

export function fluidSystems(file: Schematic): System[] {
  const {doc} = file, groups = new Groups();
  const parts = new Map(doc.parts.map(p => [p.id, p]));
  const names = partNames(doc, file);
  function circuit(part: Part, port: string): string {
    const type = builtInType(part.type, doc);
    if (type === "off-page-connector" && part.connectorName) return "connector:" + part.connectorName;
    const path = type === "tank" && part.tank?.use !== "washed" ? "" : sharedPorts(partType(part, doc), port)[0]!;
    return portKey(part.id, path);
  }
  for (const line of doc.lines) {
    for (const [side, end] of [["from", line.from], ["to", line.to]] as const) {
      const key = "part" in end ? circuit(parts.get(end.part)!, end.port) : endpointKey(end, line.id, side);
      groups.join(line.id, JSON.stringify([line.fluid, key]));
    }
  }
  const result = new Map<string, System>();
  for (const line of doc.lines) {
    const root = groups.root(line.id);
    let system = result.get(root);
    if (!system) {
      const fluid = file.fluids.find(f => f.id === line.fluid);
      const part = [line.from, line.to].find(e => "part" in e);
      const label = fluid?.name ?? "Unknown fluid";
      system = {id: line.id, label: label + " (" + (part && "part" in part ? names.get(part.part) + ", " : "") + line.id + ")",
        fluid: line.fluid, water: fluid?.name.trim().toLowerCase() === "water", lines: []};
      result.set(root, system);
    }
    system.lines.push(line);
  }
  return [...result.values()];
}

