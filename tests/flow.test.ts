import { describe, expect, it, vi } from "vitest";
import { flowOf, type FlowDirection } from "../src/core/flow";
import { newSchematic, read, write, type Schematic } from "../src/core/file";
import { childLink, type End, type EndUse, type OwnType, type Part, type Vec } from "../src/core/model";
import { defaultTank } from "../src/core/part-geometry";
import { changeRows } from "../src/core/change-text";
import { operations } from "../src/core/operations";
import { setEnd } from "../src/core/edit";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { copyLineData } from "../src/core/values";
import { App } from "../src/editor/app";
import { pageFlow, pageWays } from "../src/editor/flow-actions";
import { renderSvg } from "../src/core/svg";
import { arrowSize, flowArrows } from "../src/core/flow-marks";
import { epanet } from "../src/core/export/epanet";
import { problems } from "../src/core/problems";
import { deepFreeze } from "./helpers";

const p = (id:string,type:string,at:Vec=[0,0]):Part=>({id,type,at,angle:0});
const port = (part:string,port:string):End=>({part,port});
const j = (junction:string):End=>({junction});
const point = (use?:EndUse,x=0):End=>({point:[x,0],...(use && {use})});
const boundary = (id:string,x:number)=>({point:[x,0] as Vec,parentPort:{id,name:id}});
type Pair = readonly [End,End];
function sheet(parts:Part[],pairs:Pair[],set:Record<string,string>={}):Schematic {
  const ids=new Set(pairs.flat().flatMap(e=>"junction" in e ? [e.junction] : []));
  return {...newSchematic(),states:[{id:"s1",name:"Run",set}],doc:{parts,
    junctions:[...ids].map(id=>({id,at:[0,0]})),lines:pairs.map(([from,to],i)=>({id:"l"+(i+1),from,to,bends:[]}))}};
}
const F="forward", B="backward", N="none", U="uncertain";
function check(file:Schematic,...directions:FlowDirection[]) {
  const result=flowOf(file,"s1");
  expect(result.lines).toEqual(Object.fromEntries(directions.map((v,i)=>["l"+(i+1),v])));
  return result;
}
function position(file:Schematic,id:string,pos:string) {
  return {...file,states:file.states.map(s=>({...s,set:{...s.set,[id]:pos}}))};
}

