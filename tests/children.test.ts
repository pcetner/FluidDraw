import example from "../examples/water-system-with-skid.fluid.json?raw";
import { describe, expect, it } from "vitest";
import { childLink } from "../src/core/model";
import type { Document, Vec } from "../src/core/model";
import { read, write, checkedWrite } from "../src/core/file";
import type { Schematic } from "../src/core/file";
import { saveRevision, revisionCopy } from "../src/core/revision";
import { childState, childType, displayChild, makeUse, markParentPort, parentPorts, portChanges, setChildState, sourceId, updateChild, uses } from "../src/core/child";
import { affectedDrawings, alongLine, displayNames, findParts } from "../src/core/child-path";
import { changeRows, fileDiff } from "../src/core/change-text";
import { NEW_DRAWING_FLUIDS, connectedLines, setFluid, settle } from "../src/core/names";
import { problems } from "../src/core/problems";
import { comparison, duplicate, remove, startCompare } from "../src/editor/state-actions";
import { moveItems, setEnd } from "../src/core/edit";
import { nets } from "../src/core/connect";
import { closedBoundary } from "../src/core/outlet";
import { lineRoute } from "../src/core/route";
import { renderSvg } from "../src/core/svg";
import { describe as describeFile } from "../src/core/describe";
import { partBounds, partPorts, rotate } from "../src/core/geometry";
import { drawingTextWidth } from "../src/core/notes";
import { flowOf } from "../src/core/flow";
import { flowRates } from "../src/core/flow-rates";
import { App } from "../src/editor/app";

