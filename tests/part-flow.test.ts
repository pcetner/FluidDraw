import { expect, it } from "vitest";
import { partStreams } from "../src/core/part-flow";
import { partType } from "../src/core/parts";
import { flowOf } from "../src/core/flow";
import { renderSvg } from "../src/core/svg";
import { newSchematic } from "../src/core/file";
import { rotate } from "../src/core/geometry";
import type { Angle, Document, Part, Vec } from "../src/core/model";
import type { PortFlow } from "../src/core/flow";

const doc = {parts:[],lines:[],junctions:[]} as unknown as Document;
const tank = (angle: Angle = 0): Part => ({id:"t",type:"tank",at:[500,300],angle} as Part);
const names = partType(tank(),doc).ports.map(p => p.name);
const streams = (flow: Record<string,PortFlow>, angle: Angle = 0) =>
  partStreams(doc,tank(angle),flow,"custom",undefined,angle).map(s => ({...s,points:s.shape.kind === "polyline" ? s.shape.points : []}));

it("joins each inlet to an outlet, and each outlet to an inlet",() => {
  const [a,b,c] = names as [string,string,string];
  expect(streams({[a]:"in",[b]:"none"})).toEqual([]);
  expect(streams({[a]:"out",[b]:"uncertain"})).toEqual([]);
  const through = streams({[a]:"in",[b]:"out"});
  expect(through).toMatchObject([{inlet:a,outlet:b}]);
  const at = (name: string) => partType(tank(),doc).ports.find(p => p.name === name)!.at;
  expect(through[0]!.points[0]).toEqual(at(a));
  expect(through[0]!.points.at(-1)).toEqual(at(b));
  if (c) expect(new Set(streams({[a]:"in",[b]:"out",[c]:"out"}).map(s => s.outlet))).toEqual(new Set([b,c]));
});

it("keeps the path in the tank, with right angles, at each angle of the tank",() => {
  const {x0,y0,x1,y1} = partType(tank(),doc).bounds;
  for (const angle of [0,90,180,270] as const) for (const a of names) for (const b of names) {
    if (a === b) continue;
    const {points} = streams({[a]:"in",[b]:"out"},angle)[0]!;
    for (const [i,[x,y]] of points.entries()) {
      expect(x >= x0-20 && x <= x1+20 && y >= y0-20 && y <= y1+20).toBe(true);
      if (i) expect(x === points[i-1]![0] || y === points[i-1]![1]).toBe(true);
    }
    const page = points.map(p => rotate(p as Vec,angle));
    expect(page.every(p => p.every(Number.isFinite))).toBe(true);
  }
});

it("follows the line of a hose in both directions, in each style, and no other symbol",() => {
  const hose = {id:"h",type:"flexible-hose",at:[0,0],angle:0,visibleLength:20} as Part;
  for (const style of ["custom","iso1219","isa"] as const) {
    const [a,b] = partType(hose,doc).ports.map(p => p.name) as [string,string];
    const [there] = partStreams(doc,hose,{[a]:"in",[b]:"out"},style), [back] = partStreams(doc,hose,{[a]:"out",[b]:"in"},style);
    expect(there).toMatchObject({inlet:a,outlet:b,reversed:false});
    expect(back).toMatchObject({inlet:b,outlet:a,reversed:true});
    expect(back!.straights[0]).toMatchObject({from:there!.straights[0]!.to,to:there!.straights[0]!.from});
    expect(partStreams(doc,hose,{[a]:"in",[b]:"none"},style)).toEqual([]);
    // A new hose has an arrow too.
    expect(partStreams(doc,{...hose,visibleLength:4} as Part,{[a]:"in",[b]:"out"},style)[0]!.straights).toHaveLength(1);
    for (const type of ["ball-valve","check-valve","reducer","pump"]) {
      const part = {id:"x",type,at:[0,0],angle:0} as Part, ports = partType(part,doc).ports;
      expect(partStreams(doc,part,{[ports[0]!.name]:"in",[ports[1]!.name]:"out"},style,"open")).toEqual([]);
    }
  }
});

it("draws the path in a picture only when the flow passes through the tank",() => {
  const [a,b] = names as [string,string];
  const port = (name: string) => ({part:"t",port:name});
  const base = newSchematic("Tank"), file = {...base,doc:{...base.doc,parts:[tank()],lines:[
    {id:"l1",from:{point:[500,0] as Vec,use:"supply" as const},to:port(a),bends:[],fluid:"water"},
    {id:"l2",from:port(b),to:{point:[500,700] as Vec,use:"drain" as const},bends:[],fluid:"water"}]}} as typeof base;
  const flow = flowOf(file,file.states[0]!.id), passes = {...flow,parts:{t:{[a]:"in" as const,[b]:"out" as const}}};
  const count = (f: typeof flow | undefined) => renderSvg(file,undefined,"dark",undefined,undefined,f).split("<polyline").length;
  expect(count(passes)).toBe(count({...flow,parts:{}})+1);
});
