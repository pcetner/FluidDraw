import { hasChildren } from "../child-geometry";
import { expanded } from "../child-path";
import type { Schematic } from "../file";

interface Source {file: Schematic; state: string}
export interface ExportView {
  file: Schematic;
  sources: Map<string, Source>;
}

export const drawingPrefix = (id: string) => id.slice(0, id.lastIndexOf("/") + 1);

export function exportView(file: Schematic, state: string): ExportView {
  const sources = new Map<string, Source>();
  if (!hasChildren(file.doc)) return {file, sources};
  sources.set("", {file, state});
  const positions = {...file.states[0]!.set, ...file.states.find(s => s.id === state)?.set};
  const graph = expanded(file.doc, state, positions, file, {keepConnectors: true,
    onChild: (prefix, file, state) => { sources.set(prefix, {file, state}); }});
  // Parent lines come first so existing system names and unit choices still work.
  const byId = new Map(graph.doc.lines.map(l => [l.id, l]));
  const lines = [...sources].flatMap(([prefix, source]) => source.file.doc.lines.map(l => byId.get(prefix + l.id)!));
  const states = file.states.map(s => s.id === state ? {...s, set: graph.positions} : s);
  return {file: {...file, doc: {...graph.doc, lines}, states, fluids: graph.fluids}, sources};
}

export function hasDrawingNotes({file, sources}: ExportView) {
  return file.doc.notes?.length || [...sources.values()].some(s => s.file.doc.notes?.length);
}
