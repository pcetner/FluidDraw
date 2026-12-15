import { childState } from "../core/child";
import { flowOf, type FlowResult } from "../core/flow";
import type { Schematic } from "../core/file";
import type { App } from "./app";

const inside = new WeakMap<FlowResult, Map<string, FlowResult>>();
/** The part of a result that belongs to one child use, with the identifiers that the child has on its own. */
function within(flow: FlowResult, prefix: string): FlowResult {
  let known = inside.get(flow);
  if (!known) inside.set(flow, known = new Map());
  let result = known.get(prefix);
  if (!result) {
    const pick = <T>(all: Readonly<Record<string, T>>): Record<string, T> =>
      Object.fromEntries(Object.entries(all).filter(([id]) => id.startsWith(prefix)).map(([id, value]) => [id.slice(prefix.length), value]));
    known.set(prefix, result = {lines: pick(flow.lines), parts: pick(flow.parts)});
  }
  return result;
}

/** The flow on the page. An opened child keeps the flow that its parent gives it, while it shows the state that its parent chose. */
export function pageFlow(app: Pick<App, "childPath" | "stateId" | "file">): FlowResult {
  const path = app.childPath, root = path[0], last = path.at(-1);
  return root && last && app.stateId === childState(last.use, last.state)
    ? within(flowOf(root.file, root.state), path.map(p => p.use.id + "/").join("")) : flowOf(app.file(), app.stateId);
}

/** What the page says when it starts to show the flow. */
export function flowMessage(file: Schematic, flow: FlowResult): string {
  const directions = Object.values(flow.lines);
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
