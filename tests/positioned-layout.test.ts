import { expect, it } from "vitest";
import { edited, load } from "./access-fixtures";
import source from "./alder-works.fluid.json?raw";
import { partBounds, rectsOverlap, sub } from "../src/core/geometry";
import { noteBounds } from "../src/core/notes";
import { nameSize, placeLabels, wantedNames } from "../src/core/labels";
import { partNames } from "../src/core/names";
import { lineRoute } from "../src/core/route";
import { LayoutMeasurement, layoutMessage } from "../src/core/layout-score";
import { layoutGroups } from "../src/core/layout-groups";
import type { Document } from "../src/core/model";

const file = load(source), before = file.doc;
const part = (doc: Document, id: string) => doc.parts.find(p => p.id === id)!;
const note = (doc: Document, id: string) => doc.notes!.find(n => n.id === id)!;
const route = (doc: Document, id: string) => lineRoute(doc,doc.lines.find(l => l.id === id)!);

it.each(["tidy","arrange"])("%s keeps the rim, capacity, spray, stack and skid intact", mode => {
  const after = edited([{op:"layout", ...(mode === "arrange" && {mode})}],file).doc;
  const delta = sub(part(after,"pool").at,part(before,"pool").at);
  expect(delta).not.toEqual([0,0]);
  for (const n of before.notes!.slice(0,7)) {
    const next = note(after,n.id);
    expect(sub(next.at,n.at),n.id).toEqual(delta);
    expect(next).toEqual({...n,at:next.at});
  }
  expect(sub(part(after,"lower").at,part(before,"lower").at)).toEqual(delta);
  const skid = sub(note(after,"skid").at,note(before,"skid").at);
  for (const id of ["skid-a","skid-b"]) expect(sub(part(after,id).at,part(before,id).at)).toEqual(skid);
  expect(note(after,"placard")).toEqual(note(before,"placard"));
  expect(new LayoutMeasurement(after,file).score.crossings).toBe(1);
});

it("moves the covered name away from the free note", () => {
  const placard = noteBounds(note(before,"placard"));
  const labels = placeLabels(before,wantedNames(before,partNames(before,file),nameSize(1)));
  const label = labels.find(l => l.part === "spare1")!;
  expect(rectsOverlap(partBounds(part(before,"spare1"),before),placard)).toBe(false);
  expect(rectsOverlap(label.box,placard)).toBe(false);
});

it("distinguishes a free placard inside a skid from ink on a part", () => {
  const free = {...note(before,"placard"),id:"skid-card",at:[-520,434] as const};
  const ink = {...note(before,"rim"),id:"outlet-mark",at:[-355,428] as const,width:0,height:25};
  const doc = {...before,notes:[...before.notes!,free,ink]};
  const groups = layoutGroups(doc);
  expect(groups.owned.has(free.id)).toBe(false);
  expect(groups.owned.has(ink.id)).toBe(true);
  const labels = placeLabels(doc,wantedNames(doc,partNames(doc,file),nameSize(1)));
  expect(labels.find(l => l.part==="skid-a")!.side).toBe("above");
  expect(labels.find(l => l.part==="skid-b")!.side).toBe("below");
});

it("straightens all three pump rows, slides each return tee and takes its drain and dial", () => {
  const after = edited([{op:"layout"}],file).doc;
  const score = new LayoutMeasurement(before,file);
  expect(score.renderedScore(after)).toEqual(new LayoutMeasurement(after,file).score);
  for (let i=1; i<=3; i++) {
    expect(route(before,"jog"+i)).toHaveLength(4);
    for (const prefix of ["feed","suction","jog","discharge","isolate","return","drain","gauge"])
      expect(route(after,prefix+i),prefix+i).toHaveLength(2);
    for (const prefix of ["check","outlet","relief","dial"])
      expect(sub(part(after,prefix+i).at,part(before,prefix+i).at),prefix+i).toEqual([0,20]);
    expect(part(after,"pump"+i)).toEqual(part(before,"pump"+i));
    expect(after.junctions.find(j => j.id === "east"+i)!.at).toEqual([820,i*200]);
  }
  expect(route(after,"tail-feed")).toHaveLength(2);
  // Give the final part its own 20-unit jog.
  const terminal = {...file,doc:{...after,parts:after.parts.map(p => p.id === "tail" ? {...p,at:[1020,620] as const} : p)}};
  expect(route(terminal.doc,"tail-feed").length).toBeGreaterThan(2);
  const fixed = edited([{op:"layout",parts:["tail"]}],terminal).doc;
  expect(part(fixed,"tail").at).toEqual([1020,600]);
  expect(route(fixed,"tail-feed")).toHaveLength(2);
});

it("leaves a ten-unit spacing correction alone", () => {
  const after = edited([{op:"layout"}],file).doc;
  for (const id of ["spare0","spare1","spare2"]) expect(part(after,id)).toEqual(part(before,id));
});

it("straightens the same rows when the file lists each pipe backwards", () => {
  const reversed = {...before,lines:[...before.lines].reverse().map(l => ({...l,from:l.to,to:l.from,bends:[...l.bends].reverse()}))};
  const after = edited([{op:"layout"}],{...file,doc:reversed}).doc;
  for (let i=1;i<=3;i++) {
    expect(route(after,"jog"+i)).toHaveLength(2);
    expect(part(after,"dial"+i).at[1]-part(before,"dial"+i).at[1]).toBe(20);
  }
});

