import { describe, expect, it } from "vitest";
import { newSchematic } from "../src/core/file";
import { distance } from "../src/core/geometry";
import type { OwnType, Shape, Vec } from "../src/core/model";
import { isDrawn, outline } from "../src/core/shapes";
import { border, fitSymbol, insertVertex, middles, moveVertex, nearShape, removeVertex, throughArc, vertices } from "../src/editor/symbol-geometry-actions";
import { SymbolTools, onePort, oneShape } from "../src/editor/symbol-tool-actions";
import type { SymbolClipboard } from "../src/editor/symbol-tool-actions";
import { symbolShortcut, toolKeys } from "../src/editor/symbol-key-actions";
import { panBy, toPage, toScreen, zoomAt } from "../src/editor/view";
import { addPosition, changePosition, connectInPosition, connectInside, nextPortName, ownPaths, renamePort, resizeBody, setFill, showShapeIn, startDraft, startPositions, symbolChecks } from "../src/editor/symbol-type-actions";

const drawing = newSchematic(), draft = startDraft(drawing,"new");
const rectangle: Shape = {kind:"polygon",points:[[-12,-8],[12,-8],[12,8],[-12,8]],fill:"panel"};
const type: OwnType = { ...draft.initial,name:"Heat exchanger",letters:"HX",shapes:[rectangle] };
const tools = () => new SymbolTools({...draft,initial:type});
function click(e: SymbolTools, p: Vec, shift = false, alt = false) {
  e.down(p,0.8,shift,alt); e.up(p,0.8,alt);
}
function drag(e: SymbolTools, a: Vec, b: Vec, shift = false, alt = false) {
  e.down(a,0.8,shift,alt); e.move(b,alt); e.up(b,0.8,alt);
}