describe("pipe directions",()=>{
  it("pumps between equal tanks, respects line orientation and inherits the base state",()=>{
    const file=sheet([p("a","tank"),p("m","pump"),p("b","tank")],[
      [port("a","right"),port("m","in")],[port("b","left"),port("m","out")]]);
    const result=check(deepFreeze(file),F,B);
    expect(result.parts.m).toEqual({in:"in",out:"out"});
    expect(flowOf({...file,title:"New title"},"s1")).toBe(result);
    expect(flowOf({...file,doc:{...file.doc,parts:file.doc.parts.map(part=>({...part,name:part.id,at:[50,0]})),
      lines:file.doc.lines.map(l=>({...l,fluid:"air"}))}},"s1")).toBe(result);
    const stopped=position(file,"m","stopped");
    expect(flowOf({...stopped,states:[...stopped.states,{id:"s2",name:"Idle",set:{}}]},"s2").lines).toEqual({l1:N,l2:N});
  });

  it("stops the whole path at a closed valve",()=>{
    const file=sheet([p("t","tank"),p("v","ball-valve"),p("m","pump")],[
      [point(),port("m","in")],[port("m","out"),port("v","a")],[port("v","b"),port("t","top")]]);
    check(file,F,F,F);
    check(position(file,"v","closed"),N,N,N);
  });

  it("leaves the gauge branch still while the main pipe drains",()=>{
    check(sheet([p("g","pressure-gauge")],[[point("supply"),j("tee")],[j("tee"),port("g","process")],
      [j("tee"),point("drain")]]),F,N,F);
  });

  it("keeps equal parallel pumps forward and isolates a stopped pump",()=>{
    const file=sheet([p("m","pump"),p("n","pump"),p("c","check-valve"),p("d","check-valve"),p("t","tank")],[
      [port("t","bottom"),j("a")],[j("a"),port("m","in")],[port("m","out"),port("c","in")],
      [port("c","out"),j("b")],[j("a"),port("n","in")],[port("n","out"),port("d","in")],
      [port("d","out"),j("b")],[j("b"),port("t","top")]]);
    check(file,F,F,F,F,F,F,F,F);
    check(position(file,"n","stopped"),F,F,F,F,N,N,N,F);
  });

  it("splits the flow around a filter only while the bypass is open",()=>{
    const file=sheet([p("f","filter"),p("v","ball-valve")],[[point("supply"),j("a")],
      [j("a"),port("f","in")],[port("f","out"),j("b")],[j("a"),port("v","a")],
      [port("v","b"),j("b")],[j("b"),point()]]);
    check(file,F,F,F,F,F,F);
    check(position(file,"v","closed"),F,F,F,N,N,F);
  });

  it("circulates in a closed loop without a reservoir",()=>{
    check(sheet([p("m","pump"),p("f","filter")],[[port("m","out"),port("f","in")],
      [port("f","out"),port("m","in")]]),F,F);
  });

  it("drains by gravity through an open valve, including its free port",()=>{
    const parts=[p("t","tank"),p("v","ball-valve")];
    const inlet:Pair=[port("t","bottom"),port("v","a")];
    check(sheet(parts,[inlet,[point("drain"),port("v","b")]]),F,B);
    expect(check(sheet(parts,[inlet]),F).parts.v).toEqual({a:"in",b:"out"});
    check(sheet([p("t","tank"),p("f","filter")],[[port("t","bottom"),port("f","in")]]),N);
  });

  it.each(["check-valve","pressure-reducing-valve","relief-valve"])("supplies a tank through a %s in only one direction",type=>{
    const file=sheet([p("v",type),p("t","tank")],[[point("supply"),port("v","in")],
      [port("v","out"),port("t","top")]],type==="relief-valve" ? {v:"open"} : {});
    check(file,F,F);
    check({...file,doc:{...file.doc,lines:file.doc.lines.map((l,i)=>
      i===0 ? {...l,to:port("v","out")} : {...l,from:port("v","in")})}},N,N);
    if (type==="relief-valve") check(position(file,"v","closed"),N,N);
  });

  it("feeds both tanks at a tee and leaves a pipe between equal tanks still",()=>{
    const tanks=[p("a","tank"),p("b","tank")];
    check(sheet(tanks,[[point("supply"),j("tee")],[port("a","top"),j("tee")],[j("tee"),port("b","left")]]),F,B,F);
    check(sheet(tanks,[[port("a","bottom"),port("b","left")]]),N);
  });

  it("marks a bridge with unknown resistances uncertain",()=>{
    check(sheet([],[[point("supply"),j("a")],[j("a"),j("b")],[j("b"),j("z")],
      [j("a"),j("c")],[j("c"),j("z")],[j("b"),j("c")],[j("z"),point("drain")]]),F,F,F,F,F,U,F);
  });

  it("varies the pump head against the supply and keeps separate circuits independent",()=>{
    check(sheet([p("m","pump")],[[point("drain"),port("m","in")],[port("m","out"),point("supply")],
      [point("supply"),point("drain")]]),U,U,F);
  });

  it("joins paired connectors and vents an unpaired connector",()=>{
    const connector=(id:string,name:string)=>({...p(id,"off-page-connector"),connectorName:name});
    check(sheet([connector("a","Left"),connector("b","Left"),connector("c","End")],
      [[point("supply"),port("a","port")],[port("b","port"),port("c","port")]]),F,F);
    check(sheet([connector("a","Left"),connector("b","Left")],
      [[point("supply"),port("a","port")],[port("b","port"),point("supply")]]),N,N);
  });

  it("treats each port of a tank that holds no liquid as a separate reservoir at the same head",()=>{
    const file=sheet([p("s","pump"),p("r","pump"),{...p("t","tank"),tank:{...defaultTank,holdsLiquid:false}}],[
      [point(),port("s","in")],[port("s","out"),port("t","top")],
      [port("t","bottom"),port("r","in")],[port("r","out"),point()]]);
    check(file,F,F,F,F);
    check(position(file,"r","stopped"),F,F,N,N);
  });

  it("runs a return pump skid with a selector valve, compressed air and an air bleed",()=>{
    const file=sheet([p("t","tank"),p("w","tank"),p("v","three-way-ball-valve"),p("m","aodd-pump"),p("n","aodd-pump"),
      p("o","orifice"),p("f","muffler"),p("c","check-valve"),p("d","check-valve"),p("end","tank")],[
      [port("t","right"),port("v","a")],[port("w","right"),port("v","b")],[port("v","common"),j("in")],
      [j("in"),port("m","in")],[j("in"),port("n","in")],[port("m","out"),port("c","in")],[port("n","out"),port("d","in")],
      [port("c","out"),j("out")],[port("d","out"),j("out")],[j("out"),port("end","left")],
      [point("supply"),j("air")],[j("air"),port("m","air")],[j("air"),port("n","air")],[j("air"),port("o","in")],[port("o","out"),port("f","in")]],
      {n:"stopped"});
    check(file,F,N,F,F,N,F,N,F,N,F,F,F,N,F,F);
    check(position(position(file,"v","b"),"n","running"),N,F,F,F,F,F,F,F,F,F,F,F,F,F,F);
  });
  it("uses the selected paths and stop role of an own type",()=>{
    const positions=[{id:"left",name:"Left",role:"go",paths:[["a","b"]]},
      {id:"right",name:"Right",role:"go",paths:[["a","c"]]}, {id:"off",name:"Off",role:"stop",paths:[["a","b","c"]]}] as const;
    const type:OwnType={id:"selector",name:"Selector",group:"own",letters:"SL",shapes:[],bounds:{x0:-10,x1:10,y0:-10,y1:10},
      ports:["a","b","c"].map(name=>({name,at:[0,0],direction:[1,0]})),positions};
    const base=sheet([p("v","selector")],[[point("supply"),port("v","a")],[port("v","b"),point()],[port("v","c"),point()]]);
    const file={...base,doc:{...base.doc,library:{types:[type],symbols:[]}}};
    check(file,F,F,N);
    check(position(file,"v","right"),F,N,F);
    check(position(file,"v","off"),N,N,N);
  });
});