function load(data:object|string) {
  const r=read(typeof data==="string" ? data : JSON.stringify({format:"fluiddraw",version:1,...data}));
  if (!r.ok) throw Error(r.problems.join(" "));
  return r.file;
}
function issued() {
  const file=load({title:"Filter skid",parts:[{id:"v",name:"Shutoff",type:"ball-valve",at:[0,0]}],
    lines:[{id:"in",from:{point:[-80,0],parentPort:{id:"entry",name:"Inlet"}},to:{part:"v",port:"a"},fluid:"water"},
      {id:"out",from:{part:"v",port:"b"},to:{point:[80,0],parentPort:{id:"exit",name:"Outlet"}},fluid:"water"}],
    states:[{id:"s1",name:"Filtering",set:{v:"open"}},{id:"s2",name:"Isolated",set:{v:"closed"}}]});
  return saveRevision(file,{label:"3"});
}
function add(file:Schematic,source:Schematic,id:string,at:Vec,name:string,label="3") {
  const part=makeUse(file,source,label,id,at,name);
  return {...file,doc:settle({...file.doc,parts:[...file.doc.parts,part]},file)};
}
function system(source=issued()) {
  let f=add(load({title:"Water system",fluids:NEW_DRAWING_FLUIDS,parts:[{id:"pump",type:"pump",name:"Feed pump",at:[-300,0]},
    {id:"tank",type:"tank",at:[300,0]}],states:[{id:"s1",name:"Run",set:{pump:"running"}},{id:"s2",name:"Clean",set:{}}]}),
    source,"A",[0,0],"Filter skid A");
  const doc=setChildState(f.doc,uses(f)[0]!,"s2","s2");
  return load(write({...f,doc:{...doc,lines:[
    {id:"feed",from:{part:"pump",port:"out"},to:{part:"A",port:"entry"},bends:[],fluid:"water"},
    {id:"return",from:{part:"A",port:"exit"},to:{part:"tank",port:"left"},bends:[],fluid:"water"}]}}));
}
/** The system with a pipe back to the pump, and with entered rates in the parent and in the child. */
function loop(flows: Record<string,string>, inner: Record<string,string> = {}, source = issued()) {
  const child={...source,states:source.states.map((s,i)=>i ? s : {...s,...(Object.keys(inner).length && {flows:inner})})};
  const f=system(saveRevision({...child,revisions:[]},{label:"3"}));
  return load(write({...f,states:f.states.map((s,i)=>i ? s : {...s,flows}),doc:{...f.doc,lines:[...f.doc.lines,
    {id:"back",from:{part:"tank",port:"right"},to:{part:"pump",port:"in"},bends:[],fluid:"water"}]}}));
}
const known=(f:Schematic,state="s1")=>flowRates(f,state,flowOf(f,state));
describe("flow rates and upright names of child drawings",()=>{
  it("carries a rate through a child in its own state, in both directions",()=>{
    const rate=known(loop({feed:"10 gpm"})).rates.feed!;
    for (const id of ["feed","return"]) {
      const result=known(loop({[id]:"10 gpm"}));
      expect(result.rates).toMatchObject({feed:rate,"A/in":rate,"A/out":rate,return:rate});
      expect(result.entered).toEqual({[id]:"10 gpm"});
      expect(result.conflicts).toEqual([]);
    }
    // The shutoff valve of the child is closed in "Clean".
    expect(known(loop({feed:"10 gpm"}),"s2").rates).toEqual({});
  });
  it("reports different rates before and after a child, and rates that differ inside it",()=>{
    const found=(f:Schematic)=>problems(f).filter(p=>p.kind==="flow-conflict").map(p=>[p.state,p.items[0]!.id,p.message]);
    const message="In Run, the flow into Filter skid A / Shutoff is 10 gpm and the flow out is 20 gpm.";
    expect(found(loop({feed:"10 gpm",return:"20 gpm"}))).toEqual([["s1","A/v",message]]);
    expect(found(loop({},{in:"10 gpm",out:"20 gpm"}))).toEqual([["s1","A/v",message]]);
    expect(found(loop({feed:"10 gpm"},{in:"20 gpm"}))).toEqual([["s1","A","In Run, the flow into Filter skid A is 10 gpm and the flow out is 20 gpm."]]);
  });
  it("carries a rate through a connector that is a port of a child",()=>{
    const source=load({title:"Link",parts:[{id:"c",type:"off-page-connector",at:[0,0],parentPort:{id:"entry",name:"Inlet"}},{id:"v",name:"Shutoff",type:"ball-valve",at:[100,0]}],
      lines:[{id:"in",from:{part:"c",port:"port"},to:{part:"v",port:"a"},fluid:"water"},{id:"out",from:{part:"v",port:"b"},to:{point:[200,0],parentPort:{id:"exit",name:"Outlet"}},fluid:"water"}],
      states:[{id:"s1",name:"Filtering",set:{v:"open"}},{id:"s2",name:"Isolated",set:{v:"closed"}}]});
    const {rates}=known(loop({feed:"10 gpm"},{},source));
    expect(rates.return).toBe(rates.feed);
    expect(rates["A/in"]).toBe(rates.feed);
  });
  it("keeps the names in a turned child clear of the dots that mark a state change",()=>{
    const closed=system();
    for (const angle of [90,180,270] as const) {
      const open=displayChild(closed.doc,uses(closed)[0]!,"in-place");
      const f={...closed,doc:{...open,parts:open.parts.map(p=>p.id==="A" ? {...p,angle,[childLink]:{...p[childLink]!,
        copy:{...p[childLink]!.copy,doc:{...p[childLink]!.copy.doc,parts:p[childLink]!.copy.doc.parts.map(v=>({...v,name:"Isolation valve"}))}}}} : p)}};
      const svg=renderSvg(f,"s2"), inner=svg.slice(svg.indexOf('data-child="A"'));
      const place=(pattern:RegExp):Vec=>{const m=pattern.exec(inner)!; return rotate([Number(m[1]),Number(m[2])],angle);};
      const dot=place(/<circle cx="([^"]*)" cy="([^"]*)" r="3"/), name=place(/<text x="([^"]*)" y="([^"]*)"[^>]*>Isolation valve</);
      const half=drawingTextWidth("Isolation valve",11)/2;
      expect(Math.abs(dot[0]-name[0])>half+3 || Math.abs(dot[1]-name[1])>5.5+3).toBe(true);
    }
  });
  it("keeps the names in a turned child upright and clear of its symbols",()=>{
    const closed=system(), f={...closed,doc:displayChild(closed.doc,uses(closed)[0]!,"in-place")};
    for (const angle of [0,90,180,270] as const) {
      const turned={...f,doc:{...f.doc,parts:f.doc.parts.map(p=>p.id==="A" ? {...p,angle} : p)}};
      const text=/<text ([^>]*)>Shutoff<\/text>/.exec(renderSvg(turned))![1]!;
      const number=(name:string)=>Number(new RegExp(" ?"+name+'="([^"]*)"').exec(text)![1]);
      const [x,y]=[number("x"),number("y")];
      if (angle) expect(text).toContain(`transform="rotate(${-angle} ${x} ${y})"`); else expect(text).not.toContain("transform");
      // On the page the name is above or below a horizontal valve, and beside a vertical one.
      const [across,down]=rotate([x,y],angle);
      const beside=angle===90 || angle===270;
      expect(Math.abs(beside ? across : down)).toBeGreaterThan(beside ? 20 : 10);
      expect(Math.abs(beside ? down : across)).toBeLessThan(5);
    }
  });
});
describe("child schematics",()=>{
  it("opens the shipped system with two independent skid states and no drawing problems",()=>{
    const file=load(example), [a,b]=uses(file);
    expect([a![childLink].display,b![childLink].display]).toEqual(["in-place","block"]);
    expect(childState(a!,"s1")).not.toBe(childState(b!,"s1"));
    expect(a![childLink].copy).toBe(b![childLink].copy);
    expect(problems(file)).toEqual([]);
  });
  it("stores one copy for two uses and preserves nested paths, labels and state IDs across a file round trip",()=>{
    const source=issued(), first=add(system(source),source,"B",[500,20],"Filter skid B");
    const file=add(first,saveRevision(first,{label:"5"}),"C",[0,400],"Second system","5");
    const saved=write(file), again=load(saved);
    expect(write(again)).toBe(saved);
    expect(problems(again).some(p=>p.kind==="child-content")).toBe(false);
    expect((saved.match(/"kind": "revision-copy"/g) ?? []).length).toBe(2);
    expect(checkedWrite(again).ok).toBe(true);
    expect(JSON.parse(saved).children.filter((r:{kind:string})=>r.kind==="revision-copy")).toHaveLength(2);
    expect(findParts(again,"shutoff").map(r=>r.id)).toEqual(["A/v","B/v","C/A/v","C/B/v"]);
    expect(displayNames(again).get("C/B/v")).toBe("Second system / Filter skid B / Shutoff");
    expect(childState(uses(again)[0]!,"s2")).toBe("s2");
    expect(describeFile(again)).toContain("Filter skid B / Shutoff");
    expect(affectedDrawings([{id:"d",file:again}],sourceId(source),"3")).toEqual([{id:"d",title:"Water system",count:4}]);
  });
  it("carries paths through the pinned state, changes only parent lines, and checks the fluids at the interface",()=>{
    const f=system(), use=uses(f)[0]!, before=write(use[childLink].copy);
    expect(connectedLines(f.doc,"feed").map(l=>l.id).sort()).toEqual(["A/in","A/out","feed","return"]);
    expect(nets(f.doc)).toContainEqual(["A.entry","A/v.a","pump.out"].sort());
    expect(closedBoundary(f,f.doc.parts[0]!,"s2").map(p=>p.id)).toEqual(["A/v"]);
    expect(problems(f).filter(p=>p.kind==="blocked-outlet").map(p=>p.state)).toEqual(["s2"]);
    expect(problems(f).filter(p=>p.kind==="loose-end" || p.kind==="open-port" && p.items[0]?.id==="A")).toEqual([]);
    const {fluid: _fluid,...feed}=f.doc.lines[0]!;
    const empty={...f.doc,lines:[]};
    const connected=settle({...f.doc,lines:[feed]},f,{doc:empty,names:f});
    expect(connected.lines[0]?.fluid).toBe("water");
    const changed=setFluid(f.doc,"feed","glycol");
    expect(changed.changed).toBe(2);
    expect(problems({...f,doc:changed.doc}).map(p=>p.message)).toContain("The line at port Inlet of Filter skid A carries Glycol mix, but the skid's line carries Water.");
    expect(write(use[childLink].copy)).toBe(before);
  });
  it("places permanent ports on the facing border, including a rotated off-page connector",()=>{
    const f=load({parts:[{id:"op",type:"off-page-connector",at:[0,0],angle:90}],lines:[]});
    const marked=markParentPort(f.doc,"op","connector","Outlet");
    const ports=parentPorts(marked);
    expect(ports).toHaveLength(1);
    expect(parentPorts(markParentPort(marked,"op","connector","Drain"))[0]!.id).toBe(ports[0]!.id);
    expect(problems({...f,doc:marked}).some(p=>p.kind==="unpaired-connector")).toBe(false);
    const p=uses(system())[0]!;
    expect(childType(p).ports.map(p=>p.direction)).toEqual([[-1,0],[1,0]]);
    expect(partPorts({...p,angle:90})[0]!.direction).toEqual([0,-1]);
  });
  it("keeps marked ports when their loose ends move and rejects duplicate port IDs",()=>{
    const f=issued(), doc=moveItems(f.doc,{lines:["in"],parts:[],junctions:[]},[0,40]);
    expect(parentPorts(doc).find(p=>p.name==="Inlet")?.id).toBe("entry");
    const moved=setEnd(doc,"in","from",{point:[-90,0]});
    expect(moved.ok && parentPorts(moved.doc).find(p=>p.id==="entry")?.at).toEqual([-90,0]);
    const raw=JSON.parse(write(f));raw.lines[1].to.parentPort.id="entry";
    expect(read(JSON.stringify(raw)).ok).toBe(false);
  });
  it("crosses paired off-page connectors and follows the selected coupling state",()=>{
    const source=saveRevision(load({title:"Coupling skid",parts:[
      {id:"tap",type:"off-page-connector",at:[-200,0],angle:180,connectorName:"Feed",parentPort:{id:"entry",name:"Inlet"}},
      {id:"mate",type:"off-page-connector",at:[-100,0],angle:180,connectorName:"Feed"},
      {id:"q",type:"qd-coupling",at:[0,0]}],
      lines:[{id:"in",from:{part:"mate",port:"port"},to:{part:"q",port:"in"},fluid:"water"},
        {id:"out",from:{part:"q",port:"out"},to:{point:[140,0],parentPort:{id:"exit",name:"Outlet"}},fluid:"water"}],
      states:[{id:"s1",name:"Run",set:{q:"connected"}},{id:"s2",name:"Service",set:{q:"disconnected"}}]}),{label:"3"});
    const file=system(source);
    expect(setFluid(file.doc,"feed","air",{},"s1").changed).toBe(2);
    expect(setFluid(file.doc,"feed","air",{},"s2").changed).toBe(1);
    expect(problems(file).filter(p=>p.kind==="blocked-outlet").map(p=>p.state)).toEqual(["s2"]);
  });
  it("opens in place with minimum clearance, restores exact positions after reopening, and navigates both ways",()=>{
    const f=system(), use=uses(f)[0]!;
    const doc:Document={...f.doc,parts:[...f.doc.parts,{id:"near",type:"filter",at:[0,15],angle:0,number:1}]};
    const open=displayChild(doc,use,"in-place"), next=uses({...f,doc:open})[0]!;
    const near=open.parts.at(-1)!, b=partBounds(next), n=partBounds(near);
    expect(near.at[0]).toBe(0); expect(n.y0-b.y1).toBe(20);
    const reopened=load(write({...f,doc:open}));
    expect(displayChild(reopened.doc,uses(reopened)[0]!,"block").parts.at(-1)!.at).toEqual([0,15]);
    expect(alongLine({...f,doc:open},"pump",[1,0],"s1")).toBe("A/v");
    expect(alongLine({...f,doc:open},"A/v",[-1,0],"s1")).toBe("pump");
    expect(renderSvg({...f,doc:open},"s2")).toContain('data-part-path="A/v"');
  });
  it("checks the bounds and precision of every saved layout coordinate",()=>{
    const raw=JSON.parse(write(system())), link=raw.children.find((r:{kind:string})=>r.kind==="child-use");
    for (const n of [10000001,-10000001,0.0000001]) for (const name of ["before","after"]) {
      for (const [key,good,bad] of [["moves",[0,0],[n,0]],["routes",[[0,0]],[[0,n]]]] as const) {
        link.layout={moves:{},routes:{},[key]:{pump:{before:good,after:good,[name]:bad}}};
        expect(read(JSON.stringify(raw))).toMatchObject({ok:false,problems:expect.arrayContaining([expect.stringContaining("layout")])});
      }
    }
    link.display="in-place";
    link.layout={moves:{pump:{before:[10000000,0],after:[-9999999,0]}},routes:{}};
    const f=load(raw);
    expect(()=>displayChild(f.doc,uses(f)[0]!,"block")).toThrow(/outside the drawing limits/);
    expect(uses(f)[0]![childLink].display).toBe("in-place");
  });

  it("collapses, updates and reopens layout maps with ordinary Object method names as IDs",()=>{
    const source=issued(), raw=JSON.parse(write(system(source)));
    for (const [i,id] of ["toString","valueOf","hasOwnProperty"].entries()) {
      raw.parts.push({id,type:"filter",name:"Part "+i,at:[i===1 ? 0 : 800+i*100,30]});
      raw.lines.push({id:"l"+i,from:{point:[500+i*100,500]},to:{point:[550+i*100,500]},bends:[]});
    }
    raw.lines[0].id="hasOwnPropertyLine";
    const f=load(raw), opened=load(write({...f,doc:displayChild(f.doc,uses(f)[0]!,"in-place")}));
    const rows=opened.doc.parts.filter(p=>!p.type.startsWith("@")).map(p=>p.id);
    expect(rows).toContain("toString");
    expect(displayChild(opened.doc,uses(opened)[0]!,"block").parts.map(p=>p.at)).toEqual(f.doc.parts.map(p=>p.at));
    expect(checkedWrite({...opened,doc:updateChild(opened.doc,uses(opened)[0]!,source,"3")}).ok).toBe(true);
    for (const id of ["toString","valueOf","hasOwnProperty"]) {
      const plain=JSON.parse(write(system(source)));
      plain.lines[0].id=id;
      const systemWithLine=load(plain);
      const doc=displayChild(systemWithLine.doc,uses(systemWithLine)[0]!,"in-place");
      const again=load(write({...systemWithLine,doc}));
      expect(displayChild(again.doc,uses(again)[0]!,"block").lines[0]!.id).toBe(id);
    }
  });

  it("aligns both frame ports with the example's straight parent pipes",()=>{
    const f=load(example);
    for (const line of f.doc.lines.filter(l=>l.id==="l3" || l.id==="l4"))
      expect(lineRoute(f.doc,line)).toHaveLength(2);
  });

  it("checks 30 uses of a 300-part revision in under 200 ms after each parent edit",()=>{
    const original=issued(), all=Array.from({length:299},(_,i)=>({id:"v"+i,name:"Spare "+i,
      type:"ball-valve",angle:0 as const,at:[i*100,200] as Vec,number:i+1}));
    // The first 150 valves extend the circuit that reaches the parent.
    const onward = all.slice(0,150).map((p,i)=>({
      id:"run"+i,from:{part:p.id,port:"b"},to:i<149 ? {part:all[i+1]!.id,port:"a"} : {point:[15020,200] as Vec,parentPort:{id:"exit",name:"Outlet"}},
      bends:[],fluid:"water",
    }));
    const lines=original.doc.lines.map(l=>l.id==="out" ? {...l,to:{part:"v0",port:"a"}} : l);
    const source=saveRevision({...original,doc:{...original.doc,lines:[...lines,...onward],parts:[...original.doc.parts,...all]}},{label:"4"});
    const f=system(), template=makeUse(f,source,"4","row",[0,0],"Skid");
    const blocks=Array.from({length:30},(_,i)=>({...template,id:"row"+i,name:"Skid "+i,at:[i*400,500] as Vec}));
    const feeds=blocks.map(p=>({id:"feed"+p.id,from:{point:[p.at[0]-160,500] as Vec},to:{part:p.id,port:"entry"},bends:[],fluid:"water"}));
    const doc={...f.doc,parts:[...f.doc.parts,...blocks],lines:[...f.doc.lines,...feeds]};
    expect(problems({...f,doc}).some(p=>p.items[0]?.id==="row29/v298")).toBe(true);
    const times:number[]=[];
    for (let i=0;i<4;i++) {
      const next={...doc,parts:doc.parts.map(p=>p.id==="pump" ? {...p,at:[-300-i*10,0] as Vec} : p),
        lines:doc.lines.map(l=>i%2 && l.id==="feedrow0" ? {...l,fluid:"air"} : l)};
      const start=performance.now(), results=problems({...f,doc:next});
      times.push(performance.now()-start);
      expect(results.filter(p=>p.kind==="blocked-outlet").map(p=>p.state)).toContain("s2");
    }
    console.info("Parent edit checks (ms)",times.map(t=>t.toFixed(1)).join(", "));
    expect(Math.max(...times)).toBeLessThan(200);
  });

  it("compares one revision change and detaches only removed ports at their previous locations",()=>{
    const source=issued(), f=system(source), use=uses(f)[0]!;
    const d=markParentPort(markParentPort(source.doc,"in","from","Feed"),"out","to","");
    const latest=saveRevision({...source,doc:d},{label:"4"});
    expect(portChanges(source,latest)).toEqual(["Renamed port Inlet to Feed.","Removed port Outlet."]);
    const next={...f,doc:updateChild(f.doc,use,latest,"4")};
    expect(next.doc.lines[0]!.to).toEqual(f.doc.lines[0]!.to);
    expect(next.doc.lines[1]!.from).toEqual({point:partPorts(use)[1]!.at});
    const rows=changeRows(f,next);
    expect(rows.filter(r=>r.item==="A").map(r=>r.text)).toEqual(["Changed Filter skid A from revision 3 to revision 4."]);
    const text=fileDiff(f,next,rows);
    expect(text).toContain('"revision": "3"'); expect(text).toContain('"revision": "4"');
    const without={...f,doc:{...f.doc,parts:f.doc.parts.filter(p=>p!==use),lines:[]}};
    expect(changeRows(without,f).map(r=>r.text)).toContain("Added Filter skid A.");
    expect(changeRows(f,without).map(r=>r.text)).toContain("Removed Filter skid A.");
    const replaced=saveRevision({...latest,title:"Reissued skid"},{label:"3",overwrite:true});
    expect(write(revisionCopy(load(write(replaced)),"4"))).toBe(write(revisionCopy(latest,"4")));
    expect(revisionCopy(replaced,"3").title).toBe("Reissued skid");
    expect(sourceId(replaced)).toBe(sourceId(source));
    const raw=JSON.parse(write(f)); raw.children[0].drawing.title="Tampered";
    expect(problems(load(raw)).some(p=>p.kind==="child-content")).toBe(true);
  });
  it("preserves the parent history across a read-only child visit",()=>{
    const app=new App(); app.invalidate=()=>{}; app.load(system()); const use=uses(app.file())[0]!;
    app.commit(displayChild(app.doc,use,"in-place"),[use.id]);
    const text=write(app.file());app.openChild(uses(app.file())[0]!);
    app.commit({...app.doc,lines:[]}); expect(app.doc.lines).toHaveLength(2);
    app.childPath.at(-1)!.restore(); expect(write(app.file())).toBe(text);
    app.undo();expect(uses(app.file())[0]![childLink].display).toBe("block");
  });
  it("copies child choices when duplicating a parent state and restores deleted choices on undo",()=>{
    const app=new App();app.invalidate=()=>{};app.load(system());
    app.showState("s2");
    const added=duplicate(app)!;
    expect(childState(uses(app.file())[0]!,added.id)).toBe("s2");
    remove(app,added.id);
    expect(Object.keys(uses(app.file())[0]![childLink].states)).not.toContain(added.id);
    app.undo();
    expect(childState(uses(app.file())[0]!,added.id)).toBe("s2");
    expect(checkedWrite(app.file()).ok).toBe(true);
  });
  it("keeps child copies and references intact through random edits, display switches and reloads",()=>{
    let f=system(), seed=10071;
    for(let i=0;i<120;i++) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const p=uses(f)[0]!, option=(seed>>>16)%4;
      const doc=option===0 ? displayChild(f.doc,p,"in-place") : option===1 ? displayChild(f.doc,p,"block") :
        option===2 ? setChildState(f.doc,p,"s2",seed&16?"s1":"s2") : setFluid(f.doc,"feed",seed&16?"water":"air").doc;
      f=load(write({...f,doc}));
      expect(problems(f).some(p=>p.kind==="child-content")).toBe(false);
      expect(nets(f.doc)).toContainEqual(["A.entry","A/v.a","pump.out"].sort());
    }
  });
  it("compares the states that the child schematics show",()=>{
    globalThis.requestAnimationFrame ??= () => 1;
    const app=new App(); app.load(system()); startCompare(app);
    expect(comparison(app)!.differences.map(d=>d.text)).toContain("Filter skid A: Filtering → Isolated");
  });
});
