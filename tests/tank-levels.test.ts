import { expect, it } from "vitest";
import example from "../examples/tank-levels.fluid.json?raw";
import old from "../examples/drain-mode.fluid.json?raw";
import { childLink } from "../src/core/model";
import type { Part, TankGeometry } from "../src/core/model";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import { defaultTank } from "../src/core/part-geometry";
import { tankLooks } from "../src/core/tank-looks";
import { partType, symbolOf } from "../src/core/parts";
import { tankInterior, tankLiquid } from "../src/core/tank-level-geometry";
import { changeRows } from "../src/core/change-text";
import { compareStates, duplicateState, levelOf, restoreState, setLevel, withoutParts } from "../src/core/states";
import { levelAt } from "../src/core/levels";
import { describe } from "../src/core/describe";
import { renderSvg } from "../src/core/svg";
import { operations } from "../src/core/operations";
import { makeUse, setChildState } from "../src/core/child";
import { saveRevision, revisionCopy } from "../src/core/revision";
import { edited, load } from "./access-fixtures";

const file = load(example), [product,reject] = file.doc.parts as [Part,Part];
const drain = {from:90,to:10,seconds:10};
it("reads, writes and describes fixed and timed levels without changing older files",() => {
  expect(write(load(old))).toBe(old.replaceAll("\r\n","\n"));
  expect(checkedWrite(file).ok).toBe(true);
  expect(load(write(file)).states).toEqual(file.states);
  expect(describe(file)).toContain('In "Drain Reject", Reject goes from 90% to 10% full in 10 seconds.');
  const washed = {...reject,tank:{...defaultTank,use:"washed" as const}};
  const clean = {...file,doc:{...file.doc,parts:[product,washed]}};
  expect(checkedWrite(clean).ok).toBe(true);
  expect(renderSvg(clean,"drain")).toContain('id="tank-clip-reject"');
  const data = JSON.parse(example);
  data.parts.push({id:"pump",type:"pump",at:[0,200]});
  for (const levels of [null,[],{reject:-1},{reject:101},{pump:10},{missing:0},{reject:{from:"0",to:50,seconds:1}},
    {reject:{from:100,to:0,seconds:0}},{reject:{from:100,to:0}},{reject:{...drain,other:0}}]) {
    data.states[0].levels=levels;
    const parsed = read(JSON.stringify(data));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.problems.join(" ")).toMatch(/tank|level|percentage|seconds/i);
  }
});
it("sets, clears, compares, copies and prunes state entries independently",() => {
  const {states} = file;
  expect(levelOf(states,"fill","reject")).toBe(0);
  expect(levelOf(states,"drain","product")).toBe(100);
  const copied = duplicateState(states,"drain","new","Copy");
  expect(levelOf(copied,"new","reject")).toEqual(drain);
  const inherit = setLevel(copied,"new",reject,undefined);
  expect(inherit.find(s => s.id === "new")).not.toHaveProperty("levels");
  expect(levelOf(inherit,"new","reject")).toBe(0);
  const cleared = setLevel(inherit,"nominal",reject,undefined);
  expect(levelOf(cleared,"new","reject")).toBeUndefined();
  expect(compareStates(states,"nominal","drain",file.doc.parts)).toEqual([{part:"reject",from:"0%",to:"90% to 10% in 10 seconds",level:true}]);
  expect(withoutParts(states,["reject"]).every(s => !s.levels?.reject)).toBe(true);
  expect(restoreState([states[0]!],states[1]!,1,[product])[1]).not.toHaveProperty("levels");
});
it("keeps the level in revisions and reports changes in the open state",() => {
  const op = {op:"set_level",part:"Reject",state:"Nominal",level:45};
  const next = edited([op],file);
  expect(changeRows(file,next,{state:"fill"}).map(r => r.text)).toContain("Changed the level of Reject in Fill Product from 0% to 45%.");
  expect(changeRows(file,next,{state:"drain"})).toEqual([]);
  expect(revisionCopy(saveRevision(next,{label:"1"}),"1").states).toEqual(next.states);
  expect(edited([{...op,level:null}],next).states[0]?.levels?.reject).toBeUndefined();
  expect(operations(file,[{...op,level:{...drain,seconds:-1}}]).ok).toBe(false);
});
it("eases to the starting level, drains at a steady rate, and holds the end",() => {
  for (const [t,value,moving] of [[0,10,true],[0.3,50,true],[0.6,90,true],[5.6,50,true],[10.6,10,false],[1000,10,false]] as const) {
    const sample = levelAt(drain,10,t);
    expect(sample.percent).toBeCloseTo(value);
    expect(sample.moving).toBe(moving);
  }
  expect(levelAt(80,0,0.3)).toEqual({percent:40,moving:true});
  expect(levelAt(80,0,1)).toEqual({percent:80,moving:false});
});
for (const shape of Object.keys(tankLooks) as TankGeometry["shape"][]) it("clips "+shape+" to its displayed shell at each angle and mirror",() => {
  for (const doubleWall of [false,true]) for (const mirrored of [false,true]) for (const angle of [0,90,180,270] as const) {
    const part = {...reject,angle,mirrored,tank:{...defaultTank,shape,width:9,height:6,doubleWall}};
    const type = partType(part), {shell,shellIndex,bounds,decoration} = tankInterior(part,type,"custom",file.doc,angle)!;
    const shapes = symbolOf(type,"custom").shapes, gap = doubleWall ? 8 : 0;
    expect(shellIndex).toBe(doubleWall ? 1 : 0);
    expect(shell).toBe(shapes[shellIndex]);
    expect(bounds.y1-bounds.y0).toBeCloseTo((angle%180 ? 90 : 60)-gap);
    expect(bounds.x1-bounds.x0).toBeCloseTo((angle%180 ? 60 : 90)-gap);
    expect(shapes[decoration]?.kind).toBe("polyline");
    const svg = renderSvg({...file,doc:{...file.doc,parts:[part]}},"drain");
    expect(svg).toContain('clip-path="url(#tank-clip-reject)"');
    expect(svg).toContain('rotate('+(-angle)+')"');
    expect(Number(svg.match(/transform="translate\(0 ([^)]*)\)"/)?.[1])).toBeCloseTo(bounds.y1-(bounds.y1-bounds.y0)*0.1);
  }
});
it("measures the ISO cup below the rim and the ISA vessel between its dished ends",() => {
  const part = {...reject,mirrored:true,tank:{...defaultTank,width:12,height:12}};
  const type = partType(part);
  expect(tankInterior(part,type,"iso1219",file.doc,0)?.bounds).toEqual({x0:-60,x1:60,y0:0,y1:60});
  expect(tankInterior(part,type,"iso1219",file.doc,90)?.bounds).toEqual({x0:-60,x1:0,y0:-60,y1:60});
  const bounds = tankInterior(part,type,"isa",file.doc,180)!.bounds;
  expect(bounds.y1).toBeCloseTo(60,1);
  expect(bounds.y0).toBeCloseTo(-60,1);
});
it("uses the most frequent connected liquid and ignores air",() => {
  const lines = ["air","water","glycol","glycol"].map((fluid,i) => ({id:"l"+i,fluid,bends:[],
    from:{part:reject.id,port:defaultTank.ports[i]!.name},to:{point:[300,100] as const}}));
  expect(tankLiquid({...file.doc,lines},reject,partType(reject))).toBe("glycol");
});
it("renders each child use in its selected state with a separate clip",() => {
  const source = saveRevision(file,{label:"1"}), parent = newSchematic("Two skids");
  const uses = ["A","B"].map((id,i) => {
    const p = makeUse(parent,source,"1",id,[i*300,0],id);
    return {...p,angle:i === 0 ? p.angle : 90 as const,[childLink]:{...p[childLink],display:"in-place" as const}};
  });
  const doc = setChildState({...parent.doc,parts:uses},uses[1]!,parent.states[0]!.id,"drain");
  const svg = renderSvg({...parent,doc:{...doc,lines:[]}},parent.states[0]!.id);
  const groups = svg.split('data-part-path="');
  // Reject is empty in A, so it has no water to draw.
  expect(groups.find(g => g.startsWith('A/reject"'))).not.toContain('translate(0 ');
  expect(groups.find(g => g.startsWith('B/reject"'))).toContain('translate(0 24)');
  expect(svg).toContain('url(#tank-clip-A.reject)');
  expect(svg).toContain('url(#tank-clip-B.reject)');
});
