import { describe, expect, it } from "vitest";
import { newSchematic, read, write } from "../src/core/file";
import { layout, placedMessage } from "../src/core/layout";
import { nets } from "../src/core/connect";
import { dot, partPort, resolveEnd, same, scale, sub } from "../src/core/geometry";
import type { Document, Vec } from "../src/core/model";
import { partNames } from "../src/core/names";
import { operations } from "../src/core/operations";
import { edited, loop } from "./access-fixtures";
import { largeDrawing, layoutCases, quality, resultFor, withoutPositions } from "./layout-cases";

// Maximum transverse crossings and interior bends in the actual drawn pipes.
const limits: Record<string,[number,number]> = {
  "cooling-loop":[0,0], "drain-mode":[0,1], "filter-skid":[0,4], "heat-exchanger":[0,6], "library-parts":[2,14],
  "pump-loop-bypass":[0,6], "parallel-filters":[0,4], "stacked-tanks":[0,1], "separate-systems":[0,0],
  "tank-levels":[0,0], "off-page":[0,0], "single-part":[0,0], "random-7":[0,2], "random-41":[3,10], "random-1808":[0,10],
};

function contents(doc: Document) {
  return {...doc,parts:doc.parts.map(({at,angle,...rest}) => rest),lines:doc.lines.map(({bends,...rest}) => rest),
    junctions:doc.junctions.map(({at,...rest}) => rest)};
}
const cases = layoutCases();
describe("automatic layout", () => {
  it.each(cases)("$name preserves the drawing and meets its geometry limits", ({file,name,importFile}) => {
    const before = write(file), result = resultFor(file,importFile), {doc} = result;
    const [crossings,bends] = limits[name]!, actual = quality(result);
    expect(actual.overlaps).toEqual([]);
    expect(actual.crossings).toBeLessThanOrEqual(crossings);
    expect(actual.bends).toBeLessThanOrEqual(bends);
    expect(contents(doc)).toEqual(contents(file.doc));
    expect(nets(doc)).toEqual(nets(file.doc));
    expect(partNames(doc,result)).toEqual(partNames(file.doc,file));
    expect(result.states).toEqual(file.states);
    expect(doc.parts.every(p => p.at.every(v => v % 10 === 0))).toBe(true);
    for (const line of doc.lines) {
      const a = resolveEnd(doc,line.from)!, b = resolveEnd(doc,line.to)!;
      if (!a.dir || !b.dir || !same(a.dir,scale(b.dir,-1))) continue;
      const delta = sub(b.at,a.at), gap = dot(delta,a.dir);
      if (gap >= 0 && same(delta,scale(a.dir,gap))) expect(gap).toBeGreaterThanOrEqual(40);
    }
    expect(write(resultFor(file,importFile))).toBe(write(result));
    expect(write(file)).toBe(before);
    if (importFile) {
      expect(read(withoutPositions(file))).toMatchObject({ok:true,message:placedMessage(doc.parts.length)});
      expect(doc.junctions).toEqual(file.doc.junctions);
    } else expect(layout(doc,undefined,result)).toBe(doc);
  });

  it("aligns parallel filters and places the return below the pump", () => {
    function drawing(name: string) {
      const entry = cases.find(c => c.name === name)!;
      return resultFor(entry.file,entry.importFile).doc;
    }
    const filters = drawing("parallel-filters").parts.filter(p => p.type === "filter");
    expect(new Set(filters.map(p => p.at[0])).size).toBe(1);
    expect(new Set(filters.map(p => p.at[1])).size).toBe(3);
    const loop = drawing("pump-loop-bypass"), [tank,pump,,,check,returnValve] = loop.parts;
    expect(tank!.at[0]).toBeLessThan(pump!.at[0]);
    expect(returnValve!.at[1]).toBeGreaterThan(pump!.at[1]);
    expect(partPort(check!,"out",loop)!.direction).toEqual([-1,0]);
    const stacked = drawing("stacked-tanks").parts;
    expect(stacked[0]!.at[0]).toBe(stacked[1]!.at[0]);
    expect(stacked[0]!.at[1]).toBeLessThan(stacked[1]!.at[1]);
    expect(stacked[2]!.at[1]).toBeLessThan(stacked[0]!.at[1]);
    expect(stacked[3]!.at[1]).toBeLessThan(stacked[1]!.at[1]);
    const [sink,source,filter,feed] = drawing("off-page").parts;
    expect(source!.at[0]).toBeLessThan(sink!.at[0]);
    expect(feed!.at[0]).toBeLessThan(filter!.at[0]);
  });

  it("places missing parts beside an off-grid anchor and keeps the note clear", () => {
    const text = JSON.stringify({format:"fluiddraw",version:1,parts:[
      {id:"t",type:"tank",at:[12000.125,-1300.75]}, {id:"v",type:"ball-valve"}, {id:"p",type:"pump",mirrored:true}],
      lines:[{id:"a",from:{part:"v",port:"a"},to:{part:"t",port:"right"}},
        {id:"b",from:{part:"p",port:"in"},to:{part:"v",port:"b"}}],
      drawingNotes:[{id:"n",kind:"text",at:[12100,-1260],width:400,height:100,text:"Service"}]});
    const result = read(text);
    if (!result.ok) throw new Error(result.problems.join(" "));
    expect(result.message).toBe("Placed 2 parts that had no position.");
    const [tank,valve,pump] = result.file.doc.parts;
    expect(tank!.at).toEqual([12000.125,-1300.75]);
    expect(valve!.at[0]).toBeGreaterThan(tank!.at[0]);
    expect(pump!.at[0]).toBeGreaterThan(valve!.at[0]);
    expect(pump!.at[0]-tank!.at[0]).toBeLessThan(600);
    expect(partPort(pump!,"in",result.file.doc)!.direction).toEqual([-1,0]);
    const measured = quality(result.file);
    expect(measured.overlaps).toEqual([]);
    expect(measured.crossings).toBe(0);
    expect(measured.bends).toBeLessThanOrEqual(4);
    expect(read(write(result.file))).not.toHaveProperty("message");
    expect(read(text.replace('"id":"v"', '"id":"v","at":null')).ok).toBe(false);
  });

  it("clears bends only where a part moved, including a named selection", () => {
    const bends: Vec[] = [[100,210],[40,210]];
    const file = {...loop,doc:{...loop.doc,lines:loop.doc.lines.map(l => ({...l,bends}))}};
    const result = edited([{op:"layout",parts:["WPU-001"]}],file);
    expect(result.doc.parts.slice(1)).toEqual(file.doc.parts.slice(1));
    expect(result.doc.parts[0]!.at).not.toEqual(file.doc.parts[0]!.at);
    expect(result.doc.lines.map(l => l.bends)).toEqual([[],bends,[]]);
    const measured = quality(result);
    expect(measured.overlaps).toEqual([]);
    expect(measured.crossings).toBe(0);
    expect(measured.bends).toBeLessThanOrEqual(8);
    expect(result.states).toEqual(file.states);
    expect(result.doc.lines.map(({bends,...l}) => l)).toEqual(file.doc.lines.map(({bends,...l}) => l));
    expect(operations(file,[{op:"layout",parts:["missing"]}])).toMatchObject({ok:false});
  });

  it("follows the port of a rotated fixed pump down a straight run", () => {
    const result = read(JSON.stringify({format:"fluiddraw",version:1,parts:[
      {id:"p",type:"pump",at:[1000,900],angle:90},{id:"v",type:"ball-valve"},{id:"f",type:"filter"}],
      lines:[{id:"one",from:{part:"v",port:"b"},to:{part:"p",port:"out"}},
        {id:"two",from:{part:"v",port:"a"},to:{part:"f",port:"in"}}]}));
    if (!result.ok) throw new Error(result.problems.join(" "));
    const {doc} = result.file;
    expect(doc.parts.map(p => p.at[0])).toEqual([1000,1000,1000]);
    for (const [a,ap,b,bp] of [[0,"out",1,"b"],[1,"a",2,"in"]] as const) {
      const source = partPort(doc.parts[a]!,ap,doc)!, end = partPort(doc.parts[b]!,bp,doc)!;
      expect(source.direction).toEqual([0,1]);
      expect(end.direction).toEqual([0,-1]);
      expect(end.at[1]-source.at[1]).toBeGreaterThanOrEqual(40);
    }
  });

  it("orders pipe junctions even when a file lists their line backwards", () => {
    const file = edited([{op:"add_part",type:"pump"},{op:"add_part",type:"filter"}]);
    const doc = layout({...file.doc,junctions:[{id:"a",at:[20,50]},{id:"b",at:[0,0]}],lines:[
      {id:"one",from:{part:"p1",port:"out"},to:{junction:"a"},bends:[]},
      {id:"two",from:{junction:"b"},to:{junction:"a"},bends:[]},
      {id:"three",from:{junction:"b"},to:{part:"p2",port:"in"},bends:[]}]});
    const [pump,filter] = doc.parts, [a,b] = doc.junctions;
    expect(pump!.at[0]).toBeLessThan(a!.at[0]);
    expect(a!.at[0]).toBeLessThan(b!.at[0]);
    expect(b!.at[0]).toBeLessThan(filter!.at[0]);
    expect(quality({...file,doc}).bends).toBe(0);
  });

  it("automatically adds unconnected parts and respects an explicit angle and name", () => {
    const file = edited([{op:"add_part",type:"tank",at:[200,800]},{op:"add_part",type:"pump",angle:90,name:"Supply"},
      {op:"add_part",type:"filter"}]);
    expect(file.doc.parts[0]!.at).toEqual([200,800]);
    expect(file.doc.parts[1]).toMatchObject({name:"Supply",angle:90});
    expect(quality(file).overlaps).toEqual([]);
    expect(operations(file,[{op:"add_part",type:"tank",name:"Supply"}])).toMatchObject({ok:false});
  });

  it("reads and places 300 parts with 400 lines within two seconds", () => {
    const file = {...newSchematic(),doc:largeDrawing()}, input = withoutPositions(file);
    expect(file.doc.parts).toHaveLength(300);
    expect(file.doc.lines).toHaveLength(400);
    const start = performance.now(), result = read(input), ms = performance.now()-start;
    expect(result).toMatchObject({ok:true,message:"Placed 300 parts that had no position."});
    console.log(`Read and placed 300 parts with 400 lines in ${ms.toFixed(1)} ms.`);
    expect(ms).toBeLessThan(2000);
    if (!result.ok) throw new Error(result.problems.join(" "));
    const measured = quality(result.file);
    expect(measured.overlaps).toEqual([]);
    expect(measured.crossings).toBeLessThanOrEqual(150);
    expect(measured.bends).toBeLessThanOrEqual(550);
  });
});
