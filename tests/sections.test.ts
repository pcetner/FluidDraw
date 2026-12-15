import { expect, it, vi } from "vitest";
import { read, write, checkedWrite } from "../src/core/file";
import { describe } from "../src/core/describe";
import { diff } from "../src/core/diff";
import { changeRows } from "../src/core/change-text";
import { addLine, addPart, deleteItems, idSource, insertPart, moveItems, placePart, setEnd, splitLine, teePart } from "../src/core/edit";
import { flowOf } from "../src/core/flow";
import { lineRoute, routesFor } from "../src/core/route";
import { partNames } from "../src/core/names";
import { exportDrawing } from "../src/core/export";
import { pdfExport } from "../src/core/export/pdf";
import { problems } from "../src/core/problems";
import { operations } from "../src/core/operations";
import { cleanSections, fold, joinDroppedParts, sectionLayout, unfold, withSections } from "../src/core/section";
import { renderSvg } from "../src/core/svg";
import { portWays } from "../src/core/section-ports";
import { boxDrawing } from "../src/core/section-drawing";
import { newNote } from "../src/core/notes";
import type { Document, Part, Section } from "../src/core/model";
import { load, edited } from "./access-fixtures";
import { randomDocuments } from "./random-ops";
import skid from "../examples/filter-skid.fluid.json?raw";

const file = load(skid);
const note = {...newNote("rectangle",[340,-80],"frame"),width:380,height:150,text:"Filter bank"};
const s: Section = {id:"bank",name:"Filter bank",outline:"frame",members:["p4","p5","p6","p7","p8"],collapsed:true,
  portNames:{l11:"Feed",l6:"Return"}};
const doc = {...file.doc,notes:[note,newNote("text",[400,-20],"note")],sections:[s]};
const selected = (id: string) => ({parts:[id],lines:[],junctions:[]});

it("folds the internal tees and notes and keeps the two edge tees outside",() => {
  const view = fold(doc), info = sectionLayout(doc).sections.get(s.id)!;
  expect(view.parts.map(p => p.id)).toEqual(["p1","p2","p3","p9","bank"]);
  expect(view.junctions.map(j => j.id).sort()).toEqual(["j3","j4"]);
  expect(view.notes).toEqual([]);
  expect(info.boundary.map(b => [b.line.id,b.which,b.side])).toEqual([["l11","to","left"],["l6","from","right"]]);
  expect(view.lines.find(l => l.id === "l11")?.to).toEqual({part:"bank",port:"l11"});
  expect(addLine(view,"extra",{part:"bank",port:"l11"},{point:[20,70]})).toEqual({ok:false,reason:"section-port"});
  expect(fold(doc)).toBe(view);
  expect(unfold(view,doc)).toBe(doc);
});

it("keeps a pipe between two collapsed sections attached to its own port at each end",() => {
  const [right] = branch.sections!;
  const doc = withSections(branch,[right!,{id:"other",name:"Other",members:["left"],collapsed:true,portNames:{pipe:"Out"}}]);
  const view = fold(doc);
  expect(view.lines).toMatchObject([{from:{part:"other",port:"pipe"},to:{part:"s",port:"pipe"}}]);
  const next = unfold(insertPart(addPart(view,valve("new",150)),"new","pipe",[150,0],idSource())!,doc);
  expect(next.lines).toMatchObject([{id:"pipe",from:{part:"left"},to:{part:"new"}},{id:"l1",from:{part:"new"},to:{part:"right"}}]);
  expect(next.sections?.map(s => s.portNames)).toEqual([{l1:"Feed"},{pipe:"Out"}]);
});

it("translates the hidden contents on the grid and keeps unedited routes",() => {
  const view = fold(doc), moved = unfold(moveItems(view,selected("bank"),[27,-42]),doc);
  expect(moved.sections![0]!.box!.at).toEqual(sectionLayout(doc).sections.get("bank")!.box.at.map((n,i) => n+(i ? -40 : 30)));
  const {owner} = sectionLayout(doc);
  for (const items of [doc.parts,doc.notes,doc.junctions]) for (const item of items) {
    const next = [...moved.parts,...moved.notes!,...moved.junctions].find(p => p.id === item.id)!;
    expect(next.at).toEqual(owner.has(item.id) ? [item.at[0]+30,item.at[1]-40] : item.at);
  }
  expect(moved.lines).toEqual(doc.lines);
});

