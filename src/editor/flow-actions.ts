import { childState } from "../core/child";
import { flowOf, type FlowResult } from "../core/flow";
import { flowRates, type FlowRates } from "../core/flow-rates";
import { options } from "./options";
import type { DisplayChoice } from "../core/units";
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

/** The flow on the page. An opened child keeps the flow that its parents give it, while each shows the state that its parent chose. */
export function pageFlow(app: Pick<App, "childPath" | "stateId" | "file">): FlowResult {
  const path = app.childPath;
  let first = path.length, state = app.stateId;
  while (first && state === childState(path[first-1]!.use, path[first-1]!.state)) state = path[--first]!.state;
  const parent = path[first];
  return parent ? within(flowOf(parent.file, state), path.slice(first).map(p => p.use.id + "/").join("")) : flowOf(app.file(), state);
}

export function rateUnits(): DisplayChoice {
  const {units} = options.get();
  return units === "last" ? "as typed" : units;
}

export interface PageRates extends FlowRates { largest: number }
const byDrawing = new WeakMap<Schematic["doc"],{states:Schematic["states"]; rates:Map<string,PageRates>}>();

/** Share the drawing maximum and the state results between the panel and the picture. */
export function pageRates(file: Schematic, stateId: string) {
  const {doc,states} = file;
  let saved = byDrawing.get(doc);
  if (saved?.states !== states) {
    const rates = new Map<string,PageRates>();
    let largest = 0;
    for (const state of states) {
      if (!state.flows && !states[0]?.flows) continue;
      const result = flowRates(file,state.id,flowOf(file,state.id));
      for (const rate of Object.values(result.rates)) largest = Math.max(largest,rate);
      rates.set(state.id,{...result,largest:0});
    }
    for (const result of rates.values()) result.largest = largest;
    byDrawing.set(doc,saved={states,rates});
  }
  return saved.rates.get(stateId);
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
  if (!file.states.some(s => s.flows && Object.keys(s.flows).length)) text.push("Select a pipe to enter its flow rate.");
  return text.join(" ");
}
