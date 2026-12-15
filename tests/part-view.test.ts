import { expect, it } from "vitest";
import { flipParts } from "../src/core/edit";
import { write } from "../src/core/file";
import { partBounds, partPorts } from "../src/core/geometry";
import type { Part } from "../src/core/model";
import { defaultTank } from "../src/core/part-geometry";
import { configurePart, stretchHose } from "../src/core/part-settings";
import { partType } from "../src/core/parts";
import { operations } from "../src/core/operations";
import { add, connect, edited, load } from "./access-fixtures";

const strainer = edited([add("last-chance-filter",0)]).doc;
const places = (part: Part) => Object.fromEntries(partPorts(part,strainer).map(p => [p.name,p.at.map(v => v + 0)]));

it("flips a part as the page shows it, at each angle", () => {
  for (const angle of [0,90,180,270] as const) for (const mirrored of [false,true]) {
    const {mirrored:_,...base} = strainer.parts[0]!, part: Part = {...base,angle,...(mirrored && {mirrored})};
    const before = places(part), [cx,cy] = part.at;
    for (const axis of ["horizontal","vertical"] as const) {
      const doc = flipParts({...strainer,parts:[part]},[part.id],axis), after = places(doc.parts[0]!);
      for (const [name,[x=0,y=0]] of Object.entries(before) as [string,number[]][])
        expect(after[name]).toEqual(axis === "horizontal" ? [2*cx-x,y] : [x,2*cy-y]);
      expect(flipParts(doc,[part.id],axis).parts[0]).toEqual(part);
    }
  }
});

it("keeps the inlet and the outlet of a strainer in a vertical pipe when its branch goes to the other side", () => {
  const part = {...strainer.parts[0]!,angle:90 as const};
  const next = flipParts({...strainer,parts:[part]},[part.id],"horizontal").parts[0]!;
  expect([places(next).in,places(next).out]).toEqual([places(part).in,places(part).out]);
  const before = partBounds(part,strainer), after = partBounds(next,strainer);
  expect([after.x0,after.x1]).toEqual([2*part.at[0]-before.x1,2*part.at[0]-before.x0]);
});

it("draws a hose at its visible length and keeps the connected pipe on its port", () => {
  const file = edited([add("flexible-hose",0),add("filter",300),connect("p1","out","p2","in"),
    {op:"configure_part",part:"p1",visibleLength:10}]);
  const [hose] = file.doc.parts as [Part];
  expect(partPorts(hose,file.doc).map(p => p.at[0]-hose.at[0])).toEqual([-50,50]);
  expect(partType(hose).bounds).toMatchObject({x0:-50,x1:50});
  expect(load(write(file)).doc).toEqual(file.doc);
  const longer = stretchHose(file.doc,hose,"out",[hose.at[0]+92,hose.at[1]+30]);
  expect(longer.parts[0]).toMatchObject({visibleLength:14,at:[hose.at[0]+20,hose.at[1]]});
  expect(longer.lines[0]!.from).toEqual({part:"p1",port:"out"});
  expect(stretchHose(file.doc,hose,"in",[hose.at[0]+500,0]).parts[0]!.visibleLength).toBe(2);
  expect(configurePart(file.doc,hose,{visibleLength:4}).doc.parts[0]).not.toHaveProperty("visibleLength");
  const up = {...hose,angle:270 as const}, doc = {...file.doc,lines:[],parts:[up]};
  expect(stretchHose(doc,up,"out",[0,up.at[1]-90]).parts[0]).toMatchObject({visibleLength:14,at:[up.at[0],up.at[1]-20]});
  for (const visibleLength of [0,3,202,2.5]) expect(operations(file,[{op:"configure_part",part:"p1",visibleLength}]).ok).toBe(false);
  expect(operations(file,[{op:"configure_part",part:"p2",visibleLength:6}]).ok).toBe(false);
});

it("reads the earlier tank field and saves the new one", () => {
  const tank = (use: string) => load(JSON.stringify({format:"fluiddraw",version:1,
    parts:[{id:"t",type:"tank",at:[0,0],tank:{...defaultTank,use}}]}));
  expect(tank("washed").doc.parts[0]!.tank).toEqual({...defaultTank,holdsLiquid:false});
  expect(tank("holds-water").doc.parts[0]!.tank).toEqual(defaultTank);
  expect(write(tank("washed"))).toContain('"holdsLiquid": false');
  expect(write(tank("washed"))).not.toContain("washed");
});