const valve = (id: string,x: number): Part => ({id,type:"ball-valve",at:[x,0],angle:0});
const branch: Document = {parts:[valve("left",0),valve("right",400)],junctions:[],
  lines:[{id:"pipe",from:{part:"left",port:"b"},to:{part:"right",port:"a"},bends:[]}],
  sections:[{id:"s",name:"Group",members:["right"],collapsed:true,portNames:{pipe:"Feed"}}]};

it("places a port on the edge where an automatic pipe turns around an obstacle",() => {
  const outline = {...newNote("rectangle",[-30,-12],"edge"),width:240,height:24};
  const doc = {...branch,notes:[outline],parts:[...branch.parts,valve("obstacle",100)],
    sections:[{id:"s",name:"Inlet",members:["left"],collapsed:true,outline:"edge"}]};
  const port = sectionLayout(doc).sections.get("s")!.ports[0]!;
  expect(Math.abs(port.direction[1])).toBe(1);
});

it("spaces named ports across the top edge and uses the extra width when resized",() => {
  const members = ["a","b"], parts = members.map((id,i) => ({...valve(id,120*i),angle:90 as const}));
  const section = {id:"g",name:"Manifold",members,collapsed:true,portNames:{inlet:"Water supply",outlet:"Cooling return"}};
  const doc: Document = {parts,junctions:[],sections:[section],lines:parts.map((p,i) => ({
    id:i ? "outlet" : "inlet",from:{part:p.id,port:"a"},to:{point:[p.at[0],-200]},bends:[],
  }))};
  const layout = sectionLayout(doc).sections.get("g")!;
  expect(layout.ports.map(p => p.direction)).toEqual([[0,-1],[0,-1]]);
  const gap = (info: typeof layout) => info.ports[1]!.at[0]-info.ports[0]!.at[0];
  expect(gap(layout)).toBeGreaterThan(60);
  const wide = withSections(doc,[{...section,box:{...layout.box,width:layout.box.width+160}}]);
  expect(gap(sectionLayout(wide).sections.get("g")!)).toBeGreaterThan(gap(layout));
});

it("preserves each section's saved route on a shared boundary during an unrelated edit",() => {
  const bends = [[100,0],[100,100],[300,100],[300,0]] as const;
  const doc = withSections(branch,[{...branch.sections![0]!,bends:{pipe:bends}},
    {id:"other",name:"Other",members:["left"],collapsed:true}]);
  const extra = valve("extra",700);
  expect(unfold(addPart(fold(doc),extra),doc)).toEqual(addPart(doc,extra));
});

it("translates a fixed boundary route when both ends are moved together",() => {
  const bends = [[100,0],[100,100],[300,100],[300,0]] as const;
  const doc = {...branch,lines:branch.lines.map(l => ({...l,bends}))};
  const both = (parts: string[]) => ({parts,lines:[],junctions:[]});
  const next = unfold(moveItems(fold(doc),both(["left","s"]),[50,80]),doc);
  expect(next.lines).toEqual(moveItems(doc,both(["left","right"]),[50,80]).lines);
});

it("restores the inner endpoint and port caption when an insertion or tee gives the boundary a new pipe ID",() => {
  const base = fold(branch);
  const inserted = insertPart(addPart(base,valve("new",150)),"new","pipe",[150,0],idSource())!;
  const split = splitLine(base,"pipe",[150,0],idSource())!.doc;
  const tap: Part = {id:"tap",type:"pressure-gauge",at:[150,-40],angle:0};
  const tee = teePart(addPart(base,tap),"tap","pipe",[150,0],idSource())!;
  for (const edit of [inserted,split,tee]) {
    const next = unfold(edit,branch);
    const line = next.lines.find(l => "part" in l.to && l.to.part === "right")!;
    expect(line.id).not.toBe("pipe");
    expect(line.to).toEqual(branch.lines[0]!.to);
    expect(next.sections![0]!.portNames).toEqual({[line.id]:"Feed"});
    expect(next.lines.some(l => [l.from,l.to].some(e => "part" in e && e.part === "s"))).toBe(false);
  }
});

it("keeps a port name with its inner endpoint after a split in the open drawing",() => {
  const doc = withSections(branch,branch.sections!.map(s => ({...s,collapsed:false})));
  const next = insertPart(addPart(doc,valve("new",150)),"new","pipe",[150,0],idSource())!;
  expect(cleanSections(next,doc).sections![0]!.portNames).toEqual({l1:"Feed"});
});

