import { expect, it } from "vitest";
import { makeUse } from "../src/core/child";
import { partAtPath } from "../src/core/child-path";
import { exportDrawing, fluidSystems } from "../src/core/export";
import { plantGraph } from "../src/core/export/plant";
import { newSchematic, type Schematic } from "../src/core/file";
import { childLink, type End, type Line, type Vec } from "../src/core/model";
import { saveRevision } from "../src/core/revision";
import { load } from "./access-fixtures";

const port = (part: string, port: string) => ({part, port});
const boundary = (x: number, id: string) => ({point: [x, 0] as Vec, parentPort: {id, name: id}});
const pipe = (id: string, from: End, to: End): Line => ({id, from, to, bends: [], fluid: "water"});
const base = newSchematic();
const skid = load(JSON.stringify({format: "fluiddraw", version: 1, parts: [
  {id: "p", type: "pump", name: "Pump", at: [50, 0]},
  {id: "v", type: "ball-valve", name: "Valve", at: [150, 0]},
], junctions: [{id: "joint", at: [100, 0]}], lines: [
  pipe("in", boundary(0, "entry"), port("p", "in")),
  pipe("middle", port("p", "out"), {junction: "joint"}),
  pipe("valve-in", {junction: "joint"}, port("v", "a")),
  pipe("out", port("v", "b"), boundary(220, "exit")),
], states: [{id: "run", name: "Running", set: {v: "open"}}, {id: "stop", name: "Stopped", set: {v: "closed"}}]}));

function row(child: Schematic, count = 1) {
  const revision = saveRevision(child, {label: "1"});
  const parts = Array.from({length: count}, (_, i) => {
    const use = makeUse(base, revision, "1", "u" + i, [500 + 500 * i, 300], "Skid " + i);
    return {...use, [childLink]: {...use[childLink], states: {s1: i % 2 ? "stop" : "run", service: "stop"}}};
  });
  const lines = [pipe("feed", {point: [0, 300]}, port("u0", "entry")),
    ...parts.slice(1).map((p, i) => pipe("next" + i, port(parts[i]!.id, "exit"), port(p.id, "entry"))),
    pipe("return", port(parts.at(-1)!.id, "exit"), {point: [500 + 500 * count, 300]})];
  return {...base, states: [...base.states, {id: "service", name: "Service", set: {}}],
    doc: {parts, lines, junctions: []}};
}

function inp(text: string, section: string) {
  return text.split("[" + section + "]\n")[1]!.split("\n\n")[0]!.split("\n").filter(Boolean).map(line => {
    const [data, comment] = line.split(" ; ");
    const [id, from, to] = data!.split(/\s+/);
    return {id, from, to, label: comment?.split(" | ")[0]};
  });
}

it("puts the pump and valve on the path from the feed pipe to the return pipe", () => {
  const file = row(skid);
  expect(fluidSystems(file).map(s => [s.id, s.label])).toEqual([["feed", "Water (Skid 0, feed)"]]);
  const {text} = exportDrawing(file, "epanet", {system: "feed"});
  expect(exportDrawing(file, "epanet", {system: "return"}).text).toBe(text);
  expect(() => exportDrawing(file, "epanet", {system: "u0/middle"})).toThrow(/Choose one water system/);
  const links = [...inp(text, "PIPES"), ...inp(text, "PUMPS"), ...inp(text, "VALVES")];
  const path = ["feed", "u0/in", "Skid 0 / Pump", "u0/middle", "u0/valve-in", "Skid 0 / Valve", "u0/out", "return"];
  expect(links).toHaveLength(path.length);
  const ordered = path.map(label => links.find(l => l.label === label)!);
  expect(ordered.slice(1).map(l => l.from)).toEqual(ordered.slice(0, -1).map(l => l.to));
  expect(new Set([ordered[0]!.from, ...ordered.map(l => l.to)]).size).toBe(path.length + 1);
});

it("keeps the state and identifiers of each use separate", () => {
  const file = row(skid, 2);
  const {text} = exportDrawing(file, "epanet");
  const valves = inp(text, "VALVES"), status = inp(text, "STATUS");
  expect(valves.map(v => [v.label, status.find(s => s.id === v.id)!.from])).toEqual([
    ["Skid 0 / Valve", "OPEN"], ["Skid 1 / Valve", "CLOSED"]]);
  const plant = plantGraph(file, "s1");
  const segments = plant.systems.flat();
  expect(segments.find(s => s.name === "feed")!.to!.owner).toBe(segments.find(s => s.name === "u0/in")!.from!.owner);
  expect(segments.flatMap(s => s.items).filter(i => i.name.endsWith("/joint")).map(i => i.name)).toEqual(["u0/joint", "u1/joint"]);
  expect(plant.items.filter(i => i.cls === "BallValve").map(i => [i.fields.sourceId, i.fields.position]))
    .toEqual([["u0/v", "open"], ["u1/v", "closed"]]);
  const service = exportDrawing(file, "epanet", {state: "Service"}).text;
  expect(inp(service, "STATUS").filter(s => s.from === "CLOSED").map(s => s.id)).toEqual(valves.map(v => v.id));
  expect(inp(service, "VALVES")).toEqual(valves);
});

