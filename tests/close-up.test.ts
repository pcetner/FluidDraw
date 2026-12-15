import { expect, it } from "vitest";
import type { Document, Part, Rect, Section, Vec } from "../src/core/model";
import { closeUp } from "../src/core/close-up";
import { cleanSections, fold, sectionLayout, unfold, visibleFootprint, withSections } from "../src/core/section";
import { addPart, placePart } from "../src/core/edit";
import { add, partBounds, rectsOverlap } from "../src/core/geometry";
import { newNote, noteBounds } from "../src/core/notes";
import { documentBounds, lineRoute } from "../src/core/route";
import { checkedWrite, read, write } from "../src/core/file";
import { renderSvg } from "../src/core/svg";
import { edited, load } from "./access-fixtures";
import { offsetView } from "../src/core/section-offsets";

const valve = (id: string,x: number,y = 0): Part => ({id,type:"ball-valve",angle:0,at:[x,y]});
const pipe = (id: string,a: string,b: string) => ({id,from:{part:a,port:"b"},to:{part:b,port:"a"},bends:[]});
const edge = (id: string,x: number) => ({...newNote("rectangle",[x,-200],id),width:600,height:400});
const section: Section = {id:"bank",members:["a","b"],name:"Bank",collapsed:false,outline:"frame"};
const open: Document = {
  parts:[valve("left",-420),valve("a",-230),valve("b",230),valve("right",420),valve("far",660)],
  lines:[pipe("supply","left","a"),pipe("inside","a","b"),pipe("out","b","right"),pipe("next","right","far")],
  junctions:[],notes:[edge("frame",-300)],sections:[section],
};
const closed = withSections(open,[{...section,collapsed:true}]);
const width = (doc: Document) => { const b = documentBounds(doc)!; return b.x1-b.x0; };
const at = (doc: Document,id: string) => doc.parts.find(p => p.id === id)!.at;
const region: Rect = {x0:-300,x1:300,y0:-200,y1:200};

it("closes a 600 by 400 bank, preserves the next gap and straight pipes, and restores the source",() => {
  const view = fold(closed);
  expect(width(open)-width(view)).toBeGreaterThanOrEqual(400);
  expect(at(view,"far")[0]-at(view,"right")[0]).toBe(240);
  expect(view.parts).toHaveLength(4);
  for (const p of view.parts) for (const q of view.parts) if (p !== q) {
    const a = partBounds(p,view), b = partBounds(q,view);
    expect(rectsOverlap(a,b)).toBe(false);
    expect(Math.max(b.x0-a.x1,a.x0-b.x1)).toBeGreaterThanOrEqual(30);
  }
  for (const l of view.lines) {
    const route = lineRoute(view,l);
    expect(route).toHaveLength(2);
    expect(route[0]![1]).toBe(route[1]![1]);
  }
  expect(unfold(view,closed)).toBe(closed);
  expect(unfold(structuredClone(view),closed)).toEqual(closed);
  expect(withSections(closed,[section])).toStrictEqual(open);
});

it("keeps offsets through a drag, extends them at a drop and prunes deleted items",() => {
  const view = fold(closed), d: Vec = [30,-40], p = at(view,"right");
  const moved = unfold(placePart(view,"right",add(p,d)),closed);
  expect(at(moved,"right")).toEqual(add(at(open,"right"),d));
  expect(at(fold(moved),"right")).toEqual(add(p,d));
  expect(moved.closeUp).toBe(closed.closeUp);
  const added = unfold(addPart(view,valve("new",p[0],80)),closed);
  expect(added.closeUp!.at!.new).toEqual(closed.closeUp!.at!.right);
  expect(at(fold(added),"new")).toEqual([p[0],80]);
  expect(at(added,"new")).toEqual([420,80]);
  expect(cleanSections({...added,parts:closed.parts},added)).toEqual(closed);
  expect(withSections(added,[]).closeUp).toBeUndefined();
});