it("keeps the corners of a pipe ahead of its open end, with the sub-schematic open or collapsed",() => {
  const at = (y: number) => ({point:[0,y] as const,use:"supply" as const});
  for (const collapsed of [false,true]) {
    const doc: Document = {parts:[{...valve("a",0),at:[140,280],angle:90},{...valve("b",0),at:[60,320]}],junctions:[],
      lines:[{id:"air",from:at(0),to:{part:"a",port:"a"},bends:[[0,50],[140,50]]},{id:"in",from:{part:"a",port:"b"},to:{part:"b",port:"b"},bends:[]}],
      sections:[{id:"s",name:"Skid",members:["a","b"],collapsed}]};
    const move = (y: number) => {
      const view = collapsed ? fold(doc) : doc, moved = setEnd(view,"air","from",{point:[0,y]});
      if (!moved.ok) throw new Error("No move");
      return (collapsed ? unfold(moved.doc,doc) : moved.doc).lines[0]!;
    };
    // The end stays before the corner, so the corner stays.
    expect(move(30)).toMatchObject({from:at(30),bends:[[0,50],[140,50]]});
    expect(move(60)).toMatchObject({from:at(60),bends:[[0,110],[140,110]]});
    // The corners have no space before the valve. The pipe goes back to the automatic route.
    expect(move(240)).toMatchObject({from:at(240),bends:[]});
  }
});

it("moves the corners of a whole pipe by the same distance as the pipe",() => {
  const doc: Document = {parts:[],junctions:[],lines:[{id:"l",from:{point:[0,0]},to:{point:[140,280]},bends:[[0,50],[140,50]]}]};
  for (const y of [-100,-40,60,200]) expect(moveItems(doc,{parts:[],junctions:[],lines:["l"]},[0,y]).lines[0]!.bends).toEqual([[0,50+y],[140,50+y]]);
});

it("keeps a port name for the next pipe at the same port, with the sub-schematic open or collapsed",() => {
  const only = (id: string) => ({parts:[],lines:[id],junctions:[]}), right = branch.lines[0]!.to;
  for (const collapsed of [false,true]) {
    const doc = withSections(branch,branch.sections!.map(s => ({...s,collapsed})));
    const without = collapsed ? unfold(deleteItems(fold(doc),only("pipe")),doc) : deleteItems(doc,only("pipe"));
    expect(without.lines).toEqual([]);
    const open = withSections(without,without.sections!.map(s => ({...s,collapsed:false})));
    const kept = read(write({...file,states:[{...file.states[0]!,set:{}}],doc:open}));
    if (!kept.ok) throw new Error(kept.problems.join());
    const base = kept.file.doc, added = addLine(base,"again",{part:"left",port:"b"},right);
    if (!added.ok) throw new Error("No pipe");
    expect(cleanSections(added.doc,base).sections![0]!.portNames).toEqual({again:"Feed"});
    // The name goes with its part.
    expect(deleteItems(base,selected("right")).sections ?? []).toEqual([]);
  }
});

it("keeps folded bends separate from the member route",() => {
  const doc = {...branch,lines:branch.lines.map(l => ({...l,bends:[[90,0],[90,80],[320,80],[320,0]] as const}))};
  const view = fold(doc), bends = [[100,0],[100,-60],[320,-60],[320,0]] as const;
  const next = unfold({...view,lines:view.lines.map(l => ({...l,bends}))},doc);
  expect(next.lines).toEqual(doc.lines);
  expect(fold(next).lines[0]!.bends).toEqual(bends);
  const removed = deleteItems(next,selected("right"));
  expect(removed.sections).toBeUndefined();
});

it("joins only dropped unassigned parts wholly within an open rectangle",() => {
  const open = withSections(doc,[{...s,collapsed:false}]);
  const dropped = (base: Document,at: Part["at"]) => joinDroppedParts(placePart(base,"p2",at),base,["p2"]);
  expect(dropped(open,[410,40]).sections![0]!.members).toContain("p2");
  expect(dropped(open,[340,40]).sections![0]!.members).not.toContain("p2");
  expect(dropped(doc,[410,40]).sections![0]!.members).not.toContain("p2");
  const {outline:_outline,...plain} = s;
  expect(dropped(withSections(doc,[{...plain,collapsed:false}]),[410,40]).sections![0]!.members).not.toContain("p2");
});

