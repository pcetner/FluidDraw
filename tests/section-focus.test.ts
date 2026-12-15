import { readFileSync } from "node:fs";
import { beforeAll, expect, it, vi } from "vitest";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import { makeUse, uses } from "../src/core/child";
import { addLine, addPart, insertPart, joinLooseEnds, moveItems, setEnd, splitLine } from "../src/core/edit";
import { looseEnds } from "../src/core/connect";
import { exitId } from "../src/core/section-end";
import { lineRoute } from "../src/core/route";
import { partBounds, rectsOverlap } from "../src/core/geometry";
import { childLink, findPart, type Document, type Part, type Section } from "../src/core/model";
import { newNote, replaceNote } from "../src/core/notes";
import { configurePart } from "../src/core/part-settings";
import { cleanSections, fold, sectionLayout, withSections } from "../src/core/section";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { focusSource, focusView, unfocus } from "../src/core/section-focus";
import { exitLabel } from "../src/core/section-exits";
import { wayKey } from "../src/core/section-ports";
import { App } from "../src/editor/app";
import { deleteSelection, flipSelection, selectAll, turnSelection } from "../src/editor/actions";
import { copySelection, duplicateSection, paste } from "../src/editor/clipboard";
import { findTarget, planConnect, reconnectPlan } from "../src/editor/drag-lines";
import { newPart } from "../src/editor/drag-parts";
import { Drawings } from "../src/editor/drawings";
import { pageFlow, pageWays } from "../src/editor/flow-actions";
import { hitTest } from "../src/editor/hit";
import { renamePart } from "../src/editor/name-actions";
import { compareRevisions, finishComparison } from "../src/editor/revision-actions";
import { assignMembers, revealItem, ungroup } from "../src/editor/section-actions";
import { addPartAt } from "../src/editor/selection-actions";
import { setPositions } from "../src/editor/state-actions";
import { copyTo, saveDrafts, startCopy } from "../src/editor/value-actions";
import { memoryStore } from "../src/editor/store";
import { Tabs } from "../src/editor/tabs";
import { edited, load } from "./access-fixtures";
import { apply, randomOps } from "./random-ops";
import skid from "../examples/filter-skid.fluid.json?raw";

beforeAll(() => { globalThis.requestAnimationFrame = () => 1; });
const file = load(skid);
const frame = {...newNote("rectangle",[340,-80],"frame"),width:380,height:150};
const bank: Section = {id:"bank",name:"Filter bank",outline:frame.id,members:["p4","p5","p6","p7","p8"],
  collapsed:true,portNames:{l11:"Feed",l6:"Return"}};
const other: Section = {id:"other",name:"Upstream",members:["p1","p2"],collapsed:true};
function drawing(collapsed = true) {
  const notes = [frame,newNote("text",[400,-50],"text"),newNote("text",[950,90],"outside")];
  return withSections({...file.doc,notes},[{...bank,collapsed},other],file);
}
function open(doc = drawing()) {
  const app = new App();
  app.load({...file,doc});
  app.setFocus(bank.id);
  return app;
}
const ids = (list: readonly {id:string}[]) => list.map(i => i.id);
const selected = (id: string) => ({parts:[id],lines:[],junctions:[]});
function checkFile(app: App) {
  const text = write(app.file()), result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  expect(result.file.doc).toEqual(app.doc);
  expect(checkedWrite(app.file()).ok).toBe(true);
  expect(focusSource(app.doc)).toBeUndefined();
  for (const line of app.doc.lines) expect(exitId(line.from) ?? exitId(line.to)).toBeUndefined();
}

function addOutsideItems(app: App) {
  const note = newNote("text",[1800,600],"added"), loose = app.ids("line");
  const line = addLine(app.canvasDoc,loose,{part:"p6",port:"b"},{point:[900,300]});
  if (!line.ok) throw new Error(line.reason);
  app.commit({...line.doc,notes:[...line.doc.notes!,note]});
  const split = splitLine(app.canvasDoc,"l6",[750,20],app.ids)!;
  app.commit(split.doc);
  return [note.id,loose,split.junction];
}

it("saves outside notes, loose ends and split junctions through reload, revision and child copy",() => {
  const app = open({...drawing(),closeUp:{at:{outside:[-100,0]}}});
  const added = addOutsideItems(app);
  const saved = load(write(app.file())), issued = load(write(saveRevision(saved,{label:"A"})));
  const parent = newSchematic(), part = makeUse(parent,issued,"A","skid",[0,0]);
  const system = load(write({...parent,doc:{...parent.doc,parts:[part]}}));
  for (const {doc} of [saved,revisionCopy(issued,"A"),uses(system)[0]![childLink].copy]) {
    const layout = sectionLayout(doc), view = focusView(doc,bank.id);
    expect(added.map(id => layout.owner.get(id))).toEqual(["bank","bank","bank"]);
    expect(layout.sections.get("bank")!.ports).toHaveLength(2);
    expect(view.notes!.at(-1)!.at).toEqual([1800,600]);
    expect(looseEnds(view).map(e => e.at)).toEqual([[900,300]]);
    expect(ids(view.junctions)).toContain(added[2]);
    expect(ids(fold(doc).notes!)).not.toContain("added");
    expect(doc.closeUp?.at?.added).toBeUndefined();
  }
  checkFile(app);
});

