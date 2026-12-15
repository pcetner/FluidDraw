import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DOMParser } from "@xmldom/xmldom";
import { expect, it, vi } from "vitest";
import { exportDrawing, fluidSystems, type Format } from "../src/core/export";
import { classifications } from "../src/core/export/plant";
import { channels, light } from "../src/core/export/graphics";
import { newSchematic, type Schematic } from "../src/core/file";
import { partTypes } from "../src/core/parts";
import { edited, load } from "./access-fixtures";
import skidOps from "../examples/filter-skid.operations.json";

const examples = Object.entries(import.meta.glob<string>(
  ["../examples/*.fluid.json", "!../examples/water-system.fluid.json"], {query: "?raw", eager: true, import: "default"}
)).map(([name, raw]) => [name, load(raw)] as const);
const drawings = [...examples, ["filter-skid.operations.json", edited(skidOps)] as const];
const formats = ["dexpi", "proteus", "epanet"] as const;
const parser = new DOMParser({onError: (_level, message) => { throw new Error(message); }});

it("preserves the export bytes of every childless example in every state", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  vi.stubGlobal("crypto", {getRandomValues: (array: Uint32Array) => array.fill(1)});
  try {
    const hashes: Record<string, string> = {};
    for (const [name, file] of examples) {
      if (file.doc.parts.some(p => p.type === "@schematic")) continue;
      const hash = createHash("sha256");
      for (const state of file.states) for (const format of formats) {
        const systems = format === "epanet" ? fluidSystems(file).filter(s => s.water).map(s => s.id) : [undefined];
        for (const system of systems) hash.update(exportDrawing(file, format, {state: state.id, system}).text);
      }
      hashes[name.split("/").at(-1)!] = hash.digest("hex");
    }
    expect(hashes).toMatchInlineSnapshot(`
      {
        "cooling-loop.fluid.json": "bffefeb44831b0d449e914521b13c2d9612c726ed9ebb54e58007b642d6eb3d8",
        "drain-mode.fluid.json": "eb724562d0a7f08fc4b72bb069893e9768b4e900bc965a538db3b39f9d6dabf5",
        "filter-skid.fluid.json": "bf556928b0d8d4d3d6909f2f6d027fe8385e8546dad9c81127808cc1e1256f96",
        "heat-exchanger.fluid.json": "e050bc7afdbf845efc132b3d248e965a9ea76d906c4f9ac05d6ea237d5a1ce2a",
        "library-parts.fluid.json": "6dfeb598af69405bf663ff126551dd3b3deb3ed164ba72761d2f0f159d3ca297",
        "tank-levels.fluid.json": "2fc2626c819026f3ec2816865ba4b49e1e8279f4b81bc1f3d9c331871bd77f04",
      }
    `);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

function checkXml(text: string, format: "dexpi" | "proteus") {
  const doc = parser.parseFromString(text, "application/xml");
  expect(doc.documentElement!.tagName).toBe(format === "dexpi" ? "Model" : "PlantModel");
  const elements = Array.from(doc.getElementsByTagName("*"));
  const ids = new Map<string, typeof elements[number]>();
  for (const el of elements) {
    const id = el.getAttribute("id") ?? el.getAttribute("ID");
    if (id === null) continue;
    expect(id).toMatch(/^[A-Za-z_]\w*$/);
    expect(ids.has(id), id).toBe(false);
    ids.set(id, el);
  }
  for (const el of elements) {
    const refs = el.getAttribute("objects");
    if (refs) for (const ref of refs.split(/\s+/)) expect(ids.has(ref.slice(1)) && ref.startsWith("#"), ref).toBe(true);
    for (const field of ["From", "To", "Item"]) {
      const id = el.getAttribute(field + "ID");
      if (!id) continue;
      const target = ids.get(id);
      expect(target, id).toBeDefined();
      if (el.hasAttribute(field + "Node")) {
        const index = Number(el.getAttribute(field + "Node"));
        expect(target!.getElementsByTagName("Node")[index]?.getAttribute("Type")).toBe("process");
      }
    }
  }
  if (format === "proteus") {
    const shapes = elements.filter(e => e.parentNode?.nodeName === "ShapeCatalogue");
    const names = shapes.map(e => e.getAttribute("ComponentName"));
    expect(new Set(names).size).toBe(names.length);
    for (const e of elements) if (e.hasAttribute("ComponentName")) expect(names).toContain(e.getAttribute("ComponentName"));
  }
}

function sections(text: string) {
  const sections = new Map<string, string[][]>();
  let section: string[][] | undefined;
  for (const line of text.split("\n")) {
    const data = line.split(";")[0]!.trim();
    if (!data) continue;
    if (/^\[\w+\]$/.test(data)) {
      expect(sections.has(data)).toBe(false);
      section = [];
      sections.set(data, section);
    } else {
      expect(section).toBeDefined();
      section!.push(data.split(/\s+/));
    }
  }
  return sections;
}

function checkInp(text: string) {
  const parts = sections(text), ids = new Set<string>(), nodes = new Set<string>(), links = new Set<string>();
  for (const name of ["TITLE", "JUNCTIONS", "TANKS", "PIPES", "PUMPS", "VALVES", "STATUS", "CURVES", "COORDINATES", "OPTIONS", "END"]) {
    expect(parts.has("[" + name + "]"), name).toBe(true);
  }
  for (const key of ["JUNCTIONS", "TANKS", "PIPES", "PUMPS", "VALVES", "CURVES"]) {
    for (const [id, a, b, ...rest] of parts.get("[" + key + "]")!) {
      expect(id).toMatch(/^[A-Za-z0-9_]{1,31}$/);
      expect(ids.has(id!)).toBe(false);
      ids.add(id!);
      if (key === "JUNCTIONS" || key === "TANKS") nodes.add(id!);
      else if (key !== "CURVES") {
        links.add(id!);
        expect(nodes.has(a!) && nodes.has(b!) && a !== b).toBe(true);
        if (key === "PUMPS") expect(parts.get("[CURVES]")!.some(row => row[0] === rest[1])).toBe(true);
      }
    }
  }
  for (const [id, status] of parts.get("[STATUS]")!) {
    expect(links.has(id!)).toBe(true);
    expect(["OPEN", "CLOSED"]).toContain(status);
  }
  for (const [id] of parts.get("[COORDINATES]")!) expect(nodes.has(id!)).toBe(true);
  for (const [id] of parts.get("[VERTICES]")!) expect(links.has(id!)).toBe(true);
  return parts;
}

for (const [name, file] of drawings) {
  for (const format of formats) it("exports " + name + " to " + format, () => {
    if (format !== "epanet") return checkXml(exportDrawing(file, format).text, format);
    for (const system of fluidSystems(file).filter(s => s.water)) {
      for (const state of file.states) checkInp(exportDrawing(file, format, {state: state.name, system: system.id}).text);
    }
  });
}

for (const [format, schema] of [["dexpi", process.env.DEXPI_XSD], ["proteus", process.env.PROTEUS_XSD]] as const) {
  it.skipIf(!schema || !existsSync(schema))("validates every example with the local " + format + " schema", () => {
    const script = 'import json,sys\nfrom lxml import etree as E\nschema=E.XMLSchema(E.parse(sys.argv[1]))\nfor text in json.load(sys.stdin): schema.assertValid(E.fromstring(text.encode("utf-8")))';
    const docs = drawings.map(([, f]) => exportDrawing(f, format).text);
    const p = spawnSync(process.env.PYTHON ?? "python", ["-X", "utf8", "-c", script, schema!], {input: JSON.stringify(docs), encoding: "utf8"});
    expect(p.status, p.stderr || p.error?.message).toBe(0);
  });
}

function catalog(count: number): Schematic {
  const file = newSchematic(), parts = Array.from({length: count}, (_, i) => ({
    id: "part-" + i, type: partTypes[i % partTypes.length]!.type, number: i + 1, at: [i * 100, 0] as const, angle: 0 as const,
    ...(i === 0 ? {name: 'P<&"\'😀'} : {}),
  }));
  const lines = parts.map((p, i) => ({id: "line-" + i,
    from: {part: p.id, port: partTypes[i % partTypes.length]!.ports[0]!.name}, to: {junction: "junction"}, bends: [], fluid: "water"}));
  return {...file, doc: {parts, lines, junctions: [{id: "junction", at: [0, 150]}]}};
}

it("maps each built-in and preserves escaped names, types and part values", () => {
  const file = catalog(partTypes.length);
  expect(Object.keys(classifications).sort()).toEqual(partTypes.map(t => t.type).sort());
  for (const format of ["dexpi", "proteus"] as const) {
    const result = exportDrawing(file, format);
    checkXml(result.text, format);
    for (const type of partTypes) expect(result.text).toContain(classifications[type.type]!.cls);
    expect(result.text).toContain("&lt;&amp;&quot;&apos;😀");
    expect(result.notes.some(n => n.includes("hose reel") && n.endsWith("as a general item."))).toBe(true);
    expect(result.notes.every(n => !n.includes("flexible hose"))).toBe(true);
  }
  checkInp(exportDrawing(file, "epanet").text);
});

it("exports a self-regulating valve from in to out in either unit system", () => {
  const file = load(JSON.stringify({format:"fluiddraw",version:1,parts:[
    {id:"v",type:"pressure-reducing-valve",at:[0,0],mirrored:true,angle:90}],lines:[
    {id:"down",from:{point:[0,-100]},to:{part:"v",port:"out"},fluid:"water"},
    {id:"up",from:{part:"v",port:"in"},to:{point:[0,100]},fluid:"water"},
  ]}));
  expect(exportDrawing(file, "dexpi").text).toContain('type="Plant/Piping.OperatedValve"');
  for (const [units, setting] of [["US", "1 psi"], ["metric", "1 m of head"]] as const) {
    const {text, notes} = exportDrawing(file, "epanet", {units});
    const data = checkInp(text), pipes = data.get("[PIPES]")!;
    const [valve] = data.get("[VALVES]")!;
    expect(valve!.slice(1)).toEqual([pipes[1]![1], pipes[0]![2], units === "US" ? "1" : "25", "PRV", "1", "0"]);
    expect(data.get("[STATUS]")).toEqual([]);
    expect(notes).toContain("WPRV-001 uses a placeholder outlet pressure of " + setting + " and zero minor loss.");
  }
});

it("writes part details and marked line values into both XML forms", () => {
  const file = drawings.find(([n]) => n.includes("drain-mode"))![1];
  for (const format of ["dexpi", "proteus"] as const) {
    const {text} = exportDrawing(file, format);
    for (const fragment of ["Sample valve 25", "16 bar g", "Stainless steel 316", "1 in", "150 psig [design]", "142 psig [measured]", "Water"]) expect(text).toContain(fragment);
  }
});

it("preserves valve state fills and the filter's dashed outline in both diagrams", () => {
  const base = newSchematic(), file = {...base, doc: {...base.doc, parts: [
    {id: "v", type: "ball-valve", at: [0, 0] as const, angle: 0 as const},
    {id: "f", type: "filter", at: [100, 0] as const, angle: 0 as const},
  ]}, states: [...base.states, {id: "shut", name: "Shut", set: {v: "closed"}}]};
  for (const [state, role] of [[base.states[0]!.id, "go"], ["shut", "stop"]] as const) {
    const rgb = channels(light(role + "-fill"));
    const current = exportDrawing(file, "dexpi", {state}).text;
    expect(current).toContain('type="Core/Diagram.Polygon"');
    expect(current).toContain("Core/Diagram.DashStyle.Dash");
    expect(current).toContain(["R", "G", "B"].map((p, i) => '<Data property="' + p + '"><Integer>' + rgb[i] + '</Integer></Data>').join(""));
    const older = exportDrawing(file, "proteus", {state}).text;
    expect(older).toContain('Filled="Solid"');
    expect(older).toContain('LineType="Dash"');
    expect(older).toContain(["R", "G", "B"].map((p, i) => p + '="' + rgb[i]! / 255 + '"').join(" "));
  }
});

it("converts fractions and compound lengths without losing precision and marks each missing value", () => {
  const f = catalog(2), line = f.doc.lines[0]!;
  const file = {...f, doc: {...f.doc, lines: [{...line, length: [{value: `2' 6"`, marks: []}], size: [{value: '1/2 in', marks: []}]}, f.doc.lines[1]!]}};
  for (const [units, length, diameter, flow] of [["metric", "0.762", "12.7", "LPS"], ["US", "2.5", "0.5", "GPM"]] as const) {
    const {text, notes} = exportDrawing(file, "epanet", {units});
    const data = checkInp(text);
    expect(data.get("[PIPES]")![0]!.slice(3, 5)).toEqual([length, diameter]);
    expect(data.get("[OPTIONS]")).toContainEqual(["UNITS", flow]);
    expect(notes.join("\n")).toContain("1 pipe has no length");
    expect(text).toMatch(/; line-1 \| placeholder length .*placeholder diameter/);
    for (const what of ["roughness", "elevation", "pump curve"]) {
      expect(text).toContain("placeholder " + what);
      expect(notes.some(n => n.includes(what))).toBe(true);
    }
  }
  expect(exportDrawing(file, "epanet").text).toContain("UNITS GPM");
});

it("exports the selected state including inherited positions and rejects an unknown state", () => {
  const file = drawings.find(([n]) => n.includes("filter-skid"))![1];
  const status = (name: string) => exportDrawing(file, "epanet", {state: name}).text.split("[STATUS]\n")[1]!.split("\n\n")[0]!;
  expect(status("Shutdown")).toMatch(/CLOSED ; Pump/);
  expect(status("Default State")).toMatch(/OPEN ; Pump/);
  expect(status("Filter change")).toContain("CLOSED");
  expect(() => status("wrong")).toThrow(/no state/);
});

it("requires a choice between separate water networks and reports excluded fluids", () => {
  const f = catalog(2), lines = f.doc.lines.map((l,i) => ({...l, to: {point: [i * 100, 80] as const}}));
  const file = {...f, doc: {...f.doc, lines: [...lines, {...lines[1]!, id: "air-line", fluid: "air"}]}};
  expect(() => exportDrawing(file, "epanet")).toThrow(/line-0.*line-1/);
  expect(() => exportDrawing(file, "epanet", {system: "air-line"})).toThrow(/cannot simulate Compressed air/);
  const {notes, text} = exportDrawing(file, "epanet", {system: lines[0]!.id});
  expect(notes.join("\n")).toContain("leaves out Compressed air");
  expect(checkInp(text).get("[TANKS]")).toHaveLength(0);
  expect(() => exportDrawing({...file, doc: {...file.doc, lines: [file.doc.lines[2]!]}}, "epanet")).toThrow(/needs water lines/);
});

it("links named off-page connectors across the page in all formats", () => {
  const f = newSchematic(), parts = [1, 2].map(i => ({id: "p" + i, type: "off-page-connector", connectorName: "West & East",
    angle: 0 as const, at: [100 * i,0] as const}));
  const lines = parts.map((p, i) => ({id: "l" + i, from: {part: p.id, port: "port"}, to: {point: [p.at[0], 50] as const}, bends: [], fluid: "water"}));
  const file = {...f, doc: {...f.doc, parts, lines}};
  expect(fluidSystems(file)).toHaveLength(1);
  expect(exportDrawing(file, "dexpi").text).toContain('property="ReferencedConnector"');
  expect(exportDrawing(file, "proteus").text).toContain('Type="refers to"');
  const pipes = checkInp(exportDrawing(file, "epanet").text).get("[PIPES]")!;
  expect(pipes[0]![1]).toBe(pipes[1]![1]);
  expect(pipes[0]![2]).not.toBe(pipes[1]![2]);
});

it("keeps independent paths through a custom part separate even when both carry water", () => {
  const example = drawings.find(([n]) => n.includes("heat-exchanger"))![1];
  const file = {...example, doc: {...example.doc, lines: example.doc.lines.map(l => ({...l, fluid: "water"}))}};
  const groups = fluidSystems(file);
  expect(groups.map(s => s.lines.length).sort()).toEqual([2, 3]);
  for (const system of groups) checkInp(exportDrawing(file, "epanet", {system: system.id}).text);
  expect(exportDrawing(file, "dexpi").notes).toContainEqual(expect.stringMatching(/heat exchanger .*general item/i));
});

it("keeps long source names and nominal sizes out of EPANET identifiers", () => {
  const base = catalog(2), longId = "x".repeat(64), label = "水".repeat(32) + ' <&;"';
  const p = {...base.doc.parts[0]!, name: label, id: longId};
  const line = {...base.doc.lines[0]!, id: "y".repeat(64), from: {part: p.id, port: "out"}, size: [{value: "NPS 1/2", marks: []}]};
  const file = {...base, title: "水".repeat(160), doc: {...base.doc, parts: [p, base.doc.parts[1]!], lines: [line, base.doc.lines[1]!]}};
  const {text, notes} = exportDrawing(file, "epanet", {units: "metric"});
  expect(checkInp(text).get("[PIPES]")![0]![4]).toBe("12.7");
  expect(notes.some(n => n.includes("nominal size NPS 1/2"))).toBe(true);
  expect(text.split("\n").every(l => new TextEncoder().encode(l).length <= 255)).toBe(true);
  expect(text).toContain(label);
});

it.each(formats)("exports 300 connected parts to %s in under one second", (format: Format) => {
  const file = catalog(300), start = performance.now();
  const result = exportDrawing(file, format);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(result.text.length).toBeGreaterThan(10000);
});