it("resolves the same boundary paths as routing the entire drawing",() => {
  for (let seed = 1; seed <= 8; seed++) for (const original of randomDocuments(seed).slice(-2)) {
    const doc = structuredClone(original), selected = new Set(doc.lines.filter((_,i) => i % 2 === 0));
    const routes = routesFor(doc,selected);
    for (const [i,line] of doc.lines.entries()) {
      const path = lineRoute(original,original.lines[i]!);
      if (selected.has(line)) expect(routes.get(line)).toEqual(path);
      expect(lineRoute(doc,line)).toEqual(path);
    }
  }
});

it("round trips random drawings, including an independent edit and a move outside",() => {
  for (let seed = 1; seed <= 20; seed++) for (const d of randomDocuments(seed).slice(-4)) {
    const members = d.parts.filter((_,i) => i % 2 === 0).map(p => p.id);
    if (!members.length) continue;
    const group = {id:"group",name:"Group",members,collapsed:false}, open = withSections(d,[group]);
    const doc = withSections(open,[{...group,collapsed:true}]), view = fold(doc);
    expect(unfold(view,doc)).toBe(doc);
    expect(withSections(doc,[group])).toStrictEqual(open);
    expect(withSections(doc,[])).toEqual(d);
    expect(unfold(structuredClone(view),doc)).toEqual(doc);
    expect(unfold({...view,atmosphericPressure:"13 psia"},doc)).toEqual({...doc,atmosphericPressure:"13 psia"});
    const part = valve("extra",1200);
    const added = unfold(addPart(view,part),doc);
    expect(fold(added).parts.find(p => p.id === part.id)).toEqual(part);
    expect(added.parts.slice(0,-1)).toEqual(doc.parts);
    const outside = doc.parts.find(p => !members.includes(p.id));
    if (outside) {
      const [dx,dy] = doc.closeUp?.at?.[outside.id] ?? [0,0];
      const moved = unfold(placePart(view,outside.id,[1000,1000]),doc);
      expect(moved.parts).toEqual(placePart(doc,outside.id,[1000-dx,1000-dy]).parts);
      expect(moved.closeUp?.at).toEqual(doc.closeUp?.at);
    }
  }
});

it("leaves flow, names, checks and exchange files intact in every state",() => {
  const closed = {...file,doc}, open = {...file,doc:withSections(doc,[{...s,collapsed:false}])};
  expect(checkedWrite(closed).ok).toBe(true);
  expect(partNames(doc,file)).toEqual(partNames(open.doc,file));
  expect(problems(closed)).toEqual(problems(open));
  vi.useFakeTimers({toFake:["Date"]});
  try { for (const state of file.states) {
    expect(flowOf(closed,state.id)).toEqual(flowOf(open,state.id));
    for (const format of ["epanet","dexpi","proteus"] as const) {
      const a = exportDrawing(closed,format,{state:state.id}), b = exportDrawing(open,format,{state:state.id});
      const uri = /urn:fluiddraw:[0-9a-f]{32}/g;
      expect(a.text.replace(uri,"urn:fluiddraw:test")).toBe(b.text.replace(uri,"urn:fluiddraw:test"));
      expect(a.notes).toEqual(b.notes);
    }
  } } finally { vi.useRealTimers(); }
  expect(renderSvg(closed)).toContain('data-part-path="bank"');
  expect(renderSvg(closed)).not.toContain('data-part-path="p5"');
  expect(renderSvg(closed,undefined,undefined,undefined,undefined,undefined,"open")).toBe(renderSvg(open));
});

it("describes, edits and validates sections through the shared operation schema",() => {
  const group = edited([{op:"make_section",id:"bank",outline:note.id}],{...file,doc:{...file.doc,notes:[note]}});
  expect(group.doc.sections![0]).toEqual({...s,collapsed:false,portNames:undefined});
  const next = edited([{op:"set_section",section:"bank",collapsed:true,portNames:{l11:"In"}}],group);
  expect(describe(next)).toContain("Its boundary pipes are l11, l6.");
  expect(diff(group,next).map(d => d.entity)).toEqual(["section","section"]);
  expect(changeRows(group,next).map(r => r.text)).toContain("Collapsed the sub-schematic Filter bank.");
  expect(edited([{op:"remove_section",section:"bank"}],next).doc.sections).toBeUndefined();
  expect(edited([{op:"set_section",section:"bank",members:[]}],next).doc.sections).toBeUndefined();
  expect(operations(next,[{op:"make_section",id:"bad",members:["p5"]}]).ok).toBe(false);
  expect(read(write(next))).toMatchObject({ok:true,file:{doc:next.doc}});
  expect(write(file)).toBe(skid.replaceAll("\r\n","\n"));
});

