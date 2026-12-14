import { expect, it } from "vitest";
import { operations } from "../src/core/operations";
import { newSchematic, read, write } from "../src/core/file";
import { partType } from "../src/core/parts";
import { partBounds } from "../src/core/geometry";
import { deepFreeze } from "./helpers";
import { add, edited, loop, loopOps, port } from "./access-fixtures";

it("returns final generated names, new identifiers and findings from an ordered transaction", () => {
  const result = operations(deepFreeze(newSchematic()), loopOps);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  expect(result.created).toHaveLength(6);
  expect(result.created[0]).toEqual({kind: "part", id: "p1", name: "WPU-001"});
  expect(result.problems).toEqual([]);
  expect(result.file.states[0]?.set).toEqual({p1: "running", p2: "open"});
  const deleted = edited([{op: "delete", id: "wpu-001"}], result.file);
  expect(deleted.states[0]?.set.p1).toBeUndefined();
  expect(deleted.doc.lines[0]?.from).toHaveProperty("point");
});

it.each(["right_of", "left_of", "above", "below"])("places a rotated asymmetric body %s by the specified gap", (relation) => {
  const file = edited([add("solenoid-valve", 60), {op: "add_part", type: "tank", angle: 90,
    at: {[relation]: "SV-001", gap: 70}}]);
  const [a,b] = file.doc.parts.map(partBounds);
  const gaps = {right_of: b!.x0-a!.x1, left_of: a!.x0-b!.x1, above: a!.y0-b!.y1, below: b!.y0-a!.y1};
  expect(gaps[relation as keyof typeof gaps]).toBe(70);
});

it("splits a pipe at a tee and inserts a part using the editor's split rules", () => {
  const file = edited([add("pump", 0), {op: "connect", from: port("p1", "out"), to: {point: [500, 0]}},
    {op: "set_line", line: "l1", fluid: "water", length: "10 ft", pressure: [{value: "12 psig", marks: ["measured"]}, "20 psig"]},
    add("pressure-gauge", 120, -120), {op: "connect", from: port("p2", "process"), to: {line: "l1", at: [140, 0]}},
    add("filter", 260, 40), {op: "insert_part", part: "p3", line: "l2", at: [290, 0]}]);
  expect(file.doc.lines).toHaveLength(4);
  expect(file.doc.junctions[0]?.at).toEqual([140,0]);
  expect(file.doc.parts[2]?.at).toEqual([290,0]);
  expect(file.doc.lines.every((line) => !line.length && line.fluid === "water")).toBe(true);
  expect(file.doc.lines[0]?.pressure).toHaveLength(2);
  expect(file.doc.lines[1]?.pressure).toHaveLength(1);
  expect(edited([{op: "delete", id: "j1"}], file).doc.junctions).toEqual([]);
});

it("sets all supported fields, clears values and propagates a new fluid", () => {
  const file = edited([{op: "add_fluid", id: "brine", name: "Brine", letter: "B", color: "#cba"},
    {op: "set_line", line: "l1", fluid: "brine", size: "DN 25", material: "Copper", length: "3 ft", pressure: "20 psi", pressureRating: "2 bar g"},
    {op: "set_part", part: "BBV-001", size: "1 in", pressureRating: {value: "16 bar g", marks: ["design"]}, makerModel: "Type A"}], loop);
  expect(file.doc.lines.every((l) => l.fluid === "brine")).toBe(true);
  expect(file.doc.parts[1]?.pressureRating?.[0]?.marks).toEqual(["design"]);
  expect(file.doc.parts[1]?.makerModel?.[0]?.value).toBe("Type A");
  expect(file.doc.lines[0]?.material?.[0]?.value).toBe("Copper");
  const clear = edited([{op: "set_part", part: "p2", size: null}, {op: "set_line", line: "l1", fluid: null, length: []}], file);
  expect(clear.doc.parts[1]?.size).toBeUndefined();
  expect(clear.doc.lines.every((l) => !l.fluid)).toBe(true);
  expect(clear.doc.lines[0]?.length).toBeUndefined();
});

it("accepts a relation beside the type and an absolute turn angle", () => {
  const file = edited([add("pump", 0), {op: "add_part", type: "filter", right_of: "PU-001", gap: 80},
    {op: "turn_part", part: "FL-001", angle: 270}]);
  expect(file.doc.parts[1]).toMatchObject({angle: 270, at: [120, 0]});
});

it("allocates the suggested number before assigning a typed name", () => {
  const file = edited([{...add("pump", 0), name: "Supply"}]);
  expect(file.doc.parts[0]).toMatchObject({number: 1, name: "Supply"});
});

it("edits state names and inheritance, renames parts, turns and moves them", () => {
  const file = edited([{op: "add_state", name: "Stop"}, {op: "rename_state", state: "Stop", name: "Test"},
    {op: "set_position", part: "WBV-001", state: "Test", position: "closed"},
    {op: "rename_part", part: "p1", name: "Supply"}, {op: "turn_part", part: "Supply", by: -90},
    {op: "move_part", part: "Supply", at: [20, 60]}, {op: "set_title", title: "Test loop"}], loop);
  expect(file.states[1]).toEqual({id: "s2", name: "Test", set: {p2: "closed"}});
  expect(file.doc.parts[0]).toMatchObject({name: "Supply", angle: 270, at: [20, 60]});
  expect(file.title).toBe("Test loop");
  const follow = edited([{op: "set_position", part: "p2", state: "s2", position: null}], file);
  expect(follow.states[1]?.set).toEqual({});
  const restored = edited([{op: "delete_state", state: "Test"}, {op: "rename_part", part: "Supply", name: null}], follow);
  expect(restored.doc.parts[0]?.name).toBeUndefined();
  expect(restored.states).toHaveLength(1);
});