it("closes adjacent sections independently, including a shared boundary pipe",() => {
  const other = {id:"second",name:"Two",members:["c","d"],outline:"frame2",collapsed:true};
  const doc = {...open,parts:[...open.parts.slice(0,3),valve("c",480),valve("d",940),valve("end",1140)],
    notes:[...open.notes!,edge("frame2",410)],lines:[...open.lines.slice(0,2),pipe("mid","b","c"),pipe("right","d","end")]};
  const both = withSections(doc,[{...section,collapsed:true},other]), view = fold(both);
  expect(width(doc)-width(view)).toBeGreaterThanOrEqual(800);
  expect(lineRoute(view,view.lines.find(l => l.id === "mid")!)).toHaveLength(2);
  const one = withSections(both,[section,other]);
  expect(width(fold(one))-width(view)).toBeGreaterThanOrEqual(400);
  expect(withSections(one,[section])).toEqual(doc);
});

it("turns around an obstruction above the section and keeps a vertical pipe intact",() => {
  const barrier = {...newNote("text",[-500,-480],"banner"),width:1000,height:80};
  const doc: Document = {...open,notes:[...open.notes!,barrier],
    lines:[...open.lines,{id:"vertical",from:{point:[-160,-600]},to:{point:[-160,250]},bends:[]}]};
  const next = withSections(doc,[{...section,collapsed:true}]), view = fold(next);
  expect(at(view,"right")[0]-at(view,"left")[0]).toBeLessThan(600);
  const line = view.lines.find(l => l.id === "vertical")!;
  const route = lineRoute(view,line);
  expect(route[0]![0]).toBe(route.at(-1)![0]);
  expect(view.notes![0]!.width).toBe(barrier.width);
  expect(unfold(structuredClone(view),next)).toEqual(next);
});

it("keeps existing small gaps, names, parallel runs and fixed bends",() => {
  const doc: Document = {parts:[{...valve("left",-450),name:"A long valve name"},valve("b",420),valve("c",470)],
    junctions:[{id:"j",at:[320,120]}],lines:[
      {id:"bent",from:{point:[-480,80]},to:{junction:"j"},bends:[[-150,80],[-150,120]]},
      {id:"side",from:{point:[-80,40]},to:{point:[-80,170]},bends:[]},
      {id:"near",from:{point:[-70,40]},to:{point:[-70,170]},bends:[]},
    ]};
  const offsets = closeUp(doc,[region]), view = offsetView(doc,offsets);
  expect(closeUp(structuredClone(doc),[region])).toEqual(offsets);
  expect(at(view,"c")[0]-at(view,"b")[0]).toBe(50);
  expect(at(view,"b")[0]-at(view,"left")[0]).toBeGreaterThanOrEqual(130);
  const [bent,side,near] = view.lines.map(l => lineRoute(view,l));
  expect(bent![1]![0]).toBe(bent![2]![0]);
  expect(side![0]![0]-bent![1]![0]).toBeGreaterThanOrEqual(20);
  expect(near![0]![0]-side![0]![0]).toBe(10);
  expect(offsets.bends?.bent).toHaveLength(2);
  expect(offsetView(view,offsets,doc)).toEqual(doc);
});

it("shrinks the edges of an open outline around its contents",() => {
  const outer = {...edge("outer",-520),width:1300,height:800,at:[-520,-400] as Vec};
  const doc = {...open,notes:[...open.notes!,outer]};
  const next = withSections(doc,[{...section,collapsed:true},{id:"visible",name:"Outside",members:["left","far"],collapsed:false,outline:"outer"}]);
  const view = fold(next), frame = noteBounds(view.notes![0]!);
  expect(view.notes![0]!.width).toBeLessThan(outer.width-400);
  for (const p of view.parts) {
    const r = partBounds(p,view);
    expect(r.x0).toBeGreaterThan(frame.x0); expect(r.x1).toBeLessThan(frame.x1);
    expect(r.y0).toBeGreaterThan(frame.y0); expect(r.y1).toBeLessThan(frame.y1);
  }
  expect(unfold(structuredClone(view),next)).toEqual(next);
});