function use(id:string,copy:Schematic,state="s1"):Part {
  return {...p(id,"@schematic"),name:id,[childLink]:{copy,states:{s1:state},display:"block",
    revision:"A",date:"2026-01-01T00:00:00Z",check:"test",drawingId:"drawing-"+id}};
}
it("solves two uses in different states through a nested child, with qualified identifiers",()=>{
  const valve=sheet([p("v","ball-valve")],[[boundary("a",-40),port("v","a")],[port("v","b"),boundary("b",40)]]);
  const skid={...valve,states:[...valve.states,{id:"s2",name:"Isolated",set:{v:"closed"}}]};
  const pair=sheet([use("A",skid),use("B",skid,"s2")],[[boundary("in",-90),j("tee")],
    [j("tee"),port("A","a")],[j("tee"),port("B","a")],[port("A","b"),point("drain")],[port("B","b"),point("drain")]]);
  const file=sheet([use("pair",pair)],[[point("supply"),port("pair","in")]]);
  expect(flowOf(file,"s1").lines).toEqual({l1:F,"pair/l1":F,"pair/l2":F,"pair/l3":N,"pair/l4":F,"pair/l5":N,
    "pair/A/l1":F,"pair/A/l2":F,"pair/B/l1":N,"pair/B/l2":N});
  expect(flowOf(file,"s1").parts["pair/A"]).toEqual({a:"in",b:"out"});
  check(valve,N,N);
});