it("places nested parts at the page coordinates and leaves an unused port as a terminal", () => {
  const inner = row(skid), [feed, outlet] = inner.doc.lines;
  const module = {...inner, doc: {...inner.doc, lines: [
    {...feed!, from: boundary(0, "entry")}, {...outlet!, to: boundary(1000, "exit")},
  ]}};
  const outer = row(module), [use] = outer.doc.parts;
  const file = {...outer, doc: {...outer.doc, lines: outer.doc.lines.slice(0, 1),
    parts: [{...use!, angle: 90 as const, [childLink]: {...use![childLink], states: {s1: "service"}}}]}};
  const {items, systems} = plantGraph(file, "s1");
  expect(items.map(i => i.name)).toEqual(["Skid 0 / Skid 0 / Pump", "Skid 0 / Skid 0 / Valve"]);
  expect(items.map(i => i.at)).toEqual(items.map(i => partAtPath(file, i.fields.sourceId!)!.at));
  expect(items[0]!.at).not.toEqual(items[1]!.at);
  expect(systems).toHaveLength(1);
  expect(systems[0]).toHaveLength(7);
  for (const format of ["dexpi", "proteus"] as const) {
    const result = exportDrawing(file, format);
    expect(result.text).toContain("u0/u0/p");
    expect(result.text).toContain("Skid 0 / Skid 0 / Valve");
    expect(result.text).not.toContain("@schematic");
    expect(result.notes.join(" ")).toContain("omits its block outline");
  }
  const {text} = exportDrawing(file, "epanet");
  const pipes = inp(text, "PIPES"), terminal = pipes.find(l => l.label === "u0/return")!.to;
  expect(pipes.filter(l => l.from === terminal || l.to === terminal)).toHaveLength(1);
  expect(inp(text, "JUNCTIONS").some(j => j.id === terminal)).toBe(true);
  expect(inp(text, "STATUS")).toContainEqual(expect.objectContaining({from: "CLOSED", label: items[1]!.name}));
});

it("joins off-page connectors within each use, including a connector marked as a parent port", () => {
  const connector = (id: string, x: number) => ({id, type: "off-page-connector", connectorName: "Feed",
    name: id, angle: 0 as const, at: [x, 0] as Vec});
  const child = {...skid, doc: {...skid.doc, parts: [...skid.doc.parts, connector("a", 0),
    {...connector("b", -100), parentPort: {id: "entry", name: "Entry"}}],
    lines: skid.doc.lines.map(l => l.id === "in" ? {...l, from: port("a", "port")} : l)}};
  const parent = row(child, 2);
  const file = {...parent, doc: {...parent.doc, parts: [...parent.doc.parts, connector("root", -500)],
    lines: [parent.doc.lines[0]!, pipe("other", port("root", "port"), {point: [-700, 0]})]}};
  expect(fluidSystems(file).map(s => s.id)).toEqual(["feed", "other", "u1/in"]);
  const {text} = exportDrawing(file, "epanet", {system: "feed"});
  const pipes = inp(text, "PIPES");
  expect(pipes.find(l => l.label === "feed")!.to).toBe(pipes.find(l => l.label === "u0/in")!.from);
  expect(inp(text, "PUMPS").map(l => l.label)).toEqual(["Skid 0 / Pump"]);
  const {items} = plantGraph(file, "s1");
  for (const id of ["u0", "u1"]) {
    const partners = items.filter(i => i.kind === "connector" && i.fields.sourceId!.startsWith(id + "/"));
    expect(partners.map(p => p.partners)).toEqual([[partners[1]!.id], [partners[0]!.id]]);
  }
  expect(items.find(i => i.fields.sourceId === "root")!.partners).toEqual([]);
});

it.each(["epanet", "dexpi", "proteus"] as const)("exports 300 parts in 20 uses to %s in under 300 ms", format => {
  const parts = Array.from({length: 15}, (_, i) => ({...skid.doc.parts[1]!, id: "v" + i, name: "Valve " + i, at: [100 * i, 0] as Vec}));
  const lines = [pipe("in", boundary(-100, "entry"), port("v0", "a")),
    ...parts.slice(1).map((p, i) => pipe("link" + i, port("v" + i, "b"), port(p.id, "a"))),
    pipe("out", port("v14", "b"), boundary(1500, "exit"))];
  const file = row({...skid, doc: {parts, lines, junctions: []}, states: skid.states.map(s => ({...s, set: {}}))}, 20);
  const start = performance.now(), result = exportDrawing(file, format), elapsed = performance.now() - start;
  expect(result.text).toContain("Skid 19 / Valve 14");
  expect(elapsed).toBeLessThan(300);
  console.info(format, elapsed.toFixed(1), "ms");
});
