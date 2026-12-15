import { expect, it, vi } from "vitest";
import { changeRows } from "../src/core/change-text";
import { describe } from "../src/core/describe";
import { diff, diffText } from "../src/core/diff";
import { exportPdf } from "../src/core/export/pdf";
import { checkedWrite, read, write, type Schematic } from "../src/core/file";
import { flowOf } from "../src/core/flow";
import { flowLabels } from "../src/core/flow-labels";
import { flowRates } from "../src/core/flow-rates";
import { rectsOverlap } from "../src/core/geometry";
import { operations } from "../src/core/operations";
import { problems } from "../src/core/problems";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { compareFlowRates, duplicateState, flowRateOf, restoreState, setFlowRate } from "../src/core/states";
import { renderSvg } from "../src/core/svg";
import { litresPerSecond } from "../src/core/units";
import { App } from "../src/editor/app";
import { duplicateSection } from "../src/editor/clipboard";
import { flowMessage, pageRates } from "../src/editor/flow-actions";
import { cross, edited, load, port } from "./access-fixtures";

const supply = {point:[0,0],use:"supply"}, drain = {point:[500,0],use:"drain"};
const valve = {id:"v",type:"ball-valve",at:[150,0],name:"WV-403"};
const data = {format:"fluiddraw",version:1,parts:[valve,{id:"f",type:"filter",at:[320,0]}],
  lines:[{id:"a",from:supply,to:port("v","a")},{id:"b",from:port("f","in"),to:port("v","b")},
    {id:"c",from:port("f","out"),to:drain}],
  states:[{id:"run",name:"Wash Narrow",set:{v:"open"},flows:{c:"20 gpm"}},
    {id:"rinse",name:"Rinse",set:{}},{id:"off",name:"Off",set:{v:"closed"}}]};
const file = load(JSON.stringify(data));
const rates = (f:Schematic,id="run") => flowRates(f,id,flowOf(f,id));
const op = {op:"set_flow_rate",line:"c",state:"Rinse",rate:"5 L/min"};

