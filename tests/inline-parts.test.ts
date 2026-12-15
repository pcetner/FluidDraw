import { expect, it } from "vitest";
import exchangerFile from "../examples/heat-exchanger.fluid.json?raw";
import plan from "../docs/plan.md?raw";
import format from "../docs/format.md?raw";
import { linesAt } from "../src/core/connect";
import { deleteItems, idSource, insertPart } from "../src/core/edit";
import { newSchematic, write } from "../src/core/file";
import { ANGLES, rotate } from "../src/core/geometry";
import type { Document, Vec } from "../src/core/model";
import { lineRoute } from "../src/core/route";
import { inlineRun } from "../src/core/slide";
import { makeDrag, newPart, planDrag } from "../src/editor/drag-parts";
import { add, cross, edited, load, port, threeWay as valve } from "./access-fixtures";
import { deepFreeze, part } from "./helpers";
import { random } from "./random-ops";

const chosen = {parts:["p1"],lines:[],junctions:[]};

it("documents what deleting a part in a pipe does to the pipe and its values",()=>{
  const rule = "When a part in a pipe is deleted, the pipe closes again if both sides carry the same fluid. The first line keeps its values, and a message names the values that were removed.";
  expect(plan).toContain(rule);
  expect(format.split(/\r?\n/).find(line=>line.includes("`delete`"))).toContain(rule);
});

it("inserts through the operation with a connected branch, then heals the pipe and leaves the branch loose",()=>{
  const before=edited([{op:"add_type",type:valve},add(valve.id,0,100),add("pump",-200),
    {op:"connect",from:port("p2","out"),to:{point:[200,0]}},
    {op:"connect",from:port("p1","C"),to:{point:[0,200]}}]);
  const file=edited([{op:"insert_part",part:"p1",line:"l1",at:[0,0]}],before);
  expect(file.doc.lines.map(l=>l.id)).toEqual(["l1","l3","l2"]);
  expect(linesAt(file.doc,port("p1","C"))[0]?.id).toBe("l2");
  const healed=edited([{op:"delete",id:"p1"}],file);
  expect(healed.doc.lines[0]).toEqual(before.doc.lines[0]);
  expect(healed.doc.lines[1]?.from).toEqual({point:[0,20]});
});

it("rejects separate fluid paths, offset ports, and the heat exchanger in both preview and insertion",()=>{
  const exchanger=load(exchangerFile).doc.library!.types[0]!;
  for (const type of [exchanger,{...valve,paths:[["A","C"],["B"]]},
    {...valve,ports:valve.ports.map(p=>p.name==="B"?{...p,at:[30,10] as Vec}:p)}]) {
    const doc:Document={parts:[],junctions:[],library:{types:[type],symbols:[]},
      lines:[{id:"main",from:{point:[-200,0]},to:{point:[200,0]},bends:[]}]};
    const ctx={doc,ids:idSource(),view:{scale:1}};
    const plan=newPart(ctx,type.id).plan([0,0],false);
    expect(plan.overlay.targetLines).toEqual([]);
    const placed=plan.commit();
    expect(insertPart(placed,"p1","main",[0,0],ctx.ids)).toBeUndefined();
  }
});

it("heals a hand-routed pipe through two deleted parts and preserves its bends after a reload",()=>{
  const line={id:"l1",from:{point:[-160,100] as Vec},to:{point:[160,100] as Vec},bends:[[-160,-60],[160,-60]] as Vec[],fluid:"water"};
  const base:Document={parts:[part("p1",valve.id,[0,200]),part("p2",valve.id,[80,200])],junctions:[],lines:[line],
    library:{types:[valve],symbols:[]}};
  const ids=idSource({part:2,line:1,state:1});
  const first=insertPart(base,"p1","l1",[-80,-60],ids)!;
  const both=insertPart(first,"p2","l2",[80,-60],ids)!;
  const saved=load(write({...newSchematic(),doc:both,lastId:ids.last()})).doc;
  const result=deleteItems(saved,{parts:["p1","p2"],junctions:[],lines:[]});
  expect(result.lines).toHaveLength(1);
  expect(lineRoute(result,result.lines[0]!)).toEqual([line.from.point,...line.bends,line.to.point]);
});