describe("drawing tools",() => {
  it("accepts two off-grid clicks at high zoom and saves a finished run without the hover point",() => {
    const e=tools(); e.choose("rectangle");
    for (const p of [[0.4,0.4],[5.4,6.4]] as Vec[]) { e.down(p,0.2); e.up(p,0.2); }
    expect(vertices(e.type.shapes.at(-1)!)).toEqual([[0,0],[5,0],[5,6],[0,6]]);
    e.choose("line"); click(e,[1,1]); click(e,[5,2]); e.move([12,12]);
    expect(e.forSave.shapes.at(-1)).toMatchObject({points:[[1,1],[5,2]]});
  });
  it("snaps a line to individual units, previews the next point and finishes with Enter",() => {
    const e = tools(); e.choose("line");
    click(e,[-5.4,0]); e.move([2.4,3.6]);
    expect(e.construction).toEqual({kind:"polyline",points:[[-5,0],[2,4]]});
    click(e,[2.4,3.6]); click(e,[8.25,1.75],false,true);
    e.finish();
    expect(e.type.shapes.at(-1)).toMatchObject({points:[[-5,0],[2,4],[8.25,1.75]]});
    expect(e.history.canUndo).toBe(true);
    e.undo(); expect(e.type).toBe(type);
  });
  it("joins a line at its first point and drops the repeated click of a double-click",() => {
    const e = tools(); e.choose("line");
    for (const p of [[0,0],[5,0],[5,5],[0,0]] as Vec[]) click(e,p);
    expect(e.type.shapes.at(-1)).toMatchObject({kind:"polygon",points:[[0,0],[5,0],[5,5]]});
    expect(e.tool).toBe("select");
    e.choose("line");
    click(e,[0,0]); click(e,[0,5]); click(e,[0,5]); e.finish();
    expect(e.type.shapes.at(-1)).toMatchObject({kind:"polyline",points:[[0,0],[0,5]]});
  });
  it.each(["rectangle","circle"] as const)("draws a %s by drag and by two clicks",tool => {
    const a = tools(),b = tools(); a.choose(tool); b.choose(tool);
    a.down([0,0],0.8); a.move([6,8]);
    expect(a.construction).not.toBeNull();
    a.up([6,8],0.8);
    click(b,[0,0]); click(b,[6,8]);
    expect(a.type).toEqual(b.type);
    expect(a.type.shapes.at(-1)).toMatchObject(tool==="circle" ? {kind:"circle",radius:10} : {kind:"polygon",points:[[0,0],[6,0],[6,8],[0,8]]});
  });
  it("makes an arc through the third click and waits on a collinear third point",() => {
    const e = tools(); e.choose("arc");
    click(e,[-5,0]); click(e,[5,0]); click(e,[1,0]);
    expect(e.type).toBe(type);
    e.move([0,-5]); expect(e.construction?.kind).toBe("path");
    click(e,[0,-5]);
    const s = e.type.shapes.at(-1)!;
    expect(vertices(s)).toEqual([[-5,0],[0,-5],[5,0]]);
    expect(nearShape(s,[0,-5],0.1)).toBe(true);
    expect(nearShape(s,[0,5],0.1)).toBe(false);
    const long = throughArc([5,0],[0,5],[-5,0])!;
    expect(nearShape(long,[0,-5],0.1)).toBe(true);
  });
  it("draws a polygon, places text, and keeps a port on the coarse border grid with Alt",() => {
    const e = tools(); e.choose("polygon");
    click(e,[0,0]); click(e,[1,0]); e.finish();
    expect(e.type).toBe(type);
    click(e,[5,5]); e.finish(); expect(e.type.shapes.at(-1)?.kind).toBe("polygon");
    e.choose("text"); e.move([2,1]); expect(e.construction).toMatchObject({kind:"text",at:[2,1]});
    click(e,[2,1]); expect(e.type.shapes.at(-1)).toMatchObject({text:"Text",at:[2,1]});
    e.choose("port"); click(e,[31.2,7.3],false,true);
    expect(e.type.ports).toEqual([{name:"A",at:[30,10],direction:[1,0]}]);
    expect(e.tool).toBe("port");
    e.choose("select"); drag(e,[30,10],[13,-19]);
    expect(e.type.ports[0]).toMatchObject({at:[10,-20],direction:[0,-1]});
  });
  it("ends a tool before clearing the selection and leaves a canceled move out of history",() => {
    const e = tools(); e.picked = oneShape(0); e.choose("line"); click(e,[2,2]);
    expect(e.escape()).toBe(true); expect(e.picked.shapes).toEqual([0]);
    expect(e.escape()).toBe(true); expect(e.escape()).toBe(false);
    e.down([0,0],0.8); e.move([5,0]); expect(e.preview).not.toBeNull();
    e.escape(); expect(e.type).toBe(type); expect(e.preview).toBeNull();
  });

  it.each(["line","polygon","circle","arc","rectangle","text"] as const)("selects each finished %s and repeats only when requested",tool=>{
    for (const repeat of [false,true]) {
      const e=tools();
      e.choose(tool,repeat);
      click(e,[-8,0]);
      if (tool!=="text") click(e,[8,tool==="rectangle" ? 8:0]);
      if (tool==="arc" || tool==="polygon") click(e,[0,-5]);
      e.finish();
      expect(e.selectedShape).toBe(1);
      expect(e.tool).toBe(repeat ? tool:"select");
    }
  });
});

