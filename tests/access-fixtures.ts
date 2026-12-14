import { newSchematic, read } from "../src/core/file";
import type { Schematic } from "../src/core/file";
import { operations } from "../src/core/operations";
import drain from "../examples/drain-mode.fluid.json?raw";

export function load(text: string): Schematic {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join(" "));
  return result.file;
}
export const drainMode = load(drain);
export function edited(input: unknown, file = newSchematic()) {
  const result = operations(file, input);
  if (!result.ok) throw new Error(result.message);
  return result.file;
}
export const add = (type: string, x: number, y = 0) => ({op: "add_part", type, at: [x, y]});
export const port = (part: string, port: string) => ({part, port});
export const connect = (a: string, ap: string, b: string, bp: string) =>
  ({op: "connect", from: port(a, ap), to: port(b, bp)});
export const loopOps = [add("pump", 0), add("ball-valve", 140), add("tank", 280),
  connect("p1", "out", "p2", "a"), connect("p2", "b", "p3", "left"), connect("p3", "right", "p1", "in"),
  {op: "set_line", line: "l1", fluid: "water"}];
export const loop = edited(loopOps);