it("keeps a note and tee in view when moving parts shrinks the footprint",() => {
  const {outline:_frame,...group} = bank;
  const app = open({...drawing(),sections:[group,other],notes:[newNote("text",[380,-40],"near")],
    lines:file.doc.lines.map(l => l.id === "l8" ? {...l,to:{part:"p9",port:"a"}} : l)});
  expect(ids(app.canvasDoc.junctions)).toContain("j1");
  expect(ids(app.canvasDoc.notes!)).toContain("near");
  app.commit(moveItems(app.canvasDoc,{...selected("p4"),parts:["p4","p7"]},[200,0]));
  const reopened = open(load(write(app.file())).doc);
  expect(ids(reopened.canvasDoc.notes!)).toContain("near");
  expect(ids(reopened.canvasDoc.junctions)).toContain("j1");
  checkFile(app);
});

it("validates extra members, removes stale entries and leaves old sections unchanged",() => {
  const app = open(), original = write(load(write(app.file())));
  expect(write(load(original))).toBe(original);
  const invalid = (extraMembers: unknown, second: Section = other) =>
    read(JSON.stringify({...JSON.parse(original),sections:[{...bank,extraMembers},second]}));
  for (const bad of ["text",["unknown"],["p4"],["l6"],["text","text"]]) expect(invalid(bad).ok).toBe(false);
  expect(invalid(["text"],{...other,extraMembers:["text"]}).ok).toBe(false);
  expect(invalid(["text"],{...other,extraMembers:["frame"]}).ok).toBe(false);
  app.commit({...app.canvasDoc,notes:[...app.canvasDoc.notes!,newNote("text",[390,-50],"inside")]});
  expect(app.doc.sections![0]).toEqual(bank);
  const note = newNote("text",[1800,600],"added");
  app.commit({...app.canvasDoc,notes:[...app.canvasDoc.notes!,note]},[note.id]);
  expect(app.doc.sections![0]!.extraMembers).toEqual([note.id]);
  deleteSelection(app);
  expect(app.doc.sections![0]).toEqual(bank);
  expect(write(app.file())).not.toContain("extraMembers");
  checkFile(app);
});

it("accepts extra members in section operations",() => {
  const updated = edited([{op:"set_section",section:"bank",extraMembers:["outside"]}],open().file());
  expect(sectionLayout(updated.doc).owner.get("outside")).toBe("bank");
  const cleared = edited([{op:"set_section",section:"bank",extraMembers:[]}],updated);
  expect(cleared.doc.sections![0]).toEqual(bank);
});

it("cleans deleted notes and junctions and pipes that no longer have loose ends",() => {
  const app = open(), [note,line,junction] = addOutsideItems(app);
  const doc = cleanSections({...app.doc,
    notes:app.doc.notes!.filter(n => n.id !== note),
    junctions:app.doc.junctions.filter(j => j.id !== junction),
    lines:app.doc.lines.map(l => l.id === line ? {...l,to:{part:"p5",port:"in"}} :
      "junction" in l.to && l.to.junction === junction ? {...l,to:{junction:"j4"}} : l)
      .filter(l => !("junction" in l.from && l.from.junction === junction)),
  },app.doc);
  expect(doc.sections![0]!.extraMembers).toBeUndefined();
  expect(checkedWrite({...app.file(),doc}).ok).toBe(true);
});

for (const duplicate of [false,true]) it("remaps extra members in a whole section copy, duplicate = "+duplicate,() => {
  const app = open(), added = addOutsideItems(app);
  app.setFocus(null);
  app.select(["bank"]);
  expect(duplicate ? duplicateSection(app) : copySelection(app) && paste(app)).toBe(true);
  const doc = load(write(app.file())).doc, copy = doc.sections!.at(-1)!;
  expect(copy.extraMembers).toHaveLength(3);
  for (const id of copy.extraMembers!) {
    expect(added).not.toContain(id);
    expect(sectionLayout(doc).owner.get(id)).toBe(copy.id);
  }
  expect(looseEnds(focusView(doc,copy.id))).toHaveLength(1);
  checkFile(app);
});

it("keeps Return at the split after connecting a branch inside the outline",() => {
  const app = open(), before = app.doc;
  const split = splitLine(app.canvasDoc,"l6",[700,20],app.ids)!;
  app.commit(split.doc);
  const boundary = app.doc.lines.find(l => "junction" in l.from && l.from.junction === split.junction)!;
  const pump = addPartAt(app,"pump",[700,180]);
  const branch = addLine(app.canvasDoc,app.ids("line"),{part:pump,port:"in"},{junction:split.junction});
  if (!branch.ok) throw new Error(branch.reason);
  app.commit(branch.doc);
  for (const doc of [app.doc,load(write(app.file())).doc]) {
    const {owner,sections} = sectionLayout(doc);
    expect(owner.get("j4")).toBeUndefined();
    expect(owner.get(split.junction)).toBe("bank");
    expect(sections.get("bank")!.boundary.map(b => b.line.id)).toEqual(["l11",boundary.id]);
    expect(doc.sections![0]!.portNames).toEqual({l11:"Feed",[boundary.id]:"Return"});
    expect(doc.lines.filter(l => ["l13","l14"].includes(l.id))).toEqual(before.lines.filter(l => ["l13","l14"].includes(l.id)));
    const {extraMembers:_extra,...legacy} = doc.sections![0]!;
    expect(sectionLayout({...doc,sections:[legacy,other]}).owner.get("j4")).toBe("bank");
  }
  checkFile(app);
});