describe("editing a selection",() => {
  it("copies across the center of a resized body, preserving the original and selecting the copies",()=>{
    const e=tools(), arc=throughArc([-10,0],[0,0],[-5,5])!;
    e.change({...resizeBody(type,8,6),shapes:[arc],ports:[{name:"A",at:[-30,-10],direction:[-1,0]}]});
    const before=e.type;
    e.picked={shapes:[0],ports:[0]}; e.duplicate("horizontal");
    expect(e.type.shapes[0]).toBe(arc);
    expect(e.type.shapes[1]).toMatchObject({start:[30,0],steps:[{to:[25,5],clockwise:true},{to:[20,0],clockwise:true}]});
    expect(e.type.ports[1]).toEqual({name:"B",at:[50,-10],direction:[1,0]});
    expect(e.picked).toEqual({shapes:[1],ports:[1]});
    e.undo(); expect(e.type).toBe(before);
    e.picked=oneShape(0); e.duplicate("vertical");
    expect(vertices(e.type.shapes[1]!)).toEqual([[-10,20],[-5,15],[0,20]]);
    e.duplicate(); expect(vertices(e.type.shapes[2]!)[0]).toEqual([0,30]);
  });
  it("keeps a port and its internal path when the mirrored point is occupied",()=>{
    const e=tools(); e.choose("port"); click(e,[-30,0]); click(e,[30,0]);
    e.change({...e.type,paths:[["A","B"]]});
    const original=e.type; e.picked=onePort(0);
    expect(e.duplicate("horizontal")).toBe(1);
    expect(e.type).toBe(original);
  });
  it("commits a dragged midpoint once and cancels an unfinished insertion",() => {
    const e=tools(); e.picked=oneShape(0);
    e.down([0,-8],0.8); e.move([2,-10]); e.clearGesture();
    expect(e.type).toBe(type); expect(e.history.canUndo).toBe(false);
    drag(e,[0,-8],[2,-10]); expect(vertices(e.type.shapes[0]!)[1]).toEqual([2,-10]);
    e.undo(); expect(e.type).toBe(type); expect(e.history.canUndo).toBe(false);
  });
  it("pastes between symbols, removes obsolete position rules, and respects a locked destination",() => {
    const clipboard:SymbolClipboard={content:null};
    const from=new SymbolTools(startDraft(drawing,"copy","ball-valve"),clipboard);
    from.change({...from.type,shapes:[{...rectangle,in:["closed"],fillIn:{closed:"ink"}} as Shape]});
    from.picked={ports:[0],shapes:[0]}; from.copy();
    const other=new SymbolTools(draft,clipboard);
    other.paste(); expect(other.type.ports).toHaveLength(1);
    expect(other.type.shapes[0]).not.toHaveProperty("in");
    expect(symbolChecks(drawing,draft,{...other.type,name:"Copy",letters:"XYZ"}).some(f=>f.error)).toBe(false);
    const locked=new SymbolTools(startDraft(drawing,"symbol","pump"),clipboard);
    const ports=locked.type.ports; locked.paste();
    expect(locked.type.ports).toEqual(ports); expect(locked.type.shapes).toHaveLength(locked.draft.initial.shapes.length+1);
  });
  it("moves the selected outline as one step and nudges by one or ten",() => {
    const e = tools(); drag(e,[0,0],[2,3]); expect(vertices(e.type.shapes[0]!)[0]).toEqual([-10,-5]);
    e.nudge([1,0]); e.nudge([0,-10]); expect(vertices(e.type.shapes[0]!)[0]).toEqual([-9,-15]);
    e.undo(); e.undo(); e.undo(); expect(e.type).toBe(type);
  });
  it("moves a vertex, inserts a midpoint and deletes only that point",() => {
    const e = tools(); click(e,[0,0]);
    drag(e,[-12,-8],[-16,-10]); expect(vertices(e.type.shapes[0]!)[0]).toEqual([-16,-10]);
    click(e,[-2,-9]); expect(e.picked.point).toBe(1);
    expect(vertices(e.type.shapes[0]!)).toHaveLength(5);
    e.nudge([1,0]); expect(vertices(e.type.shapes[0]!)[1]).toEqual([-1,-9]);
    e.remove(); expect(vertices(e.type.shapes[0]!)).toHaveLength(4);
    e.remove(); expect(e.type.shapes).toEqual([]);
  });
  it("preserves the curve on an inserted arc point and repairs a shortened path",() => {
    const arc = throughArc([-5,0],[5,0],[0,-5])!;
    const m = middles(arc)[0]!, split = insertVertex(arc,0);
    expect(vertices(split)[1]).toEqual(m);
    expect(distance(m,[0,0])).toBeCloseTo(5);
    const moved = moveVertex(split,1,[-20,-20]);
    expect(outline(moved).every(p=>p.every(Number.isFinite))).toBe(true);
    expect(vertices(removeVertex(moved,1)!)).toHaveLength(3);
    expect(removeVertex({kind:"polyline",points:[[0,0],[1,2]]},0)).toBeNull();
  });
  it("adds by click and by box, preserving shape order through copy, paste, and ordering",() => {
    const e = tools(); e.choose("text"); click(e,[20,15]); e.choose("select");
    drag(e,[-16,-14],[16,14]); expect(e.picked.shapes).toEqual([0]);
    click(e,[20,15],true); expect(e.picked.shapes).toEqual([0,1]);
    e.picked = oneShape(1); drag(e,[-16,-14],[16,14],true); expect(e.picked.shapes).toEqual([1,0]);
    e.duplicate(); expect(e.picked.shapes).toEqual([2,3]); expect(e.type.shapes).toHaveLength(4);
    e.order(false); expect(e.picked.shapes).toEqual([0,1]);
    e.order(true); expect(e.picked.shapes).toEqual([2,3]);
    e.copy(); e.remove(); e.paste(); expect(e.type.shapes).toHaveLength(4);
  });
  it("mirrors the arc direction, turns it, and keeps text upright",() => {
    const e = tools(), a = throughArc([-5,0],[5,0],[0,5])!;
    e.change({...type,shapes:[a]}); e.picked = oneShape(0); e.transform("horizontal");
    expect(e.type.shapes[0]).toMatchObject({start:[5,0],steps:[{clockwise:true},{clockwise:true}]});
    e.transform("vertical"); e.transform("turn");
    expect(outline(e.type.shapes[0]!).every(p=>p.every(Number.isFinite))).toBe(true);
    const s: Shape = {kind:"text",at:[2,2],text:"A",size:4};
    e.change({...type,shapes:[s]}); e.transform("turn"); expect(e.type.shapes[0]).toEqual(s);
  });
  it("caps private history at 200 and clears redo on a new edit",() => {
    const e = tools();
    for (let i=1; i<=203; i++) e.change({...type,name:String(i)});
    for (let i=0; i<201; i++) e.undo();
    expect(e.type.name).toBe("3"); expect(e.history.canUndo).toBe(false);
    e.undo(true); expect(e.type.name).toBe("4");
    e.change({...e.type,name:"Final"}); expect(e.history.canRedo).toBe(false);
  });
  it("locks built-in ports for drawing, dragging, deleting, and pasting",() => {
    const e = new SymbolTools(startDraft(drawing,"symbol","pump"));
    const ports = e.type.ports;
    e.choose("port"); expect(e.tool).toBe("select");
    e.picked = onePort(0); e.copy(); expect(e.canPaste).toBe(false);
    drag(e,ports[0]!.at,[30,30]); e.nudge([10,0]); e.remove();
    expect(e.type.ports).toEqual(ports); expect(e.dirty).toBe(false);
  });
});

