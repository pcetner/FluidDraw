// Step 3: random sequences of edits of the drawing and of its states, run
// through the page state as the page runs them. After every operation the
// states must keep the rules below. A failure prints the seed and the step.
//
// FUZZ_SEEDS=2000 npm test   runs more sequences.
// FUZZ_FROM=1234 FUZZ_SEEDS=1 npm test   runs one seed again.

import { beforeAll, describe, expect, it } from "vitest";
import type { Document } from "../src/core/model";
import { read, write } from "../src/core/file";
import { namesProblem } from "../src/core/names";
import { normalPositionsOf } from "../src/core/parts";
import type { State } from "../src/core/states";
import { statesProblem } from "../src/core/states";
import { App } from "../src/editor/app";
import { deepFreeze } from "./helpers";
import type { AnyOp } from "./random-ops";
import { applyToApp, isStateOp, randomOps, randomOpsWithStates } from "./random-ops";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

const env = (name: string, fallback: number): number => {
  const value = Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const numberOf = (id: string): number => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0);

interface Stats { steps: number; stateOps: number; changed: number; states: number; entries: number; normals: number; kept: number }

/** The first rule that the page state breaks, or undefined. */
function problem(app: App, defaultId: string, seen: Set<string>, made: string | undefined): string | undefined {
  // Every entry names a part of the drawing and a position that the part has. IDs and names are used once.
  const flaw = statesProblem(app.states, app.doc.parts);
  if (flaw) return flaw;
  // Step 5: every part has a name, and no two parts have the same name.
  const names = namesProblem(app.doc, app.names);
  if (names) return names;
  // The Default State is there, and it is the first state.
  if (app.states[0]!.id !== defaultId) return `the first state is "${app.states[0]!.id}", and the Default State is "${defaultId}"`;
  // The state on the screen is a state of the drawing.
  if (!app.states.some((state) => state.id === app.stateId)) return `the state on the screen, "${app.stateId}", is not a state`;
  // A normal position is one that the type has.
  for (const part of app.doc.parts) {
    if (part.normal !== undefined && !normalPositionsOf(part.type).some((position) => position.id === part.normal)) {
      return `part ${part.id} has the normal position "${part.normal}"`;
    }
  }
  // A new state never gets an ID that a state had before, and the file remembers the highest number.
  if (made !== undefined) {
    if (seen.has(made)) return `the new state got the ID "${made}", which a state had before`;
    if ([...seen].some((id) => numberOf(id) >= numberOf(made))) return `the new state got the ID "${made}", which is not higher than the IDs before`;
  }
  for (const state of app.states) seen.add(state.id);
  const file = app.file();
  const highest = Math.max(...[...seen].map(numberOf));
  if (file.lastId.state < highest) return `lastId.state is ${file.lastId.state}, and a state had the number ${highest}`;

  // Writing and reading gives the same file.
  const text = write(file);
  const result = read(text);
  if (!result.ok) return `the file does not open:\n${result.problems.join("\n")}`;
  if (write(result.file) !== text) return "the file text changes when it is read and written again";
  if (!equal(result.file.states, file.states)) return `the states change in the file: ${JSON.stringify(file.states)} -> ${JSON.stringify(result.file.states)}`;
  if (!equal(result.file.lastId, file.lastId)) return `lastId changes in the file: ${JSON.stringify(file.lastId)} -> ${JSON.stringify(result.file.lastId)}`;
  if (!equal(result.file.doc.parts.map((p) => p.normal ?? null), file.doc.parts.map((p) => p.normal ?? null))) return "the normal positions change in the file";
  return undefined;
}