it("folds a 300-part drawing in under 10 ms and reuses the view",() => {
  const parts = Array.from({length:300},(_,i) => valve("p"+i,i*100));
  const doc: Document = {parts,junctions:[],lines:parts.slice(1).map((p,i) => ({id:"l"+i,from:{part:parts[i]!.id,port:"b"},to:{part:p.id,port:"a"},bends:[]})),
    sections:Array.from({length:15},(_,i) => ({id:"group"+i,name:"Bank "+i,collapsed:true,members:parts.filter((_,n) => n % 15 === i).map(p => p.id)}))};
  const measure = () => {
    const fresh = structuredClone(doc), start = performance.now(), view = fold(fresh), elapsed = performance.now()-start;
    expect(view.parts).toHaveLength(15); expect(fold(fresh)).toBe(view); return elapsed;
  };
  const first = measure();
  const times = Array.from({length:21},measure).sort((a,b) => a-b);
  console.log("300-part fold, first and median milliseconds",first,times[10]);
  expect(times[10]).toBeLessThan(10);
});

it("takes in a supply manifold in the footprint, so one pipe crosses the border",() => {
  const j = (id: string,y: number) => ({id,at:[40,y] as const}), pumps = ["a","b","c"];
  const doc: Document = {parts:[valve("source",-200),...pumps.map((id,i) => ({...valve(id,100),at:[100,60*i] as const}))],
    junctions:pumps.map((id,i) => j("j"+id,60*i)),
    lines:[{id:"in",from:{part:"source",port:"b"},to:{junction:"ja"},bends:[]},
      ...pumps.map(id => ({id:"to-"+id,from:{junction:"j"+id},to:{part:id,port:"a"},bends:[]})),
      {id:"ab",from:{junction:"ja"},to:{junction:"jb"},bends:[]},{id:"bc",from:{junction:"jb"},to:{junction:"jc"},bends:[]}],
    notes:[{...newNote("rectangle",[0,-40],"edge"),width:200,height:220}],
    sections:[{id:"s",name:"Pumps",members:pumps,collapsed:true,outline:"edge"}]};
  expect(fold(doc).lines.map(l => l.id)).toEqual(["in"]);
  expect(unfold(moveItems(fold(doc),selected("s"),[40,0]),doc).junctions.map(j => j.at)).toEqual([[80,0],[80,60],[80,120]]);
});

it("draws the parts of collapsed sections in a PDF only on request",() => {
  const text = (sections?: "open" | "saved") => pdfExport({...file,doc},{date:new Date(2026,0,1),...(sections && {sections})}).bytes.length;
  expect(text()).toBe(text("saved"));
  expect(text("open")).toBeGreaterThan(text("saved"));
});

it("marks each port of a collapsed section with the way of the fluid in all states",() => {
  const file = read(JSON.stringify({format:"fluiddraw",version:1,title:"Ways",
    parts:[{id:"t",type:"tank",at:[0,0]},{id:"v",type:"ball-valve",at:[200,0]},{id:"w",type:"ball-valve",at:[200,200]}],
    lines:[{id:"in",from:{point:[100,0],use:"supply"},to:{part:"v",port:"a"}},{id:"out",from:{part:"v",port:"b"},to:{point:[300,0],use:"drain"}},
      {id:"idle",from:{part:"w",port:"b"},to:{point:[300,200]}}],
    states:[{id:"s1",name:"Closed",set:{v:"closed"}},{id:"s2",name:"Open",set:{v:"open"}}],
    sections:[{id:"s",name:"Valves",members:["v","w"],collapsed:true,portNames:{in:"Feed"}}]}));
  if (!file.ok) throw new Error(file.problems.join());
  const ways = portWays(file.file);
  expect(Object.fromEntries(ways)).toEqual({"s in":"in","s out":"out"});
  const marks = boxDrawing(file.file.doc,sectionLayout(file.file.doc).sections.get("s")!,14,ways,() => "blue");
  const corners = marks.filter(m => m.tag === "polygon").map(m => String(m.attrs.points).split(" ").length);
  expect(corners.sort()).toEqual([3,3,4]);
  const open = {...file.file,doc:{...file.file.doc,sections:file.file.doc.sections!.map(s => ({...s,collapsed:false}))}};
  expect(portWays(open).size).toBe(0);
});
