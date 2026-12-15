import { expect, it } from "vitest";
import example from "../examples/library-parts.fluid.json?raw";
import { makeUse, uses } from "../src/core/child";
import { expanded } from "../src/core/child-path";
import { idSource } from "../src/core/edit";
import { exportDrawing } from "../src/core/export";
import { symbolGraphics } from "../src/core/export/graphics";
import { newSchematic, read, write } from "../src/core/file";
import { ANGLES, partPorts, rotate } from "../src/core/geometry";
import { childLink, type Vec } from "../src/core/model";
import { openPorts, setFluid } from "../src/core/names";
import { closedBoundary } from "../src/core/outlet";
import { partType } from "../src/core/parts";
import { problems } from "../src/core/problems";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { palette, renderSvg } from "../src/core/svg";
import { newPart } from "../src/editor/drag-parts";
import { SymbolTools } from "../src/editor/symbol-tool-actions";
import { findTypes } from "../src/editor/library";
import { renamePort, saveDraft, startDraft } from "../src/editor/symbol-type-actions";
import { add, connect, edited, load } from "./access-fixtures";

const skid = load(example), valve = "three-way-ball-valve";
const positions = partType(valve).positions!;

it.each([
  ["aodd-pump",["diaphragm","AODD","air pump","Wilden","double diaphragm"]],
  [valve,["three-way","TV"]],
  ["water-softener",["resin","twin tank","SF"]],
  ["orifice",["restriction","bleed","flow restrictor"]],
  ["muffler",["silencer","vent","exhaust","bleed"]],
] as const)("finds %s and keeps its ports on the grid after every turn and reflection", (id, words) => {
  for (const word of words) expect(findTypes(word).flatMap(g => g.types.map(t => t.type))).toContain(id);
  for (const mirrored of [false,true]) for (const angle of ANGLES) {
    const map = ([x,y]: Vec) => rotate([mirrored ? 0-x : x,y],angle);
    const p = {id:"p",type:id,number:1,at:[0,0] as Vec,angle,mirrored};
    expect(partPorts(p,skid.doc)).toEqual(partType(id).ports.map(port => ({
      name:port.name,at:map(port.at),direction:map(port.direction),
    })));
  }
});

it("tees a muffler onto an air pipe and ends its branch", () => {
  const file = edited([add("tank",-120,-20),add("tank",120,-20),connect("p1","right","p2","left"),
    {op:"set_line",line:"l1",fluid:"air"}]);
  const drag = newPart({doc:file.doc,ids:idSource({part:2,line:1,state:1}),view:{scale:1}},"muffler");
  const doc = drag.plan([10,0],false).commit();
  expect(doc.junctions.map(j => j.at)).toEqual([[0,0]]);
  expect(doc.lines).toHaveLength(3);
  expect(doc.lines.some(l => "part" in l.from && l.from.part === "p3" && l.from.port === "in")).toBe(true);
  expect(problems({...file,doc})).toEqual([]);
});

it("keeps drive air separate from water and warns when the drive line is missing", () => {
  const changed = setFluid(skid.doc,"l24","water",skid.states[1]!.set);
  expect(changed.changed).toBe(4);
  const liquid = setFluid(skid.doc,"l25","air");
  expect(liquid.changed).toBe(2);
  expect(liquid.doc.lines.filter((line,i) => line.fluid !== skid.doc.lines[i]!.fluid).map(l => l.id)).toEqual(["l25","l26"]);
  expect(problems(skid)).toEqual([]);
  const open = edited([{op:"delete",id:"l24"}],skid);
  expect(problems(open)).toContainEqual(expect.objectContaining({kind:"open-port",message:expect.stringContaining("Air inlet")}));
  for (const state of skid.states) {
    const {text} = exportDrawing(skid,"epanet",{state:state.id,system:"l25"});
    expect(section(text,"PUMPS")).toHaveLength(1);
    expect(section(text,"STATUS")[0]![1]).toBe(state === skid.states[0] ? "OPEN" : "CLOSED");
    expect(section(text,"PIPES")).toHaveLength(2);
  }
});

function section(text: string, name: string) {
  return text.split("["+name+"]\n")[1]!.split("\n\n")[0]!.trim().split("\n")
    .filter(Boolean).map(row => row.split(";")[0]!.trim().split(/\s+/));
}

it.each(["a","b"])("traces a pump feeding leg %s in both positions", leg => {
  for (const pump of ["pump","aodd-pump"]) {
    const file = edited([add(pump,0),add(valve,120),add("tank",120,140),connect("p1","out","p2",leg),
      connect("p2","common","p3","top"),{op:"add_state",name:"Switched"},{op:"set_position",part:"p2",state:"s2",position:"b"}]);
    for (const state of file.states) {
      const blocked = leg !== state.set.p2;
      expect(closedBoundary(file,file.doc.parts[0]!,state.id).map(p => p.id)).toEqual(blocked ? ["p2"] : []);
      const finding = problems(file).find(p => p.kind === "blocked-outlet" && p.state === state.id);
      expect(!!finding).toBe(blocked);
      if (finding && pump === "aodd-pump") expect(finding.message).toContain("stalls safely");
    }
  }
});