it("keeps incompatible fluid assignments separate when a through part is removed",()=>{
  for (const fluid of ["oil",undefined]) {
    const doc:Document={parts:[part("p1",valve.id,[0,0])],junctions:[],library:{types:[valve],symbols:[]},lines:[
      {id:"l1",from:{point:[-100,0]},to:port("p1","A"),fluid:"water",bends:[]},
      {id:"l2",from:port("p1","B"),to:{point:[100,0]},fluid,bends:[]}]};
    const result=deleteItems(doc,chosen);
    expect(result.lines.map(l=>l.fluid)).toEqual(["water",fluid]);
    expect(result.lines.map(l=>[l.from,l.to])).toEqual([[{point:[-100,0]},{point:[-30,0]}],[{point:[30,0]},{point:[100,0]}]]);
  }
});

it("keeps preview, drop, slide, and deletion consistent for random turns, pipe directions, and port orders",()=>{
  for (let seed=1; seed<=160; seed++) {
    const r=random(seed), template=r()<0.5 ? valve : cross;
    const shuffled=[...template.ports];
    for (let i=shuffled.length-1;i>0;i--) {
      const j=Math.floor(r()*(i+1));
      [shuffled[i],shuffled[j]]=[shuffled[j]!,shuffled[i]!];
    }
    const type={...template,ports:shuffled,paths:r()<0.5 ? undefined : [shuffled.map(p=>p.name)]};
    const axis=r()<0.5 ? 0:1, sign=r()<0.5 ? 1:-1;
    const onPipe=(v:number):Vec=>axis===0 ? [v,0] : [0,v];
    const from=onPipe(-200*sign),to=onPipe(200*sign), at=onPipe(Math.floor(r()*15-7)*10);
    const fromLibrary=r()<0.5, turn=fromLibrary ? 0 : ANGLES[Math.floor(r()*4)]!;
    const doc:Document=deepFreeze({parts:fromLibrary ? [] : [part("p1",type.id,[350,350],turn)],junctions:[],
      lines:[{id:"main",from:{point:from},to:{point:to},bends:[],fluid:"water"}],library:{types:[type],symbols:[]}});
    const ctx={doc,ids:idSource(),view:{scale:1}};
    const plan=fromLibrary ? newPart(ctx,type.id).plan(at,false) : planDrag(ctx,makeDrag(doc,chosen,{kind:"part",id:"p1"}),at,false);
    const done=plan.commit(), placed=done.parts[0]!;
    expect(plan.preview.parts).toEqual(done.parts);
    expect(plan.preview.lines.map(l=>[l.from,l.to])).toEqual(done.lines.map(l=>[l.from,l.to]));
    expect(plan.overlay.targetLines).toEqual(plan.preview.lines.map(l=>l.id));
    if (template===cross || rotate([-1,0],turn)[axis]!==0) expect(placed.angle).toBe(turn);
    for (const p of shuffled) {
      const direction=rotate(p.direction,placed.angle)[axis], end={part:"p1",port:p.name};
      if (direction===0) expect(linesAt(done,end)).toHaveLength(0);
      else if (direction===-sign) expect(done.lines[0]!.to).toEqual(end);
      else expect(done.lines[1]!.from).toEqual(end);
    }
    expect(inlineRun(done,"p1")).toMatchObject({axis,both:true});
    const slideTo=onPipe(100*sign);
    const slid=planDrag(ctx,makeDrag(done,chosen,{kind:"part",id:"p1"}),slideTo,false).commit();
    expect(slid.parts[0]?.at).toEqual(slideTo);
    const healed=deleteItems(slid,chosen);
    expect(healed.lines).toEqual(doc.lines);
    expect(lineRoute(healed,healed.lines[0]!)).toEqual([from,to]);
  }
});