it("keeps every visible junction when separating an outside tee splits a group",() => {
  const doc = drawing(), app = open({...doc,lines:doc.lines.map(l =>
    l.id === "l11" ? {...l,from:{part:"p3",port:"out"}} : l)});
  const view = app.canvasDoc;
  const a = app.ids("junction"), b = app.ids("junction");
  const from = {junction:a};
  app.commit({...view,junctions:[...view.junctions,{id:a,at:[700,20]},{id:b,at:[350,20]}],
    lines:[...view.lines.map(l => l.id === "l6" ? {...l,from} : l.id === "l11" ? {...l,to:{junction:b}} : l),
      ...[{junction:b},{part:"p6",port:"b"},{part:"p5",port:"out"},{part:"p4",port:"a"}]
        .map(to => ({id:app.ids("line"),from,to,bends:[]}))]});
  const reread = open(load(write(app.file())).doc);
  expect(ids(reread.canvasDoc.junctions)).toEqual(["j1","j2",a,b]);
  expect(reread.doc.sections![0]!.portNames).toEqual(bank.portNames);
  checkFile(app);
});

it("keeps a loose end in the neighboring section when a split changes its pipe identifier",() => {
  const doc = drawing();
  const app = open({...doc,sections:[bank,{...other,extraMembers:["l6"]}],
    lines:doc.lines.map(l => l.id === "l6" ? {...l,to:{point:[900,20]}} : l)});
  const split = splitLine(app.canvasDoc,"l6",[700,20],app.ids)!;
  app.commit(split.doc);
  const far = app.doc.lines.find(l => "point" in l.to)!;
  expect(app.doc.sections![1]!.extraMembers).toEqual([far.id]);
  expect(looseEnds(focusView(load(write(app.file())).doc,other.id))).toEqual([{line:far.id,which:"to",at:[900,20]}]);
  checkFile(app);
});

it("keeps exits clear of a valve beyond the outline and lets real items win during a drag",() => {
  const app = open(), valve: Part = {id:app.ids("part"),type:"ball-valve",at:[250,20],angle:0};
  const preview = addPart(app.canvasDoc,valve);
  expect(hitTest(preview,valve.at,1)).toMatchObject({kind:"part",id:valve.id});
  const p = {page:[270,20] as const,alt:false};
  expect(findTarget(app,preview,p)).toMatchObject({kind:"port",end:{part:valve.id,port:"b"}});
  expect(planConnect(app,preview,{junction:"j1"},[460,20],p).commit()?.ok).toBe(true);
  app.commit(preview);
  const view = app.canvasDoc;
  expect(hitTest(view,valve.at,1)).toMatchObject({kind:"part",id:valve.id});
  for (const exit of focusSource(view)!.exits.values())
    expect(rectsOverlap(exit.box,partBounds(valve,view))).toBe(false);
});

for (const duplicate of [false,true]) it("omits exit pipes when copying focused contents, duplicate = "+duplicate,() => {
  const app = open(), before = app.doc;
  selectAll(app);
  expect(duplicate ? duplicateSection(app) : copySelection(app) && paste(app)).toBe(true);
  expect(app.doc.lines).toHaveLength(before.lines.length+6);
  expect(looseEnds(app.doc)).toEqual([]);
  checkFile(app);
  app.undo(); expect(app.doc).toBe(before);
});

it("does not paste a junction left without any pipe after omitting exits",() => {
  const doc = drawing();
  const app = open({...doc,sections:[{...bank,extraMembers:["j4"]},other],
    lines:doc.lines.map(l => l.id === "l6" ? {...l,from:{part:"p3",port:"out"}} : l)});
  selectAll(app);
  expect(duplicateSection(app)).toBe(true);
  checkFile(app);
});

it("reports shared history steps only when the focus view stays the same",() => {
  const app = open(), message = vi.fn();
  app.message = message;
  app.setFocus(null);
  app.commit(moveItems(app.doc,selected("p9"),[0,-50]));
  app.setFocus("bank");
  app.undo(); app.redo();
  expect(message.mock.calls).toEqual([["Undid a change in another part of the drawing."],["Redid a change in another part of the drawing."]]);
  message.mockClear();
  app.commit(moveItems(app.canvasDoc,selected("p4"),[0,50]));
  app.undo(); app.redo();
  setPositions(app,[findPart(app.doc,"p4")!],() => "closed",app.stateId);
  app.undo(); app.redo();
  expect(message).not.toHaveBeenCalled();
});