function run(ops: readonly AnyOp[], stats: Stats): string | undefined {
  const app = new App();
  const defaultId = app.states[0]!.id;
  const seen = new Set<string>();
  for (const [step, op] of ops.entries()) {
    // Every document and every list of states is frozen, so an operation that changes its input throws.
    const before: { doc: Document; states: readonly State[] } = { doc: deepFreeze(app.doc), states: deepFreeze(app.states) };
    const was = copy(before), wasDrawing = app.drawing;
    let made: string | undefined;
    try {
      made = applyToApp(app, op);
    } catch (error) {
      return `step ${step} ${JSON.stringify(op)} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    }
    const where = `step ${step} ${JSON.stringify(op)}`;
    if (!equal(before, was)) return `${where} changed its input`;
    const flaw = problem(app, defaultId, seen, made);
    if (flaw) return `${where}: ${flaw}\nstates: ${JSON.stringify(app.states)}\nparts: ${app.doc.parts.map((p) => `${p.id} ${p.type}`).join(", ")}`;

    stats.steps++;
    if (isStateOp(op)) stats.stateOps++;
    stats.states += app.states.length;
    stats.entries += app.states.reduce((sum, state) => sum + Object.keys(state.set).length, 0);
    stats.normals += app.doc.parts.filter((p) => p.normal !== undefined).length;
    if (app.drawing === wasDrawing || op.kind === "undo") continue;
    stats.changed++;

    // Undo brings back equal data, and redo gives the change again.
    const after = { doc: app.doc, states: app.states }, afterCopy = copy(after), shown = app.stateId;
    if (!app.canUndo) return `${where} changed the drawing and left no undo step`;
    app.undo();
    if (app.doc !== before.doc || app.states !== before.states) {
      // One command can be two steps of data that join in one undo step. The data must still be equal.
      if (!equal({ doc: app.doc, states: app.states }, was)) return `${where}: undo did not bring back the data\nbefore: ${JSON.stringify(was.states)}\nafter undo: ${JSON.stringify(app.states)}`;
    }
    if (!app.states.some((state) => state.id === app.stateId)) return `${where}: after undo, the state on the screen is not a state`;
    app.redo();
    if (!equal({ doc: app.doc, states: app.states }, afterCopy)) return `${where}: redo did not give the change again`;
    app.showState(shown);
    if (equal(was.doc, afterCopy.doc) && !equal(was.states, afterCopy.states)) stats.kept++;
  }
  return undefined;
}

describe("step 3: random sequences of edits with states", () => {
  const from = env("FUZZ_FROM", 1), count = env("FUZZ_SEEDS", 300);

  it(`keeps the rules of the states through ${count} sequences`, () => {
    const stats: Stats = { steps: 0, stateOps: 0, changed: 0, states: 0, entries: 0, normals: 0, kept: 0 };
    const failures: string[] = [];
    for (let seed = from; seed < from + count && failures.length < 3; seed++) {
      const flaw = run(randomOpsWithStates(seed), stats);
      if (flaw) failures.push(`seed ${seed}: ${flaw}`);
    }
    console.log(`random edits with states: ${count} sequences, ${stats.steps} operations (${stats.stateOps} on states), ${stats.changed} changed the drawing `
      + `(${stats.kept} changed only the states). On average ${(stats.states / stats.steps).toFixed(1)} states, ${(stats.entries / stats.steps).toFixed(1)} entries `
      + `and ${(stats.normals / stats.steps).toFixed(2)} normal positions.`);
    if (failures.length) throw new Error(`\n${failures.join("\n\n")}`);
    // The sequences reach what they must test.
    expect(stats.stateOps).toBeGreaterThan(count * 5);
    expect(stats.kept).toBeGreaterThan(count);
    expect(stats.states / stats.steps).toBeGreaterThan(1.5);
  }, 120_000 + count * 400);

  it("keeps the operations on the drawing of each seed, in their order", () => {
    for (const seed of [1, 7, 123]) {
      expect(randomOpsWithStates(seed).filter((op) => !isStateOp(op))).toEqual(randomOps(seed));
      expect(randomOpsWithStates(seed)).toEqual(randomOpsWithStates(seed));
    }
    const kinds = new Set(Array.from({ length: 40 }, (_, seed) => randomOpsWithStates(seed + 1)).flat().filter(isStateOp).map((op) => op.kind));
    expect([...kinds].sort()).toEqual(["add-state", "delete-state", "duplicate-state", "follow", "move-state", "normal", "rename-state", "set-position", "style"]);
  });
});