it("moves generated outlines with their members and keeps new notes and junctions at the drop point",() => {
  const group = {id:"pair",name:"Outlet",members:["right","far"],collapsed:false};
  const next = withSections(open,[{...section,collapsed:true},group]);
  const view = fold(next), x = at(view,"right")[0];
  const frame = visibleFootprint(view,sectionLayout(next).sections.get("pair")!);
  expect(frame.x0).toBe(partBounds(view.parts.find(p => p.id === "right")!,view).x0-10);
  const note = newNote("text",[x,100],"text"), joint = {id:"tee",at:[x,60] as Vec};
  const line = {id:"branch",from:{junction:"tee"},to:{point:[x+150,60] as Vec},bends:[]};
  const added = unfold({...view,notes:[note],junctions:[joint],lines:[...view.lines,line]},next);
  expect(added.closeUp?.at?.text).toEqual(next.closeUp?.at?.right);
  expect(added.closeUp?.at?.tee).toEqual(next.closeUp?.at?.right);
  expect(fold(added)).toMatchObject({notes:[note],junctions:[joint]});
  expect(fold(added).lines.at(-1)).toEqual(line);
});

it("round trips fixed bends on an outside line and a collapsed boundary separately",() => {
  const outer = {id:"outer",from:{point:[-420,260] as Vec},to:{point:[520,320] as Vec},
    bends:[[400,260],[400,320]] as const};
  const bends = {out:[[140,0],[140,80],[360,80],[360,0]] as const};
  const doc = withSections({...open,lines:[...open.lines,outer]},[{...section,collapsed:true,bends}]);
  expect(doc.closeUp?.bends?.out).toHaveLength(4);
  expect(doc.closeUp?.bends?.outer).toHaveLength(2);
  const view = fold(doc), next = unfold(structuredClone(view),doc);
  expect(next).toStrictEqual(doc);
  const reset = unfold({...view,lines:view.lines.map(l => l.id === "outer" ? {...l,bends:[]} : l)},doc);
  expect(reset.closeUp?.bends?.outer).toBeUndefined();
  expect(reset.sections![0]!.bends).toEqual(bends);
  expect(reset.closeUp?.bends?.out).toEqual(doc.closeUp?.bends?.out);
});

it("saves compact offsets, opens legacy files without a write, and validates offsets",() => {
  const file = load(JSON.stringify({format:"fluiddraw",version:1,...open,drawingNotes:open.notes,notes:undefined}));
  const saved = edited([{op:"set_section",section:"bank",collapsed:true}],file);
  expect(saved.doc.closeUp?.at?.right).toBeDefined();
  const text = write(saved);
  expect(checkedWrite(saved)).toEqual({ok:true,text});
  expect(load(text).doc).toEqual(saved.doc);
  const legacy = JSON.parse(text);
  delete legacy.closeUp;
  const old = load(JSON.stringify(legacy));
  expect(width(fold(old.doc))).toBe(width(fold(saved.doc)));
  expect(write(old)).not.toContain('"closeUp"');
  expect(edited([{op:"set_section",section:"bank",name:"New"}],old).doc.closeUp).toEqual(saved.doc.closeUp);
  expect(renderSvg(old)).toBe(renderSvg(saved));
  expect(renderSvg(saved,undefined,undefined,undefined,undefined,undefined,"open")).toBe(renderSvg(file));
  for (const bad of [null,{at:{right:[0]}},{at:{right:[11,0]}},{at:{missing:[0,0]}},{size:{frame:[-600,0]}},
    {bends:{out:[[0,"x"]]}},{bends:{out:[[10,0]]}},{from:{out:[-10,0]}}])
    expect(read(JSON.stringify({...legacy,closeUp:bad})).ok).toBe(false);
});

it("closes a 1,500-part drawing with names and straight pipes in under 150 ms",() => {
  const parts: Part[] = [], lines = [];
  for (let y = 0; y < 30; y++) for (let x = 0; x < 50; x++) {
    const id = "p"+parts.length;
    if (x) lines.push(pipe("l"+parts.length,parts.at(-1)!.id,id));
    parts.push({...valve(id,(x-25)*120+(x < 25 ? -300 : 300),(y-15)*100),number:parts.length+1});
  }
  const sample: Document = {parts,lines,junctions:[]};
  const times = Array.from({length:7},() => {
    const doc = structuredClone(sample), start = performance.now();
    const offsets = closeUp(doc,[region]);
    const elapsed = performance.now()-start;
    expect(offsets.at?.p1499?.[0]).toBeLessThanOrEqual(-400);
    return elapsed;
  });
  const first = times[0], median = times.sort((a,b) => a-b)[3]!;
  console.log("1,500-part closeUp, first and median milliseconds",first,median);
  expect(median).toBeLessThan(150);
});