describe("port paths, positions and checks",() => {
  it("names ports in alphabetical order and reuses a free letter",()=>{
    const p={at:[0,0],direction:[0,-1]} as const;
    const ports=Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ",name=>({...p,name}));
    expect(nextPortName(ports)).toBe("AA");
    expect(nextPortName(ports.slice(1))).toBe("A");
  });
  it.each(["Open and closed","Running and stopped","Other positions"] as const)("starts both positions for %s",preset=>{
    const e=tools(); e.choose("circle"); click(e,[0,0]); click(e,[2,0]);
    e.choose("line"); click(e,[-5,0]); click(e,[5,0]); e.finish();
    const t=startPositions(e.type,preset);
    expect(t.positions?.map(p=>p.name)).toEqual(preset==="Other positions" ? ["Position 1","Position 2"]
      : preset==="Open and closed" ? ["Open","Closed"] : ["Running","Stopped"]);
    expect(t.positions?.map(p=>p.role)).toEqual(preset==="Other positions"? ["none","none"]:["go","stop"]);
    expect(t.positions?.map(p=>p.normal)).toEqual(preset==="Open and closed"? ["NO","NC"]:[undefined,undefined]);
    expect(t.shapes[0]).toBe(rectangle);
    expect(t.shapes[1]).toHaveProperty("fill",preset==="Other positions"?"none":"body");
    expect(t.shapes[2]).toBe(e.type.shapes[2]);
  });
  it("sets individual fills, reports a visible missing color once, and removes overrides for a shared fill",()=>{
    let t=startPositions(type,"Other positions");
    const [first,second]=t.positions!;
    t=changePosition(t,second!.id,{...second!,name:"To right"});
    t=setFill(setFill(t,0,"ink",first!.id),0,"body",second!.id);
    expect(t.shapes[0]).toMatchObject({fill:"panel",fillIn:{[first!.id]:"ink",[second!.id]:"body"}});
    const warning='The position "To right" has no color, so the fill does not show there. Set its meaning to green or red.';
    expect(symbolChecks(drawing,draft,t).filter(f=>f.text===warning)).toEqual([{text:warning,cause:{position:second!.id,field:"Meaning"},error:false}]);
    expect(symbolChecks(drawing,draft,showShapeIn(t,0,second!.id,false)).some(f=>f.text===warning)).toBe(false);
    t=setFill(t,0,"body"); expect(t.shapes[0]).not.toHaveProperty("fillIn");
  });
  it("splits and joins two separate circuits and carries a rename into its circuit",() => {
    const e = tools(); e.choose("port");
    for (const p of [[-30,-10],[30,-10],[-30,10],[30,10]] as Vec[]) click(e,p);
    let t = e.type;
    for (const [i,n] of ["hot in","hot out","cold in","cold out"].entries()) t=renamePort(t,i,n);
    t=connectInside(t,"hot in","cold in",false); t=connectInside(t,"hot in","cold out",false);
    t=connectInside(t,"cold in","cold out",true);
    expect(t.paths).toEqual([["hot in","hot out"],["cold in","cold out"]]);
    expect(()=>renamePort(t,3,"hot out")).toThrow(/already uses/);
    t=renamePort(t,3,"return"); expect(t.paths?.[1]).toEqual(["cold in","return"]);
    e.change(t); e.picked=onePort(2); e.remove(); expect(e.type.paths?.[1]).toEqual(["return"]);
  });
  it("sends the flow to another outlet in each position",() => {
    const e = tools(); e.choose("port");
    for (const p of [[-30,0],[30,-10],[30,10]] as Vec[]) click(e,p);
    let t = e.type;
    for (const [i,n] of ["in","left","right"].entries()) t=renamePort(t,i,n);
    t=startPositions(t,"Other positions");
    const [a,b] = t.positions!.map(p=>p.id) as [string,string];
    t=ownPaths(ownPaths(t,a,true),b,true);
    expect(t.positions!.map(p=>p.paths)).toEqual([[["in","left","right"]],[["in","left","right"]]]);
    t=connectInPosition(t,a,"in","right",false); t=connectInPosition(t,b,"in","left",false);
    expect(t.positions![0]!.paths![0]).toEqual(["in","left"]); expect(t.positions![1]!.paths![0]).toEqual(["in","right"]);
    expect(t.paths).toBeUndefined();
    t=ownPaths(t,a,false); expect(t.positions![0]).not.toHaveProperty("paths");
  });
  it("preserves geometry when shrinking and selects the offending shape or port",() => {
    const e = tools(); e.choose("port"); click(e,[30,0]);
    const smaller = resizeBody(e.type,2,2);
    expect(smaller.ports).toBe(e.type.ports); expect(smaller.shapes).toBe(e.type.shapes);
    const problems=symbolChecks(drawing,draft,smaller);
    expect(problems).toContainEqual(expect.objectContaining({cause:{shape:0},error:true}));
    expect(problems).toContainEqual(expect.objectContaining({cause:{port:0},error:true}));
    expect(border(smaller.bounds,[12,0]).at).toEqual([-10,0]);
  });
  it("warns about missing and disconnected ports, while valid geometry still saves",() => {
    expect(symbolChecks(drawing,draft,type)).toEqual([{text:"The symbol has no port.",cause:{tool:"port"},error:false}]);
    const e=tools(); e.choose("port"); click(e,[30,0]);
    expect(symbolChecks(drawing,draft,e.type)).toContainEqual(expect.objectContaining({cause:{port:0},error:false}));
    const invalid=symbolChecks(drawing,draft,{...type,name:"",letters:"TK"});
    expect(invalid.filter(f=>f.error).map(f=>f.cause.field)).toEqual(["Name","Letters for names"]);
    expect(invalid.find(f=>f.cause.field==="Letters for names")?.text).toContain("Tank");
  });
  it("compares rendered positions, changes their order and removes obsolete visibility and fill rules",() => {
    let t=addPosition(addPosition(type));
    const [a,b]=t.positions!;
    expect(symbolChecks(drawing,draft,t).some(f=>f.text.includes("look the same"))).toBe(true);
    t=changePosition(t,b!.id,{...b!,role:"go",normal:"Running"},-1);
    expect(t.positions?.[0]?.normal).toBe("Running");
    t={...t,shapes:[{kind:"circle",centre:[0,0],radius:4,fill:"body",fillIn:{[a!.id]:"ink"}}, {...rectangle,in:[b!.id]}]};
    expect(isDrawn(t.shapes[1]!,t,a!.id)).toBe(false);
    expect(symbolChecks(drawing,draft,t).some(f=>f.text.includes("look the same"))).toBe(false);
    t=changePosition(t,a!.id,null);
    expect(t.shapes[0]).toMatchObject({fillIn:{}});
    t=changePosition(t,b!.id,null); expect(t.shapes[1]).not.toHaveProperty("in");
  });
  it("applies named fills, dashed outlines and visibility to the actual model shapes",() => {
    let t=addPosition(addPosition({...type,shapes:[{kind:"polyline",points:[[0,0],[10,0],[5,5]],dash:true}]}));
    const [a,b]=t.positions!;
    t=setFill(t,0,"panel");
    expect(t.shapes[0]).toMatchObject({kind:"path",fill:"panel",dash:true});
    for (const fill of ["ink","none","body"] as const) {
      t=setFill(t,0,fill); expect(t.shapes[0]).toHaveProperty("fill",fill);
    }
    t=showShapeIn(t,0,a!.id,false);
    expect(isDrawn(t.shapes[0]!,t,a!.id)).toBe(false);
    expect(isDrawn(t.shapes[0]!,t,b!.id)).toBe(true);
    t=showShapeIn(t,0,a!.id,true); expect(t.shapes[0]).not.toHaveProperty("in");
    expect(symbolChecks(drawing,draft,t).filter(f=>f.error)).toEqual([]);
  });
});