it.each([
  {op: "add_part", type: "vessel", at: [0,0]}, {op: "add_part", type: "tank", angle: 10, at: [0,0]},
  {op: "add_part", type: "pump", name: "WBV-001", at: [20,20]},
  {op: "add_part", type: "pump", at: {above: "missing"}}, {op: "add_part", type: "pump", at: {below: "p1", gap: -1}},
  {op: "connect", from: port("p1", "bad"), to: port("p2", "a")}, {op: "connect", from: port("p2", "a"), to: port("p2", "a")},
  {op: "connect", from: port("p1", "out"), to: port("p2", "a")}, {op: "connect", from: {line: "l1", at: [20,0]}, to: {point: [60,40]}},
  {op: "connect", from: {junction: "missing"}, to: {point: [10,0]}},
  {op: "insert_part", part: "p2", line: "l1"}, {op: "delete", id: "missing"},
  {op: "move_part", part: "p1", at: [1e20,0]}, {op: "turn_part", part: "p1", by: 45},
  {op: "rename_part", part: "p1", name: "WBV-001"}, {op: "rename_part", part: "p1", name: " new "},
  {op: "set_line", line: "l1", fluid: "missing"}, {op: "set_line", line: "l20", size: "1 cm"}, {op: "set_line", line: "l1"},
  {op: "set_line", line: "l1", pressure: "one atmosphere"}, {op: "set_part", part: "p1", material: "steel"},
  {op: "set_part", part: "p1", pressureRating: {value: "15 psig", marks: ["fake"]}},
  {op: "add_fluid", name: "Water", letter: "W"}, {op: "add_fluid", name: "New", letter: "X", color: "blue"},
  {op: "add_fluid", name: "New", letter: "X", id: "water"}, {op: "add_state", name: "Default State"},
  {op: "rename_state", state: "s1", name: ""}, {op: "delete_state", state: "s1"},
  {op: "set_position", part: "p1", state: "s1", position: "open"}, {op: "set_position", part: "p3", state: "s1", position: "open"},
  {op: "set_position", part: "p2", state: "missing", position: "open"}, {op: "set_title", title: "X".repeat(201)},
  {op: "set_title", title: "X", typo: 1}, {op: "bad"},
])("refuses invalid $op and rolls back the whole transaction", (bad) => {
  const before = write(deepFreeze(loop));
  const result = operations(loop, [{op: "set_title", title: "First"}, bad]);
  expect(result).toMatchObject({ok: false, message: expect.stringContaining("Operation 2 failed.")});
  expect(result).not.toHaveProperty("file");
  expect(write(loop)).toBe(before);
});

it("refuses an ambiguous page name and returns the matching identifiers", () => {
  const file = {...loop, doc: {...loop.doc, parts: loop.doc.parts.map((p) => ({...p, name: "Feed"}))}};
  expect(operations(file, [{op: "delete", id: "feed"}])).toMatchObject({ok: false, message: expect.stringContaining("p1, p2, p3")});
});

it("keeps unknown fields and old identifier counts", () => {
  const file = {...loop, more: {owner: "Peter"}, lastId: {...loop.lastId, part: 65, future: 21},
    doc: {...loop.doc, parts: loop.doc.parts.map((p) => ({...p, custom: {keep: true}}))}};
  const changed = edited([add("tank", 500), {op: "move_part", part: "p1", at: [40,0]}], file);
  expect(changed.doc.parts.at(-1)?.id).toBe("p66");
  expect(read(write(changed))).toMatchObject({ok: true, file: {more: {owner: "Peter"}, lastId: {future: 21}, doc: {parts: expect.arrayContaining([expect.objectContaining({custom: {keep: true}})])}}});
});

it("round-trips every accepted intermediate file in seeded random edit sequences", () => {
  let seed = 740099;
  const integer = (limit: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % limit);
  let accepted = 0, refused = 0;
  for (let sequence = 0; sequence < 16; sequence++) {
    let file = loop;
    for (let step = 0; step < 45; step++) {
      const p = file.doc.parts[integer(file.doc.parts.length)] ?? loop.doc.parts[0]!;
      const q = file.doc.parts[integer(file.doc.parts.length)] ?? p;
      const line = file.doc.lines[integer(file.doc.lines.length)]?.id ?? "missing";
      const ops = [add("ball-valve", integer(40)*10, integer(40)*10), {op: "delete", id: p.id},
        {op: "connect", from: port(p.id, partType(p.type).ports[0]!.name), to: port(q.id, partType(q.type).ports.at(-1)!.name)},
        {op: "move_part", part: p.id, at: [integer(400), integer(400)]}, {op: "turn_part", part: p.id, by: 90},
        {op: "set_line", line, size: "2 in", fluid: "air"}, {op: "insert_part", part: p.id, line},
        {op: "rename_part", part: p.id, name: "Part " + integer(12)}, {op: "add_state", name: "Mode " + integer(8)},
        {op: "set_position", part: p.id, state: "s1", position: "closed"}];
      const result = operations(file, [ops[integer(ops.length)]]);
      if (!result.ok) { refused++; continue; }
      file = result.file;
      expect(read(write(file))).toEqual({ok: true, file});
      accepted++;
    }
  }
  expect(accepted).toBeGreaterThan(100);
  expect(refused).toBeGreaterThan(10);
});