it("preserves a child supply while open and uses the connected parent pipe when attached",()=>{
  const child=sheet([],[[{...boundary("feed",0),use:"supply"},point("drain",80)]]);
  const block=use("C",child), visible={...block,[childLink]:{...block[childLink]!,display:"in-place" as const}};
  const open=sheet([visible],[]), joined=sheet([visible],[[point("drain"),port("C","feed")]]);
  expect(flowOf(open,"s1").lines).toEqual({"C/l1":F});
  expect(flowOf(joined,"s1").lines).toEqual({"C/l1":N,l1:N});
  const mark='points="8,0 0,4 0,-4"';
  expect(renderSvg(open)).toContain(mark);
  expect(renderSvg(joined)).not.toContain(mark);
});

it("vents an exposed child connector only while it is open on the parent",()=>{
  const named=(id:string)=>({...p(id,"off-page-connector"),connectorName:"Feed"});
  const child=sheet([{...named("a"),parentPort:{id:"external",name:"External"}},named("b")],
    [[port("b","port"),boundary("tail",80)]]);
  for (const feed of ["external","tail"]) {
    const file=sheet([use("C",child),use("D",child)],[[point("supply"),port("C",feed)]]);
    const result=flowOf(file,"s1");
    expect(result.lines).toEqual({l1:F,"C/l1":feed==="external" ? F : B,"D/l1":N});
    expect(result.parts.C).toEqual(feed==="external" ? {external:"in",tail:"out"} : {external:"out",tail:"in"});
  }
});

it("balances flow at each internal junction in seeded random networks",()=>{
  let seed=9127;
  const random=(n:number)=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32*n)|0;
  for (let run=0;run<80;run++) {
    const pairs:Pair[]=[];
    const wire=(a:End,b:End)=>pairs.push(random(2) ? [a,b] : [b,a]);
    const count=3+random(15);
    wire(point("supply"),j("0"));
    for (let i=1;i<count;i++) wire(j(String(random(i))),j(String(i)));
    wire(j(String(count-1)),point("drain"));
    for (let i=0;i<count;i++) {
      if (random(4)===0) wire(j(String(i)),point("drain"));
      if (run%2 && i>0 && random(3)===0) wire(j(String(random(i))),j(String(i)));
    }
    const file=sheet([],pairs), {lines}=flowOf(file,"s1");
    expect(Object.values(lines)).toContainEqual(expect.stringMatching(/^(forward|backward)$/));
    for (const junction of file.doc.junctions) {
      const signs=new Set<number>();
      let active=0;
      for (const l of file.doc.lines) for (const side of ["from","to"] as const) {
        const e=l[side];
        if (!("junction" in e) || e.junction!==junction.id || lines[l.id]===N) continue;
        active++;
        if (lines[l.id]===U) {
          expect(run%2).toBe(1); // Every tree has a unique direction on each flowing branch.
          signs.add(1); signs.add(-1);
        } else signs.add((side==="from" ? 1 : -1)*(lines[l.id]===F ? 1 : -1));
      }
      expect(signs.size).not.toBe(1);
      expect(active).not.toBe(1);
    }
  }
});

it("solves a 300-part pipe train and five connected child copies within the time limits",()=>{
  function train(n:number) {
    const parts=Array.from({length:n},(_,i)=>p("p"+i,i===0 ? "pump" : "filter",[i*100,0]));
    const pairs:Pair[]=[[boundary("in",-60),port("p0","in")]];
    for (let i=1;i<n;i++) pairs.push([port("p"+(i-1),"out"),port("p"+i,"in")]);
    pairs.push([port("p"+(n-1),"out"),boundary("out",n*100)]);
    return sheet(parts,pairs);
  }
  const child=train(300), count=5, parts=Array.from({length:count},(_,i)=>use("c"+i,child));
  const pairs:Pair[]=[[point(),port("c0","in")]];
  for (let i=1;i<count;i++) pairs.push([port("c"+(i-1),"out"),port("c"+i,"in")]);
  pairs.push([port("c4","out"),point()]);
  for (const [file,budget,size] of [[child,30,301],[sheet(parts,pairs),150,1511]] as const) {
    const start=performance.now(), result=flowOf(file,"s1"), ms=performance.now()-start;
    expect(Object.keys(result.lines)).toHaveLength(size);
    expect(new Set(Object.values(result.lines))).toEqual(new Set([F]));
    expect(ms).toBeLessThan(budget);
    console.info(`${size} lines: ${ms.toFixed(1)} ms`);
  }
});

