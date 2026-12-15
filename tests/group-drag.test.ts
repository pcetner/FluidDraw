import { expect, it } from "vitest";
import { read } from "../src/core/file";
import { moveGroup, withJunctions } from "../src/core/group-drag";
import { endPosition } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import type { Document } from "../src/core/model";

const pipe = (id: string, from: object, to: object) => ({id,from,to});
const p = (part: string, port: string) => ({part,port}), j = (junction: string) => ({junction});
/** A row of parts between an upright main pipe and a tank, with a gauge on a tee. */
function row(): Document {
  const r = read(JSON.stringify({format:"fluiddraw",version:1,title:"Row",
    parts:[{id:"top",type:"ball-valve",at:[0,-200],angle:90},{id:"bottom",type:"ball-valve",at:[0,200],angle:90},
      {id:"gauge",type:"pressure-gauge",at:[40,-40]},{id:"valve",type:"ball-valve",at:[100,0]},{id:"last",type:"ball-valve",at:[180,0]},
      {id:"tank",type:"tank",at:[260,0],tank:{width:8,height:20,shape:"box",ports:[{name:"inlet",side:"left",place:0},{name:"drain",side:"bottom",place:0}]}}],
    junctions:[{id:"main",at:[0,0]},{id:"tee",at:[40,0]}],
    lines:[pipe("up",p("top","b"),j("main")),pipe("down",j("main"),p("bottom","a")),pipe("in",j("main"),j("tee")),pipe("tap",p("gauge","process"),j("tee")),
      pipe("to",j("tee"),p("valve","a")),pipe("mid",p("valve","b"),p("last","a")),pipe("out",p("last","b"),p("tank","inlet"))]}));
  if (!r.ok) throw Error(r.problems.join());
  return r.file.doc;
}
const parts = {parts:["gauge","valve","last"],junctions:[],lines:[]};
const corners = (doc: Document) => Object.fromEntries(doc.lines.map(l => [l.id,lineRoute(doc,l).length-2]));

it("takes the tee between the parts along, and not the junction at the edge of the group",() => {
  expect(withJunctions(row(),parts).junctions).toEqual(["tee"]);
  expect(withJunctions(row(),{parts:["valve"],junctions:[],lines:[]}).junctions).toEqual([]);
});

it("keeps each pipe straight when a row moves along the main pipe and the tank",() => {
  const doc = row(), before = corners(doc), moved = moveGroup(doc,withJunctions(doc,parts),[0,30]);
  expect(corners(moved)).toEqual(before);
  expect(endPosition(moved,{junction:"main"})).toEqual([0,30]);
  expect(endPosition(moved,{junction:"tee"})).toEqual([40,30]);
  expect(endPosition(moved,p("tank","inlet"))![1]).toBe(endPosition(doc,p("tank","inlet"))![1]+30);
  expect(moved.parts.find(x => x.id === "tank")!.at).toEqual([260,0]);
  expect(moved.lines.map(l => [l.id,l.from,l.to])).toEqual(doc.lines.map(l => [l.id,l.from,l.to]));
});

it("bends the pipes when the junction or the port cannot go so far",() => {
  const doc = row(), moved = moveGroup(doc,withJunctions(doc,parts),[0,400]);
  expect(endPosition(moved,{junction:"main"})).toEqual([0,0]);
  expect(endPosition(moved,p("tank","inlet"))).toEqual(endPosition(doc,p("tank","inlet")));
  expect(moved.parts.find(x => x.id === "valve")!.at).toEqual([100,400]);
});

it("makes one step between two ports that face each other at a short distance",() => {
  const r = read(JSON.stringify({format:"fluiddraw",version:1,title:"Near",parts:[{id:"a",type:"ball-valve",at:[0,0]},{id:"b",type:"ball-valve",at:[60,30]}],
    lines:[pipe("l",p("a","b"),p("b","a"))]}));
  if (!r.ok) throw Error(r.problems.join());
  expect(lineRoute(r.file.doc,r.file.doc.lines[0]!)).toEqual([[20,0],[30,0],[30,30],[40,30]]);
});
