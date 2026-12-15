import { expect, it } from "vitest";
import { read } from "../src/core/file";
import { problems } from "../src/core/problems";
import { partBounds, rectsOverlap } from "../src/core/geometry";
import { drawingLabels } from "../src/core/capacity-labels";
import { wantedNames } from "../src/core/labels";
import { drawingTextWidth } from "../src/core/notes";
import { partNames } from "../src/core/names";
import { MARK_R, markPlace, markStep, stateMarks } from "../src/core/state-marks";

function drawing(x: number, y: number) {
  const result = read(JSON.stringify({format:"fluiddraw",version:1,title:"Dots",
    parts:[{id:"a",type:"ball-valve",at:[0,0],name:"First valve"},{id:"b",type:"ball-valve",at:[x,y],name:"V"}],
    states:[{id:"s1",name:"Default State",set:{}},{id:"s2",name:"Run",set:{b:"closed"}}]}));
  if (!result.ok) throw new Error(result.problems.join());
  return result.file;
}
const named = (file: ReturnType<typeof drawing>, marks: ReturnType<typeof stateMarks>) =>
  drawingLabels(file.doc,wantedNames(file.doc,partNames(file.doc,file),14,drawingTextWidth),file.style,14,undefined,undefined,undefined,marks)
    .find(l => l.part === "a")!.box;

it("keeps a name clear of the dot that a state shows at another part",() => {
  const file = drawing(0,0), bare = named({...file,doc:{...file.doc,parts:[file.doc.parts[0]!]}},[]);
  // Put the corner of the second valve just below and left of the usual place of the name.
  const b = partBounds(file.doc.parts[1]!,file.doc);
  const x = Math.round((bare.x0+5-b.x1)/10)*10, y = Math.round((bare.y1+4-b.y0)/10)*10;
  const close = drawing(x,y), marks = stateMarks(close.doc,close.states);
  expect(marks).toHaveLength(1);
  expect(rectsOverlap(named(close,marks),marks[0]!)).toBe(false);
  expect(problems(close).filter(p => p.kind === "covered-name")).toEqual([]);
});

it("holds the dot at each zoom, and has no box when only the first state sets a part",() => {
  const file = drawing(100,0), part = file.doc.parts[1]!;
  for (const px of [.2,1,1.3,2.86,9]) {
    expect(markStep(px)).toBeGreaterThanOrEqual(px);
    const [box] = stateMarks(file.doc,file.states,markStep(px)), [x,y] = markPlace(file.doc,part,px);
    expect(x+MARK_R*px <= box!.x1 && y-MARK_R*px >= box!.y0 && x-MARK_R*px >= box!.x0 && y+MARK_R*px <= box!.y1).toBe(true);
  }
  expect(stateMarks(file.doc,[{...file.states[0]!,set:{b:"closed"}},{...file.states[1]!,set:{}}])).toEqual([]);
});
