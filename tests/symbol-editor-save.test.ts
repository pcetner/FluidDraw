import { afterAll, beforeAll, expect, it, vi } from "vitest";
import fileText from "../examples/heat-exchanger.fluid.json?raw";
import { checkedWrite, newSchematic, write } from "../src/core/file";
import { addType } from "../src/core/library";
import { connectedLines, partLabel } from "../src/core/names";
import { partType, partTypes, styles } from "../src/core/parts";
import { renderSvg } from "../src/core/svg";
import type { OwnType, Vec } from "../src/core/model";
import { App } from "../src/editor/app";
import { newPart } from "../src/editor/drag-parts";
import { copyIntoDrawing, keepSymbol, savedSymbols } from "../src/editor/my-symbols-actions";
import { comparison, shownPosition } from "../src/editor/state-actions";
import { memoryStore } from "../src/editor/store";
import { Drawings } from "../src/editor/drawings";
import { SymbolTools } from "../src/editor/symbol-tool-actions";
import { changePosition, changeReport, connectInside, renamePort, saveDraft, startDraft, symbolChecks } from "../src/editor/symbol-type-actions";
import {contextMenu, items} from "../src/editor/menu-model";
import { load } from "./access-fixtures";

beforeAll(()=>vi.stubGlobal("requestAnimationFrame",()=>1));
afterAll(()=>vi.unstubAllGlobals());
const sample=load(fileText), exchanger=sample.doc.library!.types[0]!;

it("draws a new two-circuit symbol, saves once, places it, and reopens the portable file",() => {
  const app=new App(),draft=startDraft(app.drawing,"new"),edit=new SymbolTools(draft);
  const click=(p:Vec)=>{edit.down(p,0.8);edit.up(p,0.8);};
  edit.change({...edit.type,name:"Heat exchanger",letters:"HX"});
  edit.choose("rectangle"); click([-30,-10]); click([30,10]);
  edit.choose("line"); click([-30,-10]); click([30,10]); edit.finish();
  edit.choose("port");
  for (const p of [[-30,-10],[30,-10],[-30,10],[30,10]] as Vec[]) click(p);
  for (const [i,name] of ["water in","water out","oil in","oil out"].entries()) edit.change(renamePort(edit.type,i,name));
  for (const name of ["oil in","oil out"]) edit.change(connectInside(edit.type,"water in",name,false));
  edit.change(connectInside(edit.type,"oil in","oil out",true));
  expect(symbolChecks(app.drawing,draft,edit.type)).toEqual([]);
  const changes=vi.fn(); app.changed=changes;
  app.commitDrawing(saveDraft(app.drawing,draft,edit.type).drawing); expect(changes).toHaveBeenCalledTimes(1);
  app.undo(); expect(app.doc.library).toBeUndefined(); expect(app.canUndo).toBe(false); app.redo();
  const fresh=newPart(app,edit.type.id);
  app.commit(fresh.plan([0,0],false).commit(),[fresh.id]);
  const reopened=load(write(app.file()));
  expect(partType(reopened.doc.parts[0]!.type,reopened.doc).paths).toEqual([["water in","water out"],["oil in","oil out"]]);
  expect(checkedWrite(reopened).ok).toBe(true);
  expect(renderSvg(reopened)).toContain("HX-001");
});