function load(text:string):Schematic {
  const r=read(text);
  if (!r.ok) throw Error(r.problems.join(" "));
  return r.file;
}
it("edits, copies, saves and restores end marks and exports their symbols and supply head",()=>{
  const file=newSchematic();
  const r=operations(file,[{op:"connect",from:point("supply"),to:point(undefined,80),fluid:"water"},
    {op:"set_line",line:"l1",toUse:"drain"},{op:"connect",from:{point:[0,80]},to:{point:[80,80]}}]);
  if (!r.ok) throw Error(r.message);
  const marked=r.file, line=marked.doc.lines[0]!;
  expect(problems(marked).filter(p=>p.kind==="loose-end").map(p=>p.items[0]!.id)).toEqual(["l2","l2"]);
  const copied=copyLineData(marked.doc,line,"l2").lines[1]!;
  expect([copied.from,copied.to]).toEqual([{point:[0,80]},{point:[80,80]}]);
  expect(load(write(marked)).doc.lines[0]).toEqual(line);
  const saved=saveRevision(marked,{label:"A"});
  const cleared=operations(saved,[{op:"set_line",line:"l1",fromUse:null}]);
  if (!cleared.ok) throw Error(cleared.message);
  expect(changeRows(saved,cleared.file).map(row=>row.text).join(" ")).toMatch(/Removed the supply mark from the start/);
  expect(revisionCopy(load(write(cleared.file)),"A").doc.lines[0]!.from).toEqual(line.from);
  const svg=renderSvg(marked);
  expect(svg).toContain('points="8,0 0,4 0,-4"');
  expect(svg).toContain('points="80,0 72,-4 72,4"');
  const inp=epanet(marked,{system:"l1"});
  expect(inp.text).toMatch(/\[RESERVOIRS\]\s+R1 5 /);
  expect(inp.text).toMatch(/\[JUNCTIONS\]\s+J2 0 0 /);
  expect(inp.notes.join(" ")).toMatch(/placeholder head of 5/);
  expect(inp.notes.join(" ")).not.toMatch(/no tank or reservoir/);
});

it("keeps a mark when moved, removes it when attached and rejects invalid marks",()=>{
  const file=sheet([p("v","ball-valve",[180,0])],[[point("supply"),point("drain",80)],[j("tee"),point(undefined,200)]]);
  for (const target of [point(undefined,-40),port("v","a"),j("tee")]) {
    const r=setEnd(file.doc,"l1","from",target);
    if (!r.ok) throw Error(r.reason);
    expect(r.doc.lines[0]!.from).toEqual("point" in target ? {...target,use:"supply"} : target);
  }
  const text=write(file), raw=JSON.parse(text);
  for (const end of [{point:[0,0],use:"feed"},{junction:"tee",use:"supply"},{part:"v",port:"a",use:"drain"}]) {
    raw.lines[0].from=end;
    const r=read(JSON.stringify(raw));
    expect(r.ok ? "" : r.problems.join(" ")).toMatch(/use.*point end/);
  }
  expect(operations(file,[{op:"set_line",line:"l2",fromUse:"supply"}])).toMatchObject({ok:false,message:expect.stringContaining("is connected")});
});

it("puts an arrow on each long segment, on the longest one of a short pipe, and more on a long pipe",()=>{
  const straights=(points:Vec[])=>points.slice(1).map((to,segment)=>({segment,from:points[segment]!,to}));
  const route=straights([[0,0],[40,0],[40,10],[100,10]]);
  expect(flowArrows(route,"forward")).toEqual([[[24.5,0],[15.5,4.5],[15.5,-4.5]],[[74.5,10],[65.5,14.5],[65.5,5.5]]]);
  expect(flowArrows(route,"backward")[0]![0]).toEqual([15.5,0]);
  expect(flowArrows(straights([[0,0],[0,12]]),"forward")).toHaveLength(1);
  expect(flowArrows(straights([[0,0],[480,0]]),"forward")).toHaveLength(3);
  for (const direction of ["none","uncertain",undefined] as const) expect(flowArrows(route,direction)).toEqual([]);
  expect([2,1,0.8,0.4,0.1].map(arrowSize)).toEqual([1,1,1,2,3]);
});

