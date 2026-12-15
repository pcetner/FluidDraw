import { expect, it } from "vitest";
import { read } from "../src/core/file";
import { problems } from "../src/core/problems";
import { outlineBoxes } from "../src/core/outlines";
import { rectsOverlap } from "../src/core/geometry";
import { drawingLabels } from "../src/core/capacity-labels";
import { coveredNames, wantedNames } from "../src/core/labels";
import { drawingTextWidth } from "../src/core/notes";
import { partNames } from "../src/core/names";

function labelled(extra: object) {
  const result = read(JSON.stringify({format:"fluiddraw",version:1,title:"Outlines",
    parts:[{id:"a",type:"ball-valve",at:[0,0],name:"Transfer valve"},{id:"b",type:"ball-valve",at:[0,120],name:"Valve"}],...extra}));
  if (!result.ok) throw new Error(result.problems.join());
  const {doc,style} = result.file, wanted = wantedNames(doc,partNames(doc,result.file),14,drawingTextWidth);
  return {file:result.file,doc,wanted,labels:drawingLabels(doc,wanted,style,14)};
}
const usual = labelled({}).labels.find(l => l.part === "a")!.box;

it("keeps a name clear of the edge of a rectangle, and lets it lie inside",() => {
  const y = Math.round((usual.y0+usual.y1)/2);
  const edge = {id:"n",kind:"rectangle",text:"",at:[-200,y],width:400,height:300};
  const {file,doc,wanted,labels} = labelled({drawingNotes:[edge]});
  const name = labels.find(l => l.part === "a")!;
  expect(outlineBoxes(doc).some(r => rectsOverlap(r,name.box))).toBe(false);
  expect(problems(file).filter(p => p.kind === "covered-name")).toEqual([]);
  // A name at its usual place would cross the edge.
  expect(coveredNames(doc,[{part:"a",kind:"name",text:wanted[0]!.text,side:"below",box:usual}],file.style,[],outlineBoxes(doc,0))).toEqual([{part:"a",covers:"outline"}]);
  const around = labelled({drawingNotes:[{...edge,at:[-200,-100]}]});
  expect(around.labels.find(l => l.part === "a")!.box).toEqual(usual);
});

it("keeps a name clear of the outline and the title of an open section",() => {
  const {doc,labels} = labelled({sections:[{id:"s",name:"Wash skid",members:["b"],collapsed:false}]});
  const boxes = outlineBoxes(doc);
  expect(boxes).toHaveLength(5);
  expect(labels.filter(l => boxes.some(r => rectsOverlap(r,l.box))).map(l => l.part)).toEqual([]);
});

it("keeps the name and the capacity of a small tank clear of the outline of its section",() => {
  const tank = (tank: object) => labelled({parts:[{id:"a",type:"tank",name:"Storage tank",at:[0,0],tank:{width:4,height:2,shape:"box",ports:[],...tank}}],
    sections:[{id:"s",name:"Skid",members:["a"],collapsed:false}]});
  const {doc,labels} = tank({capacity:"100 gal",showCapacity:true});
  const edges = outlineBoxes(doc,0);
  expect(labels.map(l => l.kind).sort()).toEqual(["capacity","name"]);
  expect(labels.filter(l => edges.some(r => rectsOverlap(r,l.box)))).toEqual([]);
});
