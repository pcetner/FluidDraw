import { flowOf } from "../core/flow";
import type { Schematic } from "../core/file";

/** What the page says when it starts to show the flow. */
export function flowMessage(file: Schematic, state: string): string {
  const directions = Object.values(flowOf(file, state).lines);
  const open = file.doc.lines.flatMap(l => [l.from, l.to]).filter(e => "point" in e && !e.use && !e.parentPort).length;
  const text = directions.some(d => d !== "none")
    ? ["Arrows show the flow in this state. Faint pipes have no flow."]
    : ["No pipe has flow in this state."];
  if (directions.includes("uncertain")) text.push("The flow in a dashed pipe is not certain.");
  if (open) text.push(open === 1 ? "One pipe end is not finished. Select its pipe to mark the end as a supply or a drain."
    : open + " pipe ends are not finished. Select each pipe to mark its end as a supply or a drain.");
  text.push("No amounts are calculated.");
  return text.join(" ");
}