it("exports a throttle valve for each leg with the selected status and colors", () => {
  const file = edited([add(valve,0),...["a","b","common"].map((port,i) => ({
    op:"connect",from:{part:"p1",port},to:{point:[100*i,100]},fluid:"water"})),
    {op:"add_state",name:"Switch"},{op:"set_position",part:"p1",state:"s2",position:"b"}]);
  for (const state of file.states) {
    const a = state.set.p1 === "a", {text} = exportDrawing(file,"epanet",{state:state.id});
    const valves = section(text,"VALVES"), pipes = section(text,"PIPES");
    expect(valves.map(row => [row[1],row[2],row[4]])).toEqual([
      [pipes[0]![1],pipes[2]![1],"TCV"],[pipes[1]![1],pipes[2]![1],"TCV"]]);
    expect(section(text,"STATUS")).toEqual([[valves[0]![0],a ? "OPEN" : "CLOSED"],[valves[1]![0],a ? "CLOSED" : "OPEN"]]);
    for (const theme of ["light","dark"] as const) {
      const svg = renderSvg(file,state.id,theme), color = palette(theme);
      const fills = [a ? "go" : "stop",a ? "stop" : "go","go"].map(role => color(role+"-fill"));
      expect([...svg.matchAll(/<polygon[^>]* fill="([^"]+)"/g)].map(match => match[1]).slice(-3)).toEqual(fills);
      expect(svg).toContain('points="'+(a ? "-14" : "14")+',0 0,0 0,14"');
      if (theme === "light") {
        const graphics = symbolGraphics(file,file.doc.parts[0]!,state.id);
        expect(graphics.slice(2,5).map(g => "fill" in g && g.fill)).toEqual(fills);
      }
    }
  }
});

it("copies the selected ports with their connections in each position", () => {
  const draft = startDraft(newSchematic(),"copy",valve), edit = new SymbolTools(draft);
  edit.picked = {ports:[0,1,2],shapes:[]};
  edit.copy();
  edit.paste();
  const [a,b,common] = edit.type.ports.slice(3).map(p => p.name);
  expect(edit.type.positions?.map(p => p.paths)).toEqual([
    [["a","common"],[a,common]], [["b","common"],[b,common]]]);
  edit.remove();
  expect(edit.type.positions).toEqual(positions);
});

it("keeps the edited valve paths and fills in an own type, revision and child", () => {
  const empty = newSchematic(), edit = startDraft(empty,"symbol",valve);
  const shapes = [...edit.initial.shapes,{kind:"circle",centre:[0,-22],radius:2,fill:"go",fillIn:{b:"stop"}} as const];
  const base = load(write({...empty,...saveDraft(empty,edit,{...edit.initial,shapes}).drawing}));
  const draft = startDraft(base,"copy",valve);
  const copy = renamePort(draft.initial,0,"feed");
  const saved = saveDraft(base,draft,copy).drawing;
  const issued = saveRevision(edited([add(copy.id,0)],{...base,...saved}));
  const parent = newSchematic(), use = makeUse(parent,issued,"1","skid",[0,0]);
  const reopened = load(write({...parent,doc:{...parent.doc,parts:[use]}}));
  const child = uses(reopened)[0]![childLink].copy;
  for (const file of [revisionCopy(load(write(issued)),"1"),child]) {
    const type = partType(copy.id,file.doc);
    expect(type.positions).toEqual([{...positions[0],paths:[["feed","common"]]},positions[1]]);
    expect(type.symbols.custom.shapes).toEqual(shapes);
    expect(openPorts(type,"a","common")).toEqual(["feed","common"]);
  }
  const graph = expanded(reopened.doc,"s1");
  const nested = partType(graph.doc.parts[0]!,graph.doc);
  expect(openPorts(nested,"b","common")).toEqual(["b","common"]);
  for (const [paths,message] of [[[["missing"]],"Use a port"],[[["b"],["common","b"]],"occurs twice"]] as const) {
    const invalid = {...copy,positions:[{...positions[0],paths}]};
    const result = read(JSON.stringify({format:"fluiddraw",version:1,library:{types:[invalid]},parts:[],lines:[]}));
    expect(result.ok ? [] : result.problems).toContainEqual(expect.stringContaining(message));
  }
});

it.each([["a","out",true],["b","out",true],["a","in",false]] as const)("looks past leg %s of the three-way valve for a check valve with its %s toward the pump", (leg, port, warns) => {
  const other = port === "out" ? "in" : "out";
  const file = edited([add("pump",0),add(valve,120),add("check-valve",240),add("tank",400),
    connect("p1","out","p2","common"),connect("p2",leg,"p3",port),connect("p3",other,"p4","left")]);
  expect(problems(file).some(p => p.kind === "reversed-check")).toBe(warns);
});