it("opens all built-ins in both modes and changes only the shapes of the selected style",() => {
  const app=new App();
  for (const style of styles) {
    app.commitStyle(style.id);
    for (const t of partTypes) {
      const built=startDraft(app.drawing,"symbol",t.type);
      expect(symbolChecks(app.drawing,built,built.initial).filter(f=>f.error)).toEqual([]);
      const clone=startDraft(app.drawing,"copy",t.type);
      expect(clone.initial.basedOn).toBe(t.type);
      expect(clone.initial.shapes).toEqual(t.symbols[style.id].shapes);
      expect(symbolChecks(app.drawing,clone,clone.initial).filter(f=>f.error)).toEqual([]);
      expect(app.doc.library).toBeUndefined();
    }
  }
  const draft=startDraft(app.drawing,"symbol","ball-valve"),original=app.drawing;
  const edit=new SymbolTools(draft); edit.change({...edit.type,shapes:[{kind:"circle",centre:[0,0],radius:6,fill:"body",dash:true}]});
  const next=saveDraft(app.drawing,draft,edit.type); app.commitDrawing(next.drawing);
  expect(next.changes).toHaveLength(1);
  expect(app.doc.library?.symbols).toEqual([{type:"ball-valve",style:app.style,shapes:edit.type.shapes}]);
  expect(partType("ball-valve",app.doc).ports).toBe(partType("ball-valve").ports);
  const placed=newPart(app,"ball-valve"); app.commit(placed.plan([0,0],false).commit());
  expect(renderSvg(load(write(app.file())))).toContain('stroke-dasharray="3.6 3.6"');
  app.undo(); app.undo(); expect(app.drawing).toBe(original);
});
it("saves an independent copy and keeps the original definition intact",() => {
  const app=new App(),draft=startDraft(app.drawing,"copy","pump"),before=app.doc;
  const e=new SymbolTools(draft);
  e.change({...e.type,name:"Service pump",letters:"SP",ports:[]});
  app.commitDrawing(saveDraft(app.drawing,draft,e.type).drawing);
  expect(app.doc.library?.types).toEqual([e.type]);
  expect(partType("pump",app.doc)).toBe(partType("pump",before));
  app.undo(); expect(app.doc).toBe(before);
});
it("changes an installed type, reports disconnected lines and restores the whole drawing with Undo",() => {
  const app=new App(); app.load(sample);
  const prior=write(app.file()),draft=startDraft(app.drawing,"own",exchanger.id),e=new SymbolTools(draft);
  e.picked={ports:[0],shapes:[]}; e.remove();
  let changed=e.type;
  for (const p of changed.positions ?? []) changed=changePosition(changed,p.id,null);
  const next=saveDraft(app.drawing,draft,changed);
  expect(next.changes.join(" ")).toContain("loose");
  const report=changeReport(app.drawing,draft,changed,next.changes);
  expect(report).toHaveLength(next.changes.length);
  expect(report.join(" ")).toMatch(/of line \d+ is loose/);
  app.commitDrawing(next.drawing); expect(checkedWrite(app.file()).ok).toBe(true);
  app.undo(); expect(write(app.file())).toBe(prior); expect(app.canUndo).toBe(false);
  const part=app.doc.parts[0]!; expect(partLabel(app.doc,app,part)).toBe("WHX-001");
  expect(connectedLines(app.doc,"l1")).toHaveLength(3);
});
it("copies a stored symbol on a drop with a conflicting identifier, and cancels a preview without a commit",() => {
  const app=new App();
  const other={...exchanger,shapes:[{kind:"circle",centre:[0,0],radius:2,fill:"ink"}]} as OwnType;
  app.commitDrawing(addType(app.drawing,other).drawing);
  const before=app.doc,copy=copyIntoDrawing(app.drawing,exchanger);
  expect(copy.type.id).not.toBe(other.id); expect(copy.type.name).not.toBe(other.name); expect(copy.type.letters).not.toBe(other.letters);
  const fresh=newPart(app,copy.type.id,copy.drawing.doc);
  const plan=fresh.plan([40,20],false);
  app.show(plan.preview);
  expect(()=>shownPosition(app.states,app.stateId,app.shown.parts[0]!,app.shown)).not.toThrow();
  app.compare={from:app.stateId}; expect(comparison(app,app.shown.parts,app.shown)?.differences).toEqual([]);
  app.show(null); expect(app.doc).toBe(before);
  app.commit(plan.commit(),[fresh.id]);
  expect(app.doc.parts[0]?.type).toBe(copy.type.id); expect(app.doc.library?.types[0]).toBe(other);
  expect(copyIntoDrawing(app.drawing,exchanger).drawing).toBe(app.drawing);
  app.undo(); expect(app.doc).toBe(before);
});
it("assigns a new identifier even if the conflicting type differs only in its name",() => {
  const d=addType(newSchematic(),{...exchanger,name:"Other design"}).drawing;
  expect(copyIntoDrawing(d,exchanger).type.id).not.toBe(exchanger.id);
});
it("reuses a second drop when only the name or letters conflicted on the first drop",() => {
  const d=addType(newSchematic(),{...exchanger,id:"other"}).drawing;
  const first=copyIntoDrawing(d,exchanger), again=copyIntoDrawing(first.drawing,exchanger);
  expect(again.drawing).toBe(first.drawing);
  expect(first.drawing.doc.library!.types).toHaveLength(2);
});
it("opens the selected part from its context menu with the drawing intact",() => {
  const app=new App(); app.load(sample);
  const p=app.doc.parts[0]!,before=app.drawing;
  app.select([p.id]); const editSymbol=vi.fn();
  const menu=contextMenu(app,{kind:"part",id:p.id},p.at,{fit(){},tell(){},editSymbol});
  items(menu).find(i=>i.id==="edit-symbol")!.run!();
  expect(editSymbol).toHaveBeenCalledWith(p.id);
  expect(app.drawing).toBe(before);
});
it("keeps browser copies independently, detects a failed write, and skips a damaged record",async () => {
  const store=memoryStore();
  await keepSymbol(store,exchanger);
  await keepSymbol(store,exchanger);
  expect(store.writes).toBe(1);
  const other={...exchanger,name:"Changed exchanger"};
  await keepSymbol(store,other);
  store.records.set("broken",{id:"broken",count:1,type:{name:"Incomplete"}});
  expect(await savedSymbols(store)).toEqual({types:[other],damaged:1});
  const full={...store,put:async()=>{throw new Error("Quota exceeded");}};
  await expect(keepSymbol(full,exchanger)).rejects.toThrow(/storage may be full/);
  expect((await savedSymbols(store)).types).toEqual([other]);
  const stale={...store,put:async()=>false};
  await expect(keepSymbol(stale,exchanger)).rejects.toThrow(/Another tab/);
  expect(copyIntoDrawing(newSchematic(),other).type).toEqual(other);
});

it("finishes pending drawing autosave while the symbol is a draft, then autosaves the committed symbol",async () => {
  vi.useFakeTimers();
  try {
    const store=memoryStore(),app=new App();
    const files=new Drawings(store,{show:f=>app.load(f),retitle:n=>{app.title=n;},say(){},update(){}},{newId:()=>"test"});
    await files.start();
    app.changed=()=>files.changed(app.file());
    const part=newPart(app,"pump"); app.commit(part.plan([0,0],false).commit());
    const draft=startDraft(app.drawing,"new"), tools=new SymbolTools(draft);
    tools.change({...exchanger,id:draft.initial.id});
    await vi.advanceTimersByTimeAsync(350);
    const saved=()=>load(String(store.records.get("test")!.text));
    expect(saved().doc.parts).toHaveLength(1); expect(saved().doc.library).toBeUndefined();
    app.commitDrawing(saveDraft(app.drawing,draft,tools.type).drawing);
    await vi.advanceTimersByTimeAsync(350);
    expect(saved().doc.library?.types[0]?.name).toBe(exchanger.name);
  } finally { vi.useRealTimers(); }
});