it("reads and writes positive rates in stable order and refuses invalid entries",() => {
  const both = edited([{...op,state:"run",line:"a"}],file);
  expect(write(both)).toContain('"flows": {"a": "5 L/min", "c": "20 gpm"}');
  expect(load(write(both)).states).toEqual(both.states);
  expect(checkedWrite(both).ok).toBe(true);
  for (const flows of [null,[],{c:1},{c:"20"},{c:"3 gal"},{c:"0 gpm"},{c:"-5 L/s"},{v:"20 gpm"},{absent:"1 L/s"}]) {
    const result = read(JSON.stringify({...data,states:[{...data.states[0],flows}]}));
    expect(result.ok).toBe(false);
  }
  for (const rate of ["0 gpm","-1 gpm"]) {
    const r = operations(file,[{...op,rate}]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("Use a flow rate greater than zero.");
  }
});

it("inherits, overrides, duplicates and clears a rate without changing its source",() => {
  const next = edited([op],file);
  expect(flowRateOf(file.states,"rinse","c")).toBe("20 gpm");
  expect(compareFlowRates(next.states,"run","rinse")).toEqual([{line:"c",from:"20 gpm",to:"5 L/min"}]);
  const copy = duplicateState(next.states,"rinse","new","Copy");
  expect(flowRateOf(copy,"new","c")).toBe("5 L/min");
  expect(flowRateOf(setFlowRate(copy,"new","c",undefined),"new","c")).toBe("20 gpm");
  expect(edited([{...op,rate:null}],next).states).toEqual(file.states);
  expect(operations(file,[{...op,line:"missing"}]).ok).toBe(false);
});

it("keeps the original line's entry on a split and prunes deleted pipes in all states",() => {
  const next = edited([op,{op:"add_part",type:"pressure-gauge",from:{line:"c",at:[420,0]},side:"above"}],file);
  expect(next.doc.lines.length).toBeGreaterThan(file.doc.lines.length);
  expect(next.states.map(s => s.flows)).toEqual([{c:"20 gpm"},{c:"5 L/min"},undefined]);
  const removed = edited([{op:"delete",id:"c"}],next);
  expect(removed.states.every(s => !s.flows)).toBe(true);
  expect(restoreState([removed.states[0]!],next.states[1]!,1,removed.doc.parts,removed.doc)[1]?.flows).toBeUndefined();
});

it("copies the entries to the new pipes in a duplicated section",() => {
  const app = new App();
  vi.spyOn(app,"invalidate").mockImplementation(() => {});
  app.load(edited([op,{op:"make_section",id:"bank",members:["v","f"]}],file));
  app.select(["bank"]);
  expect(duplicateSection(app)).toBe(true);
  const copied = Object.keys(app.states[0]!.flows!).find(id => id !== "c")!;
  expect(app.doc.lines.some(l => l.id === copied)).toBe(true);
  expect(flowRateOf(app.states,"rinse",copied)).toBe("5 L/min");
});

it("keeps rates in revisions and compares inherited entries in a selected state",() => {
  const next = edited([{...op,state:"run"}],file);
  expect(revisionCopy(saveRevision(next,{label:"A"}),"A").states).toEqual(next.states);
  expect(diffText(diff(file,next))).toContain("Changed the flow rate of c in Wash Narrow from 20 gpm to 5 L/min.");
  expect(changeRows(file,next,{state:"rinse"})).toContainEqual(expect.objectContaining({item:"c",
    text:"Changed the flow rate of pipe c in Rinse from 20 gpm to 5 L/min."}));
  expect(describe(next)).toContain("The entered flow rate of pipe c is 5 L/min.");
});

it("spreads backwards through a series, including a reversed pipe, and skips idle pipes",() => {
  const rate = 20*litresPerSecond.gpm;
  expect(rates(file,"rinse").rates).toEqual({a:rate,b:rate,c:rate});
  expect(rates(file,"off").rates).toEqual({});
  expect(problems(file).filter(p => p.kind === "no-flow")).toMatchObject([{state:"off",severity:"warning"}]);
  expect(flowMessage(file,flowOf(file,"run"))).not.toContain("Select a pipe to enter");
  const empty = edited([{...op,state:"run",rate:null}],file);
  expect(flowMessage(empty,flowOf(empty,"run"))).toContain("Select a pipe to enter its flow rate.");
});

const junction = {junction:"j"};
function tee(flows:Record<string,string>, v="open") {
  return load(JSON.stringify({...data,parts:[{...valve,at:[200,130],angle:90}],junctions:[{id:"j",at:[200,0]}],
    lines:[{id:"a",from:supply,to:junction},{id:"b",from:drain,to:junction},
      {id:"c",from:junction,to:port("v","a")},{id:"d",from:port("v","b"),to:{point:[200,250],use:"drain"}}],
    states:[{id:"run",name:"Wash",set:{v},flows}]}));
}

it("balances a tee in common units and uses the calculated maximum for animation",() => {
  const f = tee({b:"2 L/s",d:"60 L/min"});
  expect(rates(f).rates).toEqual({a:3,b:2,c:1,d:1});
  expect(pageRates(f,"run")?.largest).toBe(3);
  expect(pageRates(f,"run")).toBe(pageRates(f,"run"));
  expect(rates(tee({a:"3 L/s"})).rates).toEqual({a:3});
  for (const b of ["3 L/s","4 L/s"]) expect(rates(tee({a:"3 L/s",b})).rates.c).toBeUndefined();
});

it("ignores a closed branch and stops at a tank",() => {
  expect(rates(tee({a:"3 L/s",d:"2 L/s"},"closed")).rates).toEqual({a:3,b:3});
  const tank = load(JSON.stringify({...data,parts:[{id:"t",type:"tank",at:[250,0]}],
    lines:[{id:"a",from:supply,to:port("t","left")},{id:"c",from:port("t","right"),to:drain}],
    states:[{id:"run",name:"Wash",flows:{a:"3 L/s"}}]}));
  expect(flowOf(tank,"run").lines.c).toBe("forward");
  expect(rates(tank).rates).toEqual({a:3});
});

it("balances the separate port groups of the selected position",() => {
  const type = {...cross,positions:[
    {id:"straight",name:"Straight",role:"go",paths:[["A","B"],["D","C"]]},
    {id:"turn",name:"Turn",role:"go",paths:[["A","C"],["D","B"]]}]};
  const f = load(JSON.stringify({...data,library:{types:[type]},parts:[{id:"x",type:type.id,at:[250,0]}],
    lines:[{id:"a",from:supply,to:port("x","A")},{id:"b",from:port("x","B"),to:drain},
      {id:"c",from:port("x","C"),to:{point:[250,150],use:"drain"}},
      {id:"d",from:{point:[250,-150],use:"supply"},to:port("x","D")}],
    states:[{id:"run",name:"Run",flows:{a:"3 L/s",d:"5 L/s"}},{id:"turn",name:"Turn",set:{x:"turn"}}]}));
  expect(rates(f).rates).toEqual({a:3,b:3,c:5,d:5});
  expect(rates(f,"turn").rates).toEqual({a:3,b:5,c:3,d:5});
});

it("warns about conflicting totals at a named part or junction beyond two percent",() => {
  const conflict = edited([{...op,line:"a",state:"run",rate:"20 gpm"},{...op,state:"run",rate:"15 gpm"},
    {...op,state:"run",line:"b",rate:"15 gpm"}],file);
  expect(problems(conflict)).toContainEqual(expect.objectContaining({kind:"flow-conflict",state:"run",severity:"warning",
    message:"In Wash Narrow, the flow into WV-403 is 20 gpm and the flow out is 15 gpm."}));
  expect(rates(tee({a:"100 L/s",b:"50 L/s",c:"48 L/s"})).conflicts).toEqual([]);
  expect(rates(tee({a:"100 L/s",b:"50 L/s",c:"47 L/s"})).conflicts).toMatchObject([{id:"j",incoming:100,outgoing:97}]);
});

it("labels only flowing entries with or without arrows, including exports",() => {
  expect(renderSvg(file,"rinse").match(/>20 gpm<\/text>/g)).toHaveLength(1);
  expect(renderSvg(file,"run","light","metric",undefined,flowOf(file,"run"))).toContain(" L/min</text>");
  expect(renderSvg(file,"off")).not.toContain("20 gpm");
  const bytes = exportPdf(file,{date:new Date(),states:["run"]});
  expect(new TextDecoder().decode(bytes)).toContain("<32302067706d> Tj");
});

it("slides the label along the pipe if names block both sides of the middle",() => {
  const names = [{kind:"name" as const,part:"f",side:"above" as const,text:"Filter",box:{x0:410,x1:430,y0:-30,y1:30}}];
  const [label] = flowLabels(file.doc,rates(file).entered,names,11,"as typed");
  expect(label?.text).toBe("20 gpm");
  expect(rectsOverlap(label!.box,names[0]!.box)).toBe(false);
});
