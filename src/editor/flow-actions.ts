import { childState } from "../core/child";
import { flowOf, type FlowResult } from "../core/flow";
import { flowRates, hasFlowRates, type FlowRates } from "../core/flow-rates";
import { portWays, type PortWays } from "../core/section-ports";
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

/** The ports of the collapsed sections. In an opened child, the states of all its parents count too. */
export function pageWays(app: Pick<App, "childPath" | "file">, open = false): PortWays {
  const file = app.file(), {childPath} = app;
  const parents = childPath.map((p,i) => ({file:p.file,path:childPath.slice(i).map(q => q.use.id+"/").join("")}));
  return portWays(file,line => [...file.states.map(s => flowOf(file,s.id).lines[line]),
    ...parents.flatMap(p => p.file.states.map(s => flowOf(p.file,s.id).lines[p.path+line]))],open);
}

/** With no flow at all, every pipe would be faint. The page then draws the pipes as usual. */
export function visibleFlow(app: Parameters<typeof pageFlow>[0]): FlowResult | null {
  const flow = pageFlow(app);
  return Object.values(flow.lines).some(d => d !== "none") ? flow : null;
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
      if (!hasFlowRates(file,state.id)) continue;
      const result = flowRates(file,state.id,flowOf(file,state.id));
      for (const rate of Object.values(result.rates)) largest = Math.max(largest,rate);
      rates.set(state.id,{...result,largest:0});
    }
    for (const result of rates.values()) result.largest = largest;
    byDrawing.set(doc,saved={states,rates});
  }
  return saved.rates.get(stateId);
}