it("reports undo of the first note in another part of the drawing",() => {
  const {outline:_outline,...section} = bank;
  const app = open({...file.doc,sections:[section]});
  app.setFocus(null);
  app.commit({...app.doc,notes:[newNote("text",[1800,600],"remote")]});
  app.setFocus(bank.id);
  const message = app.message = vi.fn();
  app.undo();
  expect(message).toHaveBeenCalledWith("Undid a change in another part of the drawing.");
});

it("opens the main tab at the exit destination or fits the drawing at a junction",async () => {
  const app = new App(), page = {size:() => ({w:1200,h:800}),room:() => ({top:0,left:0,right:0,bottom:0})};
  const drawings = new Drawings(memoryStore(),{
    show(file,opening) { tabs.show(file,opening); },update() { tabs.refresh(); },retitle() {},say() {},
  });
  const tabs = new Tabs(app,drawings,page,() => {});
  await tabs.start();
  const doc = drawing(false);
  await drawings.addFile(write({...file,doc:{...doc,lines:doc.lines.filter(l => l.id !== "l12")}}));
  const main = tabs.active!, fit = app.view;
  app.view = {x:0,y:0,scale:1};
  await tabs.open(main.drawingId,"bank");
  await app.goToExit!("l11");
  expect(tabs.active).toBe(main);
  expect([...app.selection]).toEqual(["p3"]);
  await tabs.open(main.drawingId,"bank");
  await app.goToExit!("l6");
  expect(app.focus).toBeNull();
  expect(app.selection.size).toBe(0);
  expect(app.view).toEqual(fit);
  expect(app.canUndo).toBe(false);
});