it("draws the flow in an exported image, also inside a child",()=>{
  const child=sheet([p("v","ball-valve")],[[{point:[-60,0],parentPort:{id:"i",name:"In"}},port("v","a")],[port("v","b"),{point:[60,0],parentPort:{id:"o",name:"Out"}}]]);
  const block=use("c",child), place={...block,[childLink]:{...block[childLink]!,display:"in-place" as const}};
  const file=sheet([place,p("t","tank",[300,0])],[[point("supply",-200),port("c","i")],[port("c","o"),port("t","left")]]);
  const flow=flowOf(file,"s1");
  expect(flow.lines).toEqual({l1:F,l2:F,"c/l1":F,"c/l2":F});
  const plain=renderSvg(file), shown=renderSvg(file,"s1","light",undefined,undefined,flow);
  expect((shown.match(/<polygon/g) ?? []).length-(plain.match(/<polygon/g) ?? []).length).toBeGreaterThanOrEqual(4);
  expect(shown).not.toContain("flow-beads");
});

it("keeps the flow of the parent in an opened child",()=>{
  const child=sheet([p("v","ball-valve")],[[{point:[-60,0],parentPort:{id:"i",name:"In"}},port("v","a")],[port("v","b"),{point:[60,0],parentPort:{id:"o",name:"Out"}}]]);
  vi.stubGlobal("requestAnimationFrame",()=>0);
  const block=use("c",child), app=new App();
  app.load(sheet([block,p("t","tank",[300,0])],[[point("supply",-200),port("c","i")],[port("c","o"),port("t","left")]]));
  app.openChild(app.doc.parts[0] as Parameters<App["openChild"]>[0]);
  expect(pageFlow(app).lines).toEqual({l1:F,l2:F});
  expect(pageFlow(app)).toBe(pageFlow(app));
  expect(flowOf(app.file(),app.stateId).lines).toEqual({l1:N,l2:N});
  // A collapsed section in the child has the same flow at its ports.
  const opened=app.file(), section={id:"s",name:"S",members:[opened.doc.parts[0]!.id],collapsed:true};
  const grouped={...opened,doc:{...opened.doc,sections:[section]}};
  expect([...pageWays({childPath:app.childPath,file:()=>grouped}).values()].sort()).toEqual(["in","out"]);
  // The marks stay the same when a valve of the parent is closed in the state on the page.
  const gated=sheet([use("c",child),p("w","ball-valve",[-200,0]),p("t","tank",[300,0])],
    [[point("supply",-400),port("w","a")],[port("w","b"),port("c","i")],[port("c","o"),port("t","left")]],{w:"closed"});
  app.load({...gated,states:[...gated.states,{id:"s2",name:"Open",set:{w:"open"}}]});
  app.openChild(app.doc.parts[0] as Parameters<App["openChild"]>[0]);
  expect(pageFlow(app).lines).toEqual({l1:N,l2:N});
  expect([...pageWays({childPath:app.childPath,file:()=>grouped}).values()].sort()).toEqual(["in","out"]);
  // The user looks at another state of the middle drawing, so the parent of it does not decide the flow any more.
  const middle=sheet([use("c",child),p("t","tank",[300,0])],[[point("supply",-200),port("c","i")],[port("c","o"),port("t","left")]]);
  app.load(sheet([use("m",{...middle,states:[...middle.states,{id:"s2",name:"Shut",set:{}}]})],[]));
  app.openChild(app.doc.parts[0] as Parameters<App["openChild"]>[0]);
  app.showState("s2",false);
  const own=flowOf(app.file(),app.stateId);
  expect(pageFlow(app)).toBe(own);
  app.openChild(app.doc.parts[0] as Parameters<App["openChild"]>[0]);
  expect(pageFlow(app).lines).toEqual({l1:own.lines["c/l1"],l2:own.lines["c/l2"]});
});
