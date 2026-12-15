import type { Schematic } from "../file";
import { stateRef } from "../references";
import { dexpi } from "./dexpi";
import { epanet, type SimulationOptions } from "./epanet";
import { plantGraph } from "./plant";
import { proteus } from "./proteus";

export { fluidSystems } from "./network";
export type Format = "dexpi" | "proteus" | "epanet";
export const formats = {
  dexpi: {label: "DEXPI", extension: ".dexpi.xml", mime: "application/xml"},
  proteus: {label: "DEXPI, older Proteus XML form", extension: ".proteus.xml", mime: "application/xml"},
  epanet: {label: "EPANET simulation (.inp)", extension: ".inp", mime: "text/plain"},
} as const;

export function exportDrawing(file: Schematic, format: Format, options: SimulationOptions = {}) {
  if (format === "epanet") return epanet(file, options);
  const state = stateRef(file, options.state ?? file.states[0]!.id);
  const plant = plantGraph(file, state.id);
  return {text: (format === "dexpi" ? dexpi : proteus)(file.title, plant), notes: plant.notes};
}