it("takes the hidden close button out of the inactive tab's text layout",() => {
  const style = readFileSync("src/editor/style.css","utf8");
  expect(/\.drawing-tab[^{]*\.icon\s*\{[^}]*position:\s*absolute/.test(style)).toBe(true);
});

for (const collapsed of [false,true]) it("shows only the raw contents and both exits, collapsed = "+collapsed,() => {
  const doc = drawing(collapsed), app = open(doc), view = app.canvasDoc;
  expect(view).toBe(focusView(app.doc,bank.id,app.names));
  expect(view).toBe(app.shown);
  expect(view.sections).toBeUndefined();
  expect(view.closeUp).toBeUndefined();
  expect(view.library).toBe(doc.library);
  expect(ids(view.parts)).toEqual(bank.members);
  expect(view.parts).toEqual(doc.parts.filter(p => bank.members.includes(p.id)));
  expect(ids(view.junctions)).toEqual(["j1","j2"]);
  expect(ids(view.notes!)).toEqual(["frame","text"]);
  expect(ids(view.lines)).toEqual(["l11","l4","l7","l5","l9","l6","l8","l10"]);
  const exits = focusSource(view)!.exits;
  expect(exits.size).toBe(2);
  expect(exits.get("l11")!.at[0]).toBeLessThan(frame.at[0]);
  expect(exits.get("l6")!.at[0]).toBeGreaterThan(frame.at[0]+frame.width);
  const ways = pageWays(app,true);
  expect([...exits].map(([id,e]) => exitLabel(e,ways.get(wayKey(bank.id,id))))).toEqual(["From Feed","To Return"]);
  expect(pageFlow(app).lines.l11).toBe("forward");
  expect(looseEnds(view)).toEqual([]);
  for (const {at,line,which} of exits.values()) {
    expect(hitTest(view,at,1)).toEqual({kind:"empty"});
    expect(findTarget(app,view,{page:at,alt:false}).kind).toBe("point");
    const plan = planConnect(app,view,{junction:"j1"},[460,20],{page:at,alt:false});
    expect(plan.preview).toBe(view);
    expect(plan.commit()).toBeNull();
    expect(splitLine(view,line.id,at,app.ids)).toBeUndefined();
    expect(setEnd(view,line.id,which === "to" ? "from" : "to",{point:[0,0]}).ok).toBe(false);
  }
  expect(unfocus(view,app.doc)).toBe(app.doc);
  app.commit(view);
  expect(app.canUndo).toBe(false);
  expect(revealItem(app,"p4")).toBe(false);
  selectAll(app);
  expect([...app.selection].sort()).toEqual(ids([...view.parts,...view.lines,...view.junctions,...view.notes!]).sort());
  app.select(["p1","bank","other","p5"]);
  expect([...app.selection]).toEqual(["p5"]);
  app.setFocus(null);
  expect(app.canvasDoc).toBe(fold(app.doc));
  expect(app.doc).toEqual(doc);
  checkFile(app);
});

it("uses the actual far part across sections and follows only unambiguous junctions",() => {
  const {portNames:_names,...plain} = bank;
  for (const collapsed of [false,true]) {
    const doc = drawing(), lines = doc.lines.filter(l => l.id !== "l12");
    const app = open({...doc,lines,sections:[plain,{...other,collapsed,members:["p1","p2","p3"]}]});
    expect(app.exitAt("l11")).toBe("p3");
    expect(app.exitAt("l6")).toBeUndefined();
    expect(exitLabel(focusSource(app.canvasDoc)!.exits.get("l11")!)).toBe("Check");
    app.setFocus("other");
    expect(app.exitAt("l3")).toBe("p4");
    app.setFocus(null);
    expect(app.exitAt("l3")).toBeUndefined();
  }
});

it("spaces arrows and long captions even when several pipes leave one port",() => {
  for (const angle of [0,90] as const) {
    const part: Part = {id:"a",type:"ball-valve",at:[0,0],angle};
    const lines = [1,2,3].map(i => ({id:"pipe"+i,from:{part:"a",port:"a"},to:{point:angle ? [0,-200] as const : [-200,0] as const},bends:[]}));
    const portNames = Object.fromEntries(lines.map(l => [l.id,"Long port caption "+l.id]));
    const view = focusView({parts:[part],lines,junctions:[],sections:[{...other,members:["a"],portNames}]},"other");
    const exits = [...focusSource(view)!.exits.values()];
    for (const line of view.lines) {
      const route = lineRoute(view,line), last = route.at(-1)!, prior = route.at(-2)!;
      expect(last[angle ? 0 : 1]).toBe(prior[angle ? 0 : 1]);
    }
    for (const a of exits) for (const b of exits) if (a !== b) expect(rectsOverlap(a.box,b.box)).toBe(false);
  }
});

it("repairs the real boundary pipe after a move without moving its far end or outside data",() => {
  const raw = drawing(), bends = [[380,20],[380,90],[360,90],[360,20]] as const;
  const app = open({...raw,lines:raw.lines.map(l => l.id === "l6" ? {...l,bends:[[700,20],[700,90],[720,90],[720,20]]} :
    l.id === "l11" ? {...l,bends} : l)});
  const original = app.doc, expected = moveItems(original,selected("p4"),[0,100]);
  const preview = moveItems(app.canvasDoc,selected("p4"),[0,100]);
  app.show(preview);
  expect(app.shown).toBe(preview);
  app.show(null);
  app.commitDrop(preview,["p4"]);
  expect(app.doc.parts).toEqual(expected.parts);
  const pipe = (d: Document) => d.lines.find(l => l.id === "l11")!;
  expect(pipe(app.doc)).toEqual(pipe(expected));
  expect(pipe(app.doc).from).toBe(pipe(original).from);
  expect(app.doc.sections).toEqual(original.sections);
  expect(app.doc.closeUp).toBe(original.closeUp);
  for (const line of original.lines.filter(l => !["l4","l11"].includes(l.id)))
    expect(app.doc.lines.find(l => l.id === line.id)).toBe(line);
  checkFile(app);
  app.undo(); expect(app.doc).toBe(original);
  app.redo(); expect(pipe(app.doc)).toEqual(pipe(expected));
});

it("joins library drops, direct additions, duplicates and pasted parts in one step each",() => {
  const app = open(), first = app.doc;
  const outside = first.parts.filter(p => !bank.members.includes(p.id));
  const fresh = newPart(app,"ball-valve");
  const plan = fresh.plan([910,310],false);
  app.show(plan.preview);
  expect(ids(app.shown.parts)).toEqual([...bank.members,fresh.id]);
  app.show(null);
  app.commitDrop(plan.commit(),[fresh.id],[fresh.id]);
  expect(app.doc.sections![0]!.members).toContain(fresh.id);
  expect(app.doc.sections![0]!.collapsed).toBe(true);
  const added = app.doc;
  app.undo(); expect(app.doc).toBe(first);
  app.redo(); expect(app.doc).toBe(added);
  app.select([fresh.id]);
  setPositions(app,[findPart(app.doc,fresh.id)!],() => "closed","s2");
  renamePart(app,fresh.id,"Isolation");
  expect(copySelection(app)).toBe(true);
  const before = app.drawing;
  expect(paste(app)).toBe(true);
  const [copy] = app.selection;
  expect(app.doc.sections![0]!.members).toContain(copy);
  expect(app.states[1]!.set[copy!]).toBe("closed");
  expect(findPart(app.doc,copy!)?.at).toEqual([940,340]);
  app.undo(); expect(app.drawing).toBe(before);
  app.redo(); app.select([copy!]);
  expect(duplicateSection(app)).toBe(true);
  expect(app.doc.sections).toHaveLength(2);
  expect(app.canvasDoc.parts).toHaveLength(bank.members.length+3);
  app.select([copy!]); deleteSelection(app);
  expect(findPart(app.doc,copy!)).toBeUndefined();
  expect(app.doc.sections![0]!.members).not.toContain(copy);
  expect(app.states[1]!.set[copy!]).toBeUndefined();
  app.commit(addPart(app.doc,{id:"direct",type:"filter",at:[1000,1000],angle:0}));
  expect(app.doc.sections![0]!.members).toContain("direct");
  expect(app.doc.parts.filter(p => outside.some(old => old.id === p.id))).toEqual(outside);
  expect(app.doc.sections![1]).toBe(first.sections![1]);
  checkFile(app);
});

it("pastes a copied sub-schematic as contents and keeps the original section",() => {
  const app = open(), before = app.drawing;
  selectAll(app);
  expect(copySelection(app)).toBe(true);
  expect(paste(app)).toBe(true);
  expect(app.doc.sections).toHaveLength(2);
  expect(app.canvasDoc.parts).toHaveLength(10);
  expect(app.canvasDoc.junctions).toHaveLength(4);
  expect(app.canvasDoc.notes).toHaveLength(4);
  checkFile(app);
  app.undo(); expect(app.drawing).toBe(before);
});

it("extends saved offsets without subtracting them from raw placements",() => {
  for (const collapsed of [false,true]) {
    const app = open({...drawing(collapsed),closeUp:{at:{p4:[-70,20],p9:[10,0]}}});
    const added = addPartAt(app,"ball-valve",[390,90]);
    expect(findPart(app.doc,added)!.at).toEqual([390,90]);
    expect(app.doc.closeUp?.at?.[added]).toEqual([-70,20]);
    if (!collapsed) expect(findPart(fold(app.doc),added)?.at).toEqual([320,110]);
    checkFile(app);
  }
});

it("keeps a new note and a split junction outside the frame through moves, later edits and history",() => {
  const app = open(), view = app.canvasDoc, note = newNote("text",[1800,600],"added");
  app.commit({...view,notes:[...view.notes!,note]},[note.id]);
  const split = splitLine(app.canvasDoc,"l6",[750,20],app.ids)!;
  app.commit(split.doc);
  expect(app.canvasDoc.notes).toContainEqual(note);
  expect(ids(app.canvasDoc.junctions)).toContain(split.junction);
  const boundary = sectionLayout(app.doc).sections.get(bank.id)!.boundary.find(b => b.line.id !== "l11")!;
  expect(boundary.line.to).toEqual({junction:"j4"});
  expect(app.doc.sections![0]!.portNames![boundary.line.id]).toBe("Return");
  const move = {parts:[],junctions:[split.junction],lines:[],notes:[note.id]};
  app.commit(moveItems(app.canvasDoc,move,[0,80]));
  app.setFocus(null); app.setFocus(bank.id);
  expect(app.canvasDoc.notes!.at(-1)!.at).toEqual([1800,680]);
  app.undo(); expect(ids(app.canvasDoc.junctions)).toContain(split.junction);
  app.redo(); expect(ids(app.canvasDoc.junctions)).toContain(split.junction);
  checkFile(app);
});

it("keeps new loose ends editable for joining pipes",() => {
  const app = open();
  for (const [part,x] of [["p4",410],["p6",690]] as const) {
    const added = addLine(app.canvasDoc,app.ids("line"),{part,port:"b"},{point:[x,220]});
    if (!added.ok) throw new Error(added.reason);
    app.commit(added.doc);
  }
  const [a,b] = looseEnds(app.canvasDoc);
  expect(a && b).toBeDefined();
  const join = joinLooseEnds(app.canvasDoc,a!.line,a!.which,b!.line,b!.which);
  if (!join.ok) throw new Error(join.reason);
  app.commit(join.doc,undefined,join.joins);
  expect(looseEnds(app.canvasDoc)).toEqual([]);
  checkFile(app);
});

it("keeps the outer end and caption when inserting and deleting a valve on a boundary",() => {
  const doc = drawing();
  const wide = {...frame,width:620};
  const bends = {l6:[[820,0],[820,20]]} as const, offsets = [[-60,0],[-60,0]] as const;
  const app = open({...doc,notes:[wide],sections:[{...bank,bends},other],closeUp:{bends:{l6:offsets}},
    junctions:doc.junctions.map(j => j.id === "j4" ? {...j,at:[1080,20]} : j)});
  const outsideRoute = fold(app.doc).lines.find(l => l.id === "l6")!.bends;
  const valve: Part = {id:app.ids("part"),type:"ball-valve",at:[810,20],angle:0};
  const next = insertPart(addPart(app.canvasDoc,valve),valve.id,"l6",valve.at,app.ids)!;
  expect(next).toBeDefined();
  app.commitDrop(next,[valve.id],[valve.id]);
  const changed = app.doc.lines.find(l => "junction" in l.to && l.to.junction === "j4" && "part" in l.from && l.from.part === valve.id)!;
  expect(changed.id).not.toBe("l6");
  expect(app.doc.sections![0]!.portNames![changed.id]).toBe("Return");
  expect(fold(app.doc).lines.find(l => l.id === changed.id)!.bends).toEqual(outsideRoute);
  checkFile(app);
  deleteSelection(app);
  const restored = app.doc.lines.find(l => l.id === "l6")!;
  expect(restored.to).toEqual({junction:"j4"});
  expect(app.doc.sections![0]!.portNames!.l6).toBe("Return");
  expect(fold(app.doc).lines.find(l => l.id === "l6")!.bends).toEqual(outsideRoute);
  checkFile(app);
});

it("reconnects the inner end, edits line values and preserves a remote branch",() => {
  const app = open(), original = app.doc;
  const reconnect = reconnectPlan(app.canvasDoc,"l11","to",[390,20]);
  const result = reconnect(app,{page:[460,20],alt:false}).commit();
  if (!result?.ok) throw new Error("Could not connect to the inlet junction.");
  app.commit(result.doc,["l11"],result.joins);
  expect(app.doc.lines.find(l => l.id === "l11")).toMatchObject({from:{junction:"j3"},to:{junction:"j1"}});
  const draft = {text:"Steel",initialText:"",marks:[]};
  expect(saveDrafts(app,app.selected(),"material",[draft])).toBeUndefined();
  expect(app.doc.lines.find(l => l.id === "l11")?.material?.[0]?.value).toBe("Steel");
  expect(app.doc.lines.find(l => l.id === "l3")).toBe(original.lines.find(l => l.id === "l3"));
  checkFile(app);
});

it("retains focused placements after moving the collapsed box in the main view",() => {
  const app = open(), note = newNote("text",[1400,600],"offside");
  app.commit({...app.canvasDoc,notes:[...app.canvasDoc.notes!,note]});
  const line = addLine(app.canvasDoc,app.ids("line"),{part:"p5",port:"out"},{point:[1200,300]});
  if (!line.ok) throw new Error(line.reason);
  app.commit(line.doc);
  const split = splitLine(app.canvasDoc,line.doc.lines.at(-1)!.id,[1100,300],app.ids)!;
  app.commit(split.doc);
  const joint = app.canvasDoc.junctions.find(j => j.id === split.junction)!;
  app.setFocus(null);
  app.commit(moveItems(app.canvasDoc,selected("bank"),[60,50]));
  app.setFocus("bank");
  expect(app.canvasDoc.notes!.find(n => n.id === note.id)?.at).toEqual([1460,650]);
  expect(app.canvasDoc.junctions.find(j => j.id === joint.id)?.at).toEqual([joint.at[0]+60,joint.at[1]+50]);
  expect(looseEnds(app.canvasDoc).at(-1)?.at).toEqual([1260,350]);
  checkFile(app);
});

it("keeps outside line data when a new off-page link would fill in its fluid",() => {
  const connector = (id: string, x: number): Part => ({id,type:"off-page-connector",at:[x,0],angle:0});
  const app = new App();
  app.load({...file,states:[{...file.states[0]!,set:{}}],doc:{
    parts:[connector("p1",0),{...connector("p2",300),connectorName:"Feed"}],
    lines:[
      {id:"l1",from:{part:"p1",port:"port"},to:{point:[-100,0]},bends:[],fluid:"water"},
      {id:"l2",from:{part:"p2",port:"port"},to:{point:[200,0]},bends:[]},
    ],
    sections:[{id:"bank",name:"Link",members:["p1"],collapsed:false}],junctions:[],
  }});
  app.setFocus("bank");
  const outside = app.doc.lines[1];
  app.commit(configurePart(app.editDoc,app.editDoc.parts[0]!,{connectorName:"Feed"}).doc);
  expect(app.doc.parts[0]!.connectorName).toBe("Feed");
  expect(app.doc.lines[1]).toBe(outside);
  checkFile(app);
});

it("copies line values inside the section only",() => {
  const app = open();
  app.select(["l11"]);
  const draft = {text:"Steel",initialText:"",marks:[]};
  expect(saveDrafts(app,app.selected(),"material",[draft])).toBeUndefined();
  expect(startCopy(app)).toBe(true);
  const before = app.doc;
  copyTo(app,"l1");
  expect(app.doc).toBe(before);
  copyTo(app,"l7");
  expect(app.doc.lines.find(l => l.id === "l7")!.material![0]!.value).toBe("Steel");
  app.undo();
  expect(app.doc).toBe(before);
  checkFile(app);
});

it("shows only section items on both sides of a revision comparison",() => {
  const app = open();
  app.load(saveRevision(app.file(),{label:"A"}));
  app.setFocus(bank.id);
  app.select(["p7"]);
  deleteSelection(app);
  compareRevisions(app,"A","now");
  expect(ids(app.canvasReview!.before.doc.parts)).toEqual(bank.members);
  expect(ids(app.canvasReview!.after.doc.parts)).toEqual(bank.members.filter(id => id !== "p7"));
  expect(app.revisionCompare!.after.doc.parts).toEqual(app.doc.parts);
  finishComparison(app);
  expect(app.focus).toBe(bank.id);
  checkFile(app);
});

it("does not write an invalid saved size after resizing a raw rectangle",() => {
  const app = open({...drawing(false),closeUp:{size:{frame:[-200,0]}}});
  app.commit(replaceNote(app.canvasDoc,{...frame,width:100}));
  expect(app.canvasDoc.notes![0]!.width).toBe(100);
  checkFile(app);
});

it("does not rewrite outside equipment to migrate an older naming style",() => {
  const doc = drawing(), app = new App();
  app.load({...file,naming:{...file.naming,style:"fluiddraw"},doc:{...doc,parts:doc.parts.map(p => {
    const {name:_name,...unnamed} = p;
    return p.id === "p2" ? unnamed : p;
  })}});
  const outside = findPart(app.doc,"p2");
  app.setFocus("bank");
  addPartAt(app,"pump",[790,400]);
  expect(findPart(app.doc,"p2")).toBe(outside);
  checkFile(app);
});

it("drops focus once on ungroup, undo or redo of a section, and silently on load",() => {
  const app = open(), lost = vi.fn();
  app.focusLost = lost;
  const before = app.canvasDoc;
  const changed = vi.fn();
  app.sectionsChanged = changed;
  ungroup(app,bank);
  expect(changed).toHaveBeenCalledWith(before);
  expect(app.focus).toBeNull(); expect(lost).toHaveBeenCalledTimes(1);
  app.undo(); app.setFocus(bank.id); app.redo();
  expect(app.focus).toBeNull(); expect(lost).toHaveBeenCalledTimes(2);
  app.undo(); app.setFocus(bank.id); app.load(file);
  expect(app.focus).toBeNull(); expect(lost).toHaveBeenCalledTimes(2);
  app.commit(drawing()); app.setFocus(bank.id); app.undo();
  expect(app.focus).toBeNull(); expect(lost).toHaveBeenCalledTimes(3);
});

it("turns and flips a member without opening either box",() => {
  const app = open(), before = app.doc;
  app.select(["p4"]);
  turnSelection(app,90);
  expect(findPart(app.doc,"p4")!.angle).toBe(90);
  flipSelection(app,"horizontal");
  expect(findPart(app.doc,"p4")!.mirrored).toBe(true);
  expect(app.doc.sections).toEqual(before.sections);
  checkFile(app);
  app.undo(); app.undo(); expect(app.doc).toBe(before);
});

for (const seed of [1,2,3,4,5,6]) it("round trips every gesture without changing outside items, seed "+seed,() => {
  const app = open(drawing(seed % 2 === 0)), before = app.doc;
  const shown = new Set(ids(app.canvasDoc.lines));
  for (const op of randomOps(seed)) {
    if (op.kind === "undo") app.undo();
    else app.commit(apply({doc:app.canvasDoc,ids:app.ids,history:[]},op));
    expect(app.focus).toBe(bank.id);
    for (const p of before.parts) if (!bank.members.includes(p.id)) expect(findPart(app.doc,p.id)).toBe(p);
    for (const line of before.lines.filter(l => !shown.has(l.id)))
      expect(app.doc.lines.find(l => l.id === line.id)).toBe(line);
    expect(app.doc.notes!.find(n => n.id === "outside")).toBe(before.notes!.at(-1));
    checkFile(app);
  }
});

/** The skid with a loose pipe from part p6, made in the tab of the sub-schematic. */
function withLoosePipe() {
  const app = open(drawing(false)), id = app.ids("line");
  const line = addLine(app.canvasDoc,id,{part:"p6",port:"b"},{point:[900,300]});
  if (!line.ok) throw new Error(line.reason);
  app.commit(line.doc);
  expect(sectionLayout(app.doc).owner.get(id)).toBe(bank.id);
  app.setFocus(null);
  return {app,id};
}

it("keeps both halves of a loose pipe in the sub-schematic after a split in the whole drawing",() => {
  const {app,id} = withLoosePipe();
  const boundary = () => sectionLayout(app.doc).sections.get(bank.id)!.boundary.map(b => b.line.id);
  const old = boundary(), known = new Set([...ids(app.doc.lines),...ids(app.doc.junctions)]);
  const at = lineRoute(app.canvasDoc,app.canvasDoc.lines.find(l => l.id === id)!)[1]!;
  app.commit(splitLine(app.canvasDoc,id,at,app.ids)!.doc);
  const added = [...app.doc.lines,...app.doc.junctions].filter(i => !known.has(i.id));
  expect(added).toHaveLength(2);
  for (const item of [id,...ids(added)]) expect(sectionLayout(app.doc).owner.get(item)).toBe(bank.id);
  expect(boundary()).toEqual(old);
  checkFile(app);
});

it("moves a loose pipe with its part to another sub-schematic",() => {
  const {app,id} = withLoosePipe();
  app.select(["p6"]);
  assignMembers(app,other.id);
  const layout = sectionLayout(app.doc);
  expect(layout.owner.get("p6")).toBe(other.id);
  expect(layout.owner.get(id)).toBe(other.id);
  expect(layout.sections.get(bank.id)!.section.extraMembers ?? []).not.toContain(id);
  checkFile(app);
});

it("copies the name of a port that has no pipe",() => {
  const app = open();
  app.select(["l6"]); deleteSelection(app); app.setFocus(null);
  const names = app.doc.sections!.find(s => s.id === bank.id)!.portNames!;
  expect(Object.values(names)).toContain("Return");
  app.select([bank.id]);
  duplicateSection(app);
  const copy = app.doc.sections!.find(s => s.name.endsWith(" copy"))!;
  expect(Object.values(copy.portNames!).sort()).toEqual(["Feed","Return"]);
});