it("keeps typing and native button activation separate from canvas shortcuts",() => {
  const key = (key:string,flags:Partial<KeyboardEvent>={}) => ({key,ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,...flags});
  for (const [tool,letter] of Object.entries(toolKeys)) {
    expect(symbolShortcut(key(letter),"field")).toBeNull();
    expect(symbolShortcut(key(letter),"canvas")).toBe(tool);
  }
  expect(symbolShortcut(key("s",{ctrlKey:true}),"field")).toBe("save");
  expect(symbolShortcut(key("o",{metaKey:true}),"field")).toBe("ignore");
  expect(symbolShortcut(key("v",{ctrlKey:true}),"field")).toBeNull();
  expect(symbolShortcut(key("Enter"),"button")).toBeNull(); expect(symbolShortcut(key(" "),"button")).toBeNull();
  expect(symbolShortcut(key("Enter"),"canvas")).toBe("finish");
  expect(symbolShortcut(key("ArrowLeft",{shiftKey:true}),"canvas")).toEqual({move:[-10,0]});
  expect(symbolShortcut(key("ArrowRight",{altKey:true}),"canvas")).toBeNull();
  expect(symbolShortcut(key("z",{ctrlKey:true,shiftKey:true}),"canvas")).toBe("redo");
  for (const pageKey of ["1","o","?","F2","]"]) expect(symbolShortcut(key(pageKey),"canvas")).toBeNull();
});

it("keeps the point under the wheel fixed and pans in screen pixels at symbol scales",() => {
  const view={scale:0.02,x:120,y:210}, cursor:Vec=[148,165];
  const p=toPage(view,cursor), next=zoomAt(view,cursor,0.8,0.001,32);
  expect(next.scale).toBeLessThan(view.scale); expect(toScreen(next,p)).toEqual(cursor);
  expect(toScreen(panBy(next,15,-20),p)).toEqual([163,145]);
});

it.each([[502,474],[1142,774]])("fits the body and displaced geometry in a %i by %i grid", (w,h) => {
  const e=tools(); e.choose("port"); click(e,[30,0]);
  e.change(resizeBody(e.type,1,1));
  const view=fitSymbol(e.type,w,h)!;
  for (const p of [...outline(rectangle),e.type.ports[0]!.at,[-30,-20] as Vec]) {
    const [x,y]=toScreen(view,p);
    expect(x).toBeGreaterThanOrEqual(24);expect(x).toBeLessThanOrEqual(w-24);
    expect(y).toBeGreaterThanOrEqual(24);expect(y).toBeLessThanOrEqual(h-24);
  }
});
