import { expect, it } from "vitest";
import example from "../examples/library-parts.fluid.json?raw";
import { setNormal } from "../src/core/edit";
import { exportDrawing } from "../src/core/export";
import { write } from "../src/core/file";
import { partPorts } from "../src/core/geometry";
import { setFluid } from "../src/core/names";
import { partType } from "../src/core/parts";
import { problems } from "../src/core/problems";
import { add, connect, edited, load } from "./access-fixtures";

const water = load(example);

it("shares fluid with both gauges and allows either tap to stay open", () => {
  const filter = water.doc.parts.find(p => p.type === "last-chance-filter")!;
  const attached = water.doc.lines.filter(l => [l.from,l.to].some(e => "part" in e && e.part === filter.id));
  expect(attached).toHaveLength(4);
  const {doc} = setFluid(water.doc,"l19","air");
  expect(attached.map(l => doc.lines.find(other => other.id === l.id)?.fluid)).toEqual(Array(4).fill("air"));
  const bare = edited([{op:"delete",id:"p21"},{op:"delete",id:"p22"},{op:"delete",id:"l19"},{op:"delete",id:"l20"}],water);
  expect(problems(bare)).toEqual([]);
  const open = edited([{op:"delete",id:"l13"}],bare);
  expect(problems(open).filter(p => p.kind === "open-port" && p.items.some(i => i.id === filter.id)))
    .toMatchObject([{message:expect.stringContaining("Port in ")}]);
  const turned = edited([{op:"turn_part",part:filter.id,by:90},{op:"configure_part",part:filter.id,mirrored:true}],water);
  const saved = load(write(turned));
  expect(saved.doc).toEqual(turned.doc);
  expect(partPorts(saved.doc.parts.find(p => p.id === filter.id)!,saved.doc).map(p => p.at))
    .toEqual([[630,30],[630,-30],[640,20],[640,-20]]);
});

it("keeps the automated valve's port spacing, normal position and selected state after reopening", () => {
  const valve = partType("automated-ball-valve");
  expect(valve.positions).toEqual(partType("ball-valve").positions);
  for (const normal of ["open","closed"]) for (const symbolSize of ["normal","small","smallest"]) {
    const placed = edited([{...add(valve.type,0),symbolSize},{op:"turn_part",part:"p1",by:90},
      {op:"configure_part",part:"p1",mirrored:true},{op:"set_position",state:"s1",part:"p1",position:"closed"}]);
    const saved = load(write({...placed,doc:setNormal(placed.doc,["p1"],normal)}));
    const p = saved.doc.parts[0]!;
    expect(p).toMatchObject({angle:90,mirrored:true,normal,symbolSize});
    expect(saved.states[0]!.set.p1).toBe("closed");
    expect(partPorts(p,saved.doc).map(port => port.at)).toEqual([[0,20],[0,-20]]);
    const scale = symbolSize === "smallest" ? 0.45 : symbolSize === "small" ? 0.7 : 1;
    expect(partType(p,saved.doc).symbols.custom.shapes).toContainEqual(
      expect.objectContaining({kind:"circle",radius:5*scale}));
  }
});

it("finds a closed automated valve downstream of a strainer with unused gauge ports", () => {
  const file = edited([add("pump",0),add("last-chance-filter",100),add("automated-ball-valve",200),
    connect("p1","out","p2","in"),connect("p2","out","p3","a"),{op:"add_state",name:"Shut"},
    {op:"set_position",state:"s2",part:"p3",position:"closed"}]);
  expect(problems(file).filter(p => p.kind === "blocked-outlet").map(p => p.state)).toEqual(["s2"]);
});

function rows(text: string, section: string) {
  const body = text.split("["+section+"]")[1]!.split("[")[0]!;
  return body.split("\n").map(line => line.split(";")[0]!.trim()).filter(Boolean).map(line => line.split(/\s+/));
}

it("exports all four strainer ports to one junction and the automated ball valve in each position", () => {
  const file = load(JSON.stringify({format:"fluiddraw", version:1, parts:[
    {id:"f",type:"last-chance-filter",at:[0,0]}, {id:"v",type:"automated-ball-valve",at:[100,0]}],
    lines:[
      {id:"feed",from:{point:[-100,0]},to:{part:"f",port:"in"}},
      {id:"run",from:{part:"f",port:"out"},to:{part:"v",port:"a"}},
      {id:"before",from:{part:"f",port:"inlet gauge"},to:{point:[-20,-80]}},
      {id:"after",from:{part:"f",port:"outlet gauge"},to:{point:[20,-80]}},
      {id:"delivery",from:{part:"v",port:"b"},to:{point:[200,0]}},
    ].map(l => ({...l,fluid:"water"})),
    states:[{id:"run",name:"Run",set:{v:"open"}},{id:"shut",name:"Shut",set:{v:"closed"}}]}));
  const current = exportDrawing(file,"dexpi").text, older = exportDrawing(file,"proteus").text;
  for (const cls of ["Strainer","BallValve"]) {
    expect(current).toContain('type="Plant/Piping.'+cls+'"');
    expect(older).toContain('ComponentClass="'+cls+'"');
  }
  expect(older).toContain('ComponentClassURI="http://data.posccaesar.org/rdl/RDS422504"');
  for (const [state,status] of [["Run","OPEN"],["Shut","CLOSED"]] as const) {
    const {text,notes} = exportDrawing(file,"epanet",{state});
    const pipes = rows(text,"PIPES"), valves = rows(text,"VALVES");
    expect(pipes).toHaveLength(5);
    const node = pipes[0]![2];
    expect(pipes.slice(1,4).map(row => row[1])).toEqual([node,node,node]);
    expect(valves).toHaveLength(1);
    expect(valves[0]!.slice(1,5)).toEqual([pipes[1]![2],pipes[4]![1],"1","TCV"]);
    expect(rows(text,"STATUS")).toEqual([[valves[0]![0],status]]);
    expect(notes).toContain("The file joins the ports of WLCF-001 without flow resistance.");
  }
});
