// What the ports of a collapsed section show: the color of the pipe, and whether the fluid enters or leaves there.
import type { Schematic } from "./file";
import { flowOf, type FlowDirection } from "./flow";
import { sectionLayout } from "./section";

export type PortWay = "in" | "out";
/** The way at each port, by the identifiers of the section and the pipe. A port without flow, or with flow in both directions, has none. */
export type PortWays = ReadonlyMap<string,PortWay>;
export const wayKey = (section: string, line: string) => section + " " + line;

/** All states count, so the marks stay the same when the state changes.
 *  `open` also gives the ways of open sections. `directions` gives the flow of a pipe in each state, and can include what the parents of a child drawing cause. */
export function portWays(file: Schematic, directions = (line: string): (FlowDirection | undefined)[] => file.states.map(s => flowOf(file,s.id).lines[line]), open = false): PortWays {
  const ways = new Map<string,PortWay>();
  if (!file.doc.sections?.some(s => open || s.collapsed)) return ways;
  for (const {section,boundary} of sectionLayout(file.doc).sections.values()) if (open || section.collapsed) for (const {line,which} of boundary) {
    const flows = directions(line.id);
    const forward = flows.includes("forward"), backward = flows.includes("backward");
    if (forward !== backward) ways.set(wayKey(section.id,line.id),forward === (which === "from") ? "out" : "in");
  }
  return ways;
}