it.each(["equipment","next junction"])("keeps a row in place when its slide would hit %s", obstacle => {
  const input = JSON.parse(source);
  // The loose supply fixes this end of the row.
  input.lines.push({id:"supply-end",from:{point:[-140,200]},to:{junction:"west1"}});
  if (obstacle==="equipment") input.parts.push({id:"stand",type:"ball-valve",at:[460,218]});
  else {
    input.junctions.push({id:"next-tee",at:[820,190]});
    input.lines.find((l: {id:string}) => l.id==="eastpipe2").from={junction:"next-tee"};
    input.lines.push({id:"short-header",from:{junction:"east1"},to:{junction:"next-tee"}});
  }
  const start = load(JSON.stringify(input)), after = edited([{op:"layout"}],start).doc;
  for (const id of ["pump1","check1"]) expect(part(after,id)).toEqual(part(start.doc,id));
  expect(after.junctions.find(j => j.id==="east1")!.at).toEqual([820,180]);
  expect(route(after,"jog1").length).toBeGreaterThan(2);
  expect(route(after,"jog2")).toHaveLength(2);
});

it("carries an instrument on a second junction in the drain branch", () => {
  const input = JSON.parse(source);
  input.junctions.push({id:"drain-tap",at:[560,155]});
  input.parts.push({id:"drain-dial",type:"pressure-gauge",at:[630,155],angle:90});
  input.lines.find((l: {id:string}) => l.id==="drain1").from={junction:"drain-tap"};
  input.lines.push({id:"drain-stem",from:{junction:"branch1"},to:{junction:"drain-tap"}},
    {id:"drain-pressure",from:{junction:"drain-tap"},to:{part:"drain-dial",port:"process"}},
    {id:"supply-end",from:{point:[-140,200]},to:{junction:"west1"}});
  const after = edited([{op:"layout"}],load(JSON.stringify(input))).doc;
  expect(after.junctions.find(j => j.id==="drain-tap")!.at).toEqual([560,175]);
  expect(part(after,"drain-dial").at).toEqual([630,175]);
  for (const id of ["jog1","drain1","drain-stem","drain-pressure"]) expect(route(after,id)).toHaveLength(2);
});

it("reports pipe savings starting at five percent, including the boundary", () => {
  const before = {overlaps:0,obstructions:0,crossings:0,bends:2,length:1000};
  expect(layoutMessage(before,{...before,bends:0,length:970})).toBe("Tidied the layout. 2 bends removed.");
  expect(layoutMessage(before,{...before,length:950})).toContain("pipe length decreased by 50 units");
});

it.each(["tidy","arrange"])("%s pins a stack with a partly selected owner", mode => {
  const after = edited([{op:"layout",mode,parts:["pool"]}],file).doc;
  expect(after).toEqual(before);
});

it("uses the stroke of a diagonal, including crossings between notes", () => {
  const p = part(before,"pool");
  const strokes = [
    {id:"diagonal",at:[-500,100],width:200,height:10},
    {id:"cross",at:[-380,85],width:-5,height:55},
    {id:"stem",at:[-385,135],width:0,height:25},
    {id:"near",at:[-320,170],width:-40,height:-55},
  ].map(n => ({...note(before,"rim"),...n,at:n.at as [number,number]}));
  const owned = layoutGroups({...before,parts:[p],junctions:[],lines:[],notes:strokes}).owned;
  expect([...owned].sort()).toEqual(["cross","diagonal","stem"]);
});


const frame = (fill: string, x: number, width: number) => ({...note(before,"skid"),id:"pump-skid",at:[x,10] as const,width,height:680,fill}) as typeof before.notes extends readonly (infer N)[] | undefined ? N : never;

it.each(["none","tint-green"])("straightens the rows inside a skid outline with fill %s, and leaves the outline", fill => {
  const doc = {...before,notes:[frame(fill,-30,900),...before.notes!]};
  const after = edited([{op:"layout"}],{...file,doc}).doc;
  for (let i=1;i<=3;i++) expect(route(after,"jog"+i),"jog"+i).toHaveLength(2);
  expect(note(after,"pump-skid")).toEqual(note(doc,"pump-skid"));
});

it("keeps each part on its own side of a skid outline", () => {
  // The second check valve would cross the lower edge of this outline after a move of 20 units.
  const skid = {...frame("tint-green",-30,900),height:398};
  const doc = {...before,notes:[skid,...before.notes!]};
  expect(partBounds(part(doc,"check2"),doc).y1).toBeLessThan(408);
  const after = edited([{op:"layout"}],{...file,doc}).doc;
  const box = noteBounds(note(after,"pump-skid"));
  for (const p of doc.parts) {
    const was = partBounds(p,doc), now = partBounds(part(after,p.id),after), old = noteBounds(skid);
    const inside = (b: typeof was, f: typeof was) => b.x0>f.x0 && b.x1<f.x1 && b.y0>f.y0 && b.y1<f.y1;
    expect(inside(now,box),p.id).toBe(inside(was,old));
    expect(rectsOverlap(now,box),p.id).toBe(rectsOverlap(was,old));
  }
});

it("moves the automatic corner at the end of a header with its row", () => {
  // The last row moves up by 30 units: its return stays, and its feed ends in a corner.
  const doc = {...before,
    parts:before.parts.map(p => ["inlet3","pump3"].includes(p.id) ? {...p,at:[p.at[0],610] as const} : p),
    junctions:before.junctions.filter(j => j.id!=="west3"),
    lines:before.lines.filter(l => l.id!=="westpipe3").map(l => l.id==="feed3" ? {...l,from:{junction:"west2"}} : l)};
  expect(route(doc,"feed3")).toHaveLength(3);
  expect(route(doc,"jog3")).toHaveLength(4);
  const after = edited([{op:"layout"}],{...file,doc}).doc;
  expect(route(after,"jog3")).toHaveLength(2);
  expect(route(after,"feed3")).toHaveLength(3);
});
