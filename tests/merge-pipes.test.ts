import { expect, it } from "vitest";
import { read } from "../src/core/file";
import { idSource } from "../src/core/edit";
import { mergeBeside as beside, mergeMoved, mergeShared } from "../src/core/merge-pipes";
import { lineRoute } from "../src/core/route";
import { nets } from "../src/core/connect";
import type { Document } from "../src/core/model";

function open(extra: object = {}): Document {
  const r = read(JSON.stringify({format:"fluiddraw",version:1,title:"Merge",
    parts:[{id:"f",type:"ball-valve",at:[0,0]},{id:"c1",type:"check-valve",at:[500,0],angle:180},{id:"c2",type:"check-valve",at:[400,60],angle:270}],
    junctions:[{id:"j",at:[200,0]}],
    lines:[{id:"main",from:{part:"c1",port:"out"},to:{junction:"j"}},{id:"rest",from:{junction:"j"},to:{part:"f",port:"b"}},
      {id:"branch",from:{part:"c2",port:"out"},to:{junction:"j"},bends:[[400,-20],[200,-20]]}],...extra}));
  if (!r.ok) throw Error(r.problems.join());
  return r.file.doc;
}
const ids = () => idSource({junction:90,line:90});
const mergeBeside = (doc: Document, id: string) => beside(doc,id,ids)?.doc;
const routes = (doc: Document) => Object.fromEntries(doc.lines.map(l => [l.id,lineRoute(doc,l)]));

it("moves the junction to the place where two pipes separate",() => {
  const doc = open(), merged = mergeMoved(doc,"branch",1,20,ids())!;
  expect(merged.junctions).toEqual([{id:"j",at:[400,0]}]);
  expect(merged.lines.map(l => l.bends)).toEqual([[],[],[]]);
  expect(routes(merged).branch!.every(p => p[0] === 400)).toBe(true);
  expect(nets(merged).map(n => [...n].sort())).toEqual(nets(doc).map(n => [...n].sort()));
  expect(mergeMoved(doc,"branch",1,10,ids())).toBeUndefined();
  expect(mergeShared(merged,"branch",ids())).toBe(merged);
});

it("merges a pipe that runs close beside another one",() => {
  for (const id of ["branch","main"]) expect(mergeBeside(open(),id)?.junctions,id).toEqual([{id:"j",at:[400,0]}]);
  const far = open({lines:open().lines.map(l => l.id === "branch" ? {...l,bends:[[400,-200],[200,-200]]} : l)});
  expect(mergeBeside(far,"branch")).toBeUndefined();
  expect(mergeBeside(mergeBeside(open(),"branch")!,"branch")).toBeUndefined();
});

it("continues past a tee in the other pipe, and joins the pipe that the first junction leaves",() => {
  const doc = open({parts:[...open().parts,{id:"g",type:"pressure-gauge",at:[300,-100]}],junctions:[{id:"j",at:[200,0]},{id:"k",at:[300,0]}],
    lines:[{id:"main",from:{part:"c1",port:"out"},to:{junction:"k"}},{id:"mid",from:{junction:"k"},to:{junction:"j"}},
      {id:"tap",from:{junction:"k"},to:{part:"g",port:"process"}},{id:"rest",from:{junction:"j"},to:{part:"f",port:"b"}},
      {id:"branch",from:{part:"c2",port:"out"},to:{junction:"j"},bends:[[400,0]]}]});
  const merged = mergeBeside(doc,"branch")!;
  expect(merged.junctions.map(j => j.at).sort()).toEqual([[300,0],[400,0]]);
  expect(nets(merged)).toHaveLength(1);
  expect(merged.lines).toHaveLength(5);
});

it("keeps the junction of other branches, and does not merge pipes without a common junction",() => {
  const doc = open({parts:[...open().parts,{id:"g",type:"pressure-gauge",at:[200,-100]}],
    lines:[...open().lines.map(l => l.id === "branch" ? {...l,bends:[[400,0]]} : l),{id:"tap",from:{junction:"j"},to:{part:"g",port:"process"}}]});
  const merged = mergeBeside(doc,"branch")!;
  expect(merged.junctions.map(j => j.at)).toEqual([[200,0],[400,0]]);
  expect(merged.lines).toHaveLength(5);
  // The new shared pipe has the values that both pipes have.
  const value = (text: string,mark?: string) => [{value:text,marks:mark ? [mark] : []}];
  const valued = {...doc,lines:doc.lines.map(l => l.id === "branch" ? {...l,fluid:"water",size:value("2 in"),material:value("PVC"),length:value("3 ft"),pressure:value("10 psig","measured")}
    : l.id === "main" ? {...l,fluid:"water",size:value("2 in"),material:value("Copper"),length:value("3 ft"),pressure:value("10 psig","measured")} : l)} as Document;
  const {id,from,to,bends,...values} = mergeBeside(valued,"branch")!.lines.at(-1)!;
  expect(id).toBe("l91");
  expect(values).toEqual({fluid:"water",size:value("2 in")});
  const apart = open({junctions:[],parts:open().parts,lines:[{id:"main",from:{part:"c1",port:"out"},to:{part:"f",port:"b"}},{id:"branch",from:{part:"c2",port:"out"},to:{point:[200,0]},bends:[[400,0]]}]});
  expect(mergeBeside(apart,"branch")).toBeUndefined();
});
