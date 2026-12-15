// Step 5: where the name of a part goes on the drawing, and the text of a
// comparison (item 5 of the interface review).

import { describe, expect, it } from "vitest";
import type { Document, End, Line, Part, Rect } from "../src/core/model";
import { partBounds, rectsOverlap } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import type { Label, LabelMemory, Wanted } from "../src/core/labels";
import { coveredNames, labelRows, nameAt, nameSize, placeLabels, sideBox, wantedNames } from "../src/core/labels";
import { newSchematic, read, write } from "../src/core/file";
import { operations } from "../src/core/operations";
import { drawingTextWidth, newNote } from "../src/core/notes";
import { problems } from "../src/core/problems";
import { renderSvg } from "../src/core/svg";
import { exportPdf } from "../src/core/export/pdf";
import { drawingLabels } from "../src/core/capacity-labels";
import { defaultTank } from "../src/core/part-geometry";
import { hitTest } from "../src/editor/hit";
import { doc, part } from "./helpers";

const line = (id: string, from: End, to: End): Line => ({ id, from, to, bends: [] });
const want = (d: Document, id: string, kind: Wanted["kind"] = "name", text = "WBV-001"): Wanted =>
  ({ part: d.parts.find((p) => p.id === id)!, kind, text, width: text.length * 7, height: 13 });
const sides = (labels: readonly Label[]): string[] => labels.map((label) => `${label.part} ${label.kind} ${label.side}`);

/** True if a box covers a point of a line of the document. */
function onLine(d: Document, box: Rect): boolean {
  return d.lines.some((l) => {
    const route = lineRoute(d, l);
    return route.slice(1).some((q, i) => {
      const p = route[i]!;
      return rectsOverlap(box, { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) });
    });
  });
}

describe("step 5: the place of a name on the drawing", () => {
  it("is below a part that has nothing below it, in the middle and clear of the body", () => {
    const d = doc({ parts: [part("v", "ball-valve", [100, 100])] });
    const [label] = placeLabels(d, [want(d, "v")]);
    expect(label).toMatchObject({ part: "v", kind: "name", side: "below", text: "WBV-001" });
    const body = partBounds(d.parts[0]!);
    expect(label!.box.y0).toBeGreaterThan(body.y1);
    expect((label!.box.x0 + label!.box.x1) / 2).toBe(100);
  });

  it("goes above when a line leaves the part downwards, and beside a part with lines above and below", () => {
    // A gauge has its port below. A turned valve has its ports above and below.
    const d = doc({
      parts: [part("g", "pressure-gauge", [0, 0]), part("v", "ball-valve", [300, 0], 90)],
      lines: [
        line("l1", { part: "g", port: "process" }, { point: [0, 120] }),
        line("l2", { part: "v", port: "a" }, { point: [300, -120] }),
        line("l3", { part: "v", port: "b" }, { point: [300, 120] }),
      ],
    });
    const labels = placeLabels(d, [want(d, "g"), want(d, "v")]);
    expect(sides(labels)).toEqual(["g name above", "v name right"]);
    for (const label of labels) expect(onLine(d, label.box)).toBe(false);
  });

  it("keeps clear of the body of another part and of another name", () => {
    // A second part is just below the first, so the name of the first cannot be below. The name of the
    // second has a part above it and a part below it: it goes beside its part.
    const d = doc({ parts: [part("a", "ball-valve", [0, 0]), part("b", "pump", [0, 40]), part("c", "ball-valve", [0, 80])] });
    const labels = placeLabels(d, [want(d, "a"), want(d, "b"), want(d, "c")]);
    expect(sides(labels)).toEqual(["a name above", "b name right", "c name below"]);
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) expect(rectsOverlap(a.box, b.box)).toBe(false);
      for (const p of d.parts) if (p.id !== a.part) expect(rectsOverlap(a.box, partBounds(p))).toBe(false);
    }
  });

  it("keeps its side while that side is clear, and goes back below only when below is clear with room", () => {
    const valve = part("v", "ball-valve", [0, 0]);
    const body = partBounds(valve);
    // The name below the valve is from `body.y1 + 4` to `body.y1 + 17`. A line runs through it.
    const lineAt = (y: number): Document => doc({ parts: [valve], lines: [line("l1", { point: [-100, y] }, { point: [100, y] })] });
    const memory: LabelMemory = new Map();
    const side = (d: Document, m?: LabelMemory): string[] => sides(placeLabels(d, [want(d, "v")], m));
    expect(side(lineAt(body.y1 + 10), memory)).toEqual(["v name above"]);
    // The line moves down, just clear of the place below. The name stays above, where it was.
    expect(side(lineAt(body.y1 + 22), memory)).toEqual(["v name above"]);
    // Without a memory, the name is below at once, so the two answers differ only in this narrow band.
    expect(side(lineAt(body.y1 + 22))).toEqual(["v name below"]);
    // The line moves back and forth near the border: the name does not jump.
    for (const y of [20, 23, 19, 24, 18, 22]) expect(side(lineAt(body.y1 + y), memory)).toEqual(["v name above"]);
    // The line is far away: the name goes back below.
    expect(side(lineAt(body.y1 + 40), memory)).toEqual(["v name below"]);
    // The side that it has is not clear any more: it moves.
    const pumpBelow = doc({ parts: [valve, part("p", "pump", [0, 40])] });
    expect(side(pumpBelow, memory)).toEqual(["v name above"]);
    // A part that is gone leaves no memory.
    placeLabels(doc({ parts: [valve] }), [], memory);
    expect(memory.size).toBe(0);
  });

  it("keeps the port of a part free, so a gauge has its name above", () => {
    const d = doc({ parts: [part("g", "pressure-gauge", [0, 0])] });
    expect(sides(placeLabels(d, [want(d, "g")]))).toEqual(["g name above"]);
  });

  it("puts the change of a comparison on a side of the part that has no line, and not on the name", () => {
    // Item 5 of the review: a turned ball valve with a pipe that enters it from above.
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0], 90), part("h", "ball-valve", [300, 0])],
      lines: [
        line("l1", { part: "v", port: "a" }, { point: [0, -150] }),
        line("l2", { part: "h", port: "a" }, { point: [150, 0] }),
        line("l3", { part: "h", port: "b" }, { point: [450, 0] }),
      ],
    });
    const labels = placeLabels(d, [
      want(d, "v"), want(d, "h"), want(d, "v", "change", "Closed to open"), want(d, "h", "change", "Open to closed"),
    ]);
    // The turned valve has its ports above and below, so its name is beside it, and the change on the other side.
    expect(sides(labels)).toEqual(["v name right", "h name below", "v change left", "h change above"]);
    for (const label of labels) expect(onLine(d, label.box)).toBe(false);
    for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1)) expect(rectsOverlap(a.box, b.box)).toBe(false);
  });

  it("takes the side with the least under it when no side is clear", () => {
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0]), part("up", "pump", [0, -40]), part("down", "pump", [0, 40])],
      lines: [line("l1", { part: "v", port: "a" }, { point: [-200, 0] }), line("l2", { part: "v", port: "b" }, { point: [200, 0] })],
    });
    const [label] = placeLabels(d, [want(d, "v")]);
    // A line under the text is less bad than the body of a part.
    expect(["right", "left"]).toContain(label!.side);
  });

  it("gives the box of each side", () => {
    const body = { x0: -20, y0: -10, x1: 20, y1: 10 };
    expect(sideBox(body, "below", 40, 12, 4)).toEqual({ x0: -20, y0: 14, x1: 20, y1: 26 });
    expect(sideBox(body, "above", 40, 12, 4)).toEqual({ x0: -20, y0: -26, x1: 20, y1: -14 });
    expect(sideBox(body, "right", 40, 12, 4)).toEqual({ x0: 24, y0: -6, x1: 64, y1: 6 });
    expect(sideBox(body, "left", 40, 12, 4)).toEqual({ x0: -64, y0: -6, x1: -24, y1: 6 });
  });

  it("selects the part with a click on its name, and a line under the name comes first", () => {
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0])],
      lines: [line("l1", { point: [-100, 30] }, { point: [100, 30] })],
    });
    const labels: Label[] = [{ part: "v", kind: "name", text: "WBV-001", side: "below", box: { x0: -25, y0: 14, x1: 25, y1: 27 } }];
    expect(nameAt(labels, [0, 20], 0)).toBe("v");
    expect(nameAt(labels, [0, 40], 0)).toBeUndefined();
    expect(nameAt([{ ...labels[0]!, kind: "change" }], [0, 20], 0)).toBeUndefined();
    expect(hitTest(d, [0, 16], 1, labels)).toEqual({ kind: "part", id: "v", name: true });
    expect(hitTest(d, [0, 27], 1, labels)).toMatchObject({ kind: "line", id: "l1" });
    expect(hitTest(d, [0, 16], 1)).toEqual({ kind: "empty" });
    // A name of a part that is gone selects nothing.
    expect(hitTest(d, [0, 16], 1, [{ ...labels[0]!, part: "gone" }])).toEqual({ kind: "empty" });
  });
});

const horizontal = (y: number, half = 200) => line("h"+y,{point:[-half,y]},{point:[half,y]});
const vertical = (x: number, half = 200) => line("v"+x,{point:[x,-half]},{point:[x,half]});
const rails = [-40,40,-70,70].map(x => vertical(x));
const valve = part("v","ball-valve",[0,0]);

describe("names on crowded drawings", () => {
  it("clears the return pipe beside a turned wye with its branch on the right", () => {
    const strainer = part("s","last-chance-filter",[0,0],270);
    const d = doc({parts:[strainer],lines:[
      line("feed",{point:[0,-180]},{part:"s",port:"out"}),
      {...line("return",{part:"s",port:"in"},{point:[-170,-180]}),bends:[[0,120],[-170,120]]},
      vertical(60,20),
    ]});
    const name = {...want(d,"s","name","Narrow strainer"),width:164};
    const body = partBounds(strainer);
    for (const side of ["below","above","right","left"] as const)
      expect(onLine(d,sideBox(body,side,name.width,name.height))).toBe(true);
    const labels = placeLabels(d,[name]);
    expect(labels[0]).toMatchObject({side:"below",box:{x0:body.x1,y0:body.y1+4}});
    expect(onLine(d,labels[0]!.box)).toBe(false);
    expect(coveredNames(d,labels)).toEqual([]);
  });

  it("tries both alignments, a diagonal corner and a short slide before moving farther", () => {
    const place = (lines: Line[]) => {
      const d = doc({parts:[valve],lines}), labels = placeLabels(d,[want(d,"v")]);
      expect(coveredNames(d,labels)).toEqual([]);
      return labels[0]!;
    };
    const across = [horizontal(-20,20),horizontal(20,20)];
    expect(place([horizontal(-20,10),horizontal(20,10)])).toMatchObject({side:"below",box:{x1:-20,y0:14}});
    expect(place(across)).toMatchObject({side:"right",box:{x0:24,y1:-10}});
    expect(place([...across,vertical(-30,10),vertical(30,10)])).toMatchObject({side:"below",box:{x1:-24,y0:14}});
    const slide = place([horizontal(-20),horizontal(20)]);
    expect(slide.side).toBe("right");
    expect(slide.box.y0).toBeGreaterThan(-18);
    expect(slide.box.y1).toBeLessThan(-2);
  });

  it("rejects a farther place nearer to another body, including a tie", () => {
    const lines = [horizontal(-20),horizontal(20),vertical(-60),vertical(60)];
    const at = (y: number) => {
      const d = doc({parts:[valve,part("other","ball-valve",[0,y])],lines});
      return placeLabels(d,[want(d,"v")])[0]!;
    };
    const below = at(80);
    expect(below.side).toBe("below");
    const gap = below.box.y0-10;
    expect(gap).toBeGreaterThan(4);
    expect(gap).toBeLessThanOrEqual(28);
    expect(at(below.box.y1+gap+10).side).toBe("above");
    expect(at(60).side).toBe("above");
  });

  it("keeps the same offset through ten-unit moves and returns only with extra room", () => {
    const memory: LabelMemory = new Map();
    const at = (x: number, m?: LabelMemory) => {
      const d = doc({parts:[part("v","ball-valve",[x,0])],lines:[horizontal(-20,30),horizontal(20,30)]});
      return placeLabels(d,[want(d,"v")],m)[0]!;
    };
    const start = at(-20,memory);
    expect(start.box.x1).toBe(-40);
    for (const x of [-30,-40,-50,-60,-50,-60]) {
      const label = at(x,memory);
      expect(label.side).toBe(start.side);
      expect(label.box.y0).toBe(start.box.y0);
      expect(label.box.x0).toBe(start.box.x0+x+20);
    }
    expect(at(-60).box.x1).toBe(-60+49/2);
    expect(at(-70,memory).box.x1).toBe(-70+49/2);
  });

  it("keeps the name near its tank if putting the capacity under it would point to another part", () => {
    const tank = {...part("t","tank",[0,0]),tank:{...defaultTank,width:2,height:2,ports:[],capacity:"5,000 gal",showCapacity:true}};
    const d = doc({parts:[tank,part("v","ball-valve",[0,-60])],lines:[horizontal(20)]});
    const size = nameSize(1), wanted = wantedNames(d,new Map([["t","Tank"]]),size,drawingTextWidth);
    const labels = drawingLabels(d,wanted,"custom",size);
    expect(labels[0]).toEqual(placeLabels(d,wanted)[0]);
    expect(labels[1]).toMatchObject({kind:"capacity",text:"5,000 gal"});
    expect(coveredNames(d,labels)).toEqual([]);
  });

  it("uses empty corners of turned and mirrored strainer outlines, but protects the branch", () => {
    for (const mirrored of [false,true]) {
      const s = {...part("s","last-chance-filter",[0,0],270),mirrored};
      const v = part("v","ball-valve",[36,40]);
      const d = doc({parts:[s,v],lines:[horizontal(60)]});
      const name = want(d,"v","name","A");
      const box = sideBox(partBounds(v),"above",name.width,name.height);
      expect(rectsOverlap(box,partBounds(s))).toBe(true);
      const hits = coveredNames(d,[{part:"v",kind:"name",text:"A",side:"above",box}]);
      expect(hits).toEqual(mirrored ? [{part:"v",covers:"part"}] : []);
      const labels = placeLabels(d,[name]);
      if (mirrored) expect(labels[0]!.box).not.toEqual(box);
      else expect(labels[0]!.box).toEqual(box);
      expect(coveredNames(d,labels)).toEqual([]);
    }
  });

  it("can slide into the empty corner of its own strainer", () => {
    for (const mirrored of [false,true]) {
      const s = {...part("s","last-chance-filter",[0,0]),mirrored};
      const lines = [vertical(-90),vertical(90),vertical(mirrored ? -32 : 32,120),
        ...[-40,-20,50,70,90].map(y => horizontal(y))];
      const d = doc({parts:[s],lines});
      const labels = placeLabels(d,[{...want(d,"s"),width:59}]);
      expect(labels[0]!.side).toBe(mirrored ? "right" : "left");
      expect(rectsOverlap(labels[0]!.box,partBounds(s))).toBe(true);
      expect(coveredNames(d,labels)).toEqual([]);
    }
  });

  it("moves the first name to free the only place for a later name in one round", () => {
    const d = doc({parts:[part("a","ball-valve",[0,-40]),valve],lines:[...rails,horizontal(20),horizontal(40),horizontal(60)]});
    const names = [want(d,"a"),want(d,"v")], memory: LabelMemory = new Map();
    expect(placeLabels(d,names.slice(0,1))[0]!.side).toBe("below");
    const labels = placeLabels(d,names,memory);
    expect(sides(labels)).toEqual(["a name above","v name above"]);
    expect(coveredNames(d,labels)).toEqual([]);
    expect(placeLabels(d,names,memory)).toEqual(labels);
    expect(placeLabels(d,names)).toEqual(labels);
  });

  it("wraps only when necessary, and both rows render, select and retain the original name", () => {
    const text = "Narrow strainer", p = {...valve,name:text};
    const d = doc({parts:[p],lines:rails}), file = {...newSchematic(),doc:d};
    const wanted = wantedNames(d,new Map([[p.id,text]]),nameSize(1),drawingTextWidth);
    const labels = placeLabels(d,wanted), label = labels[0]!;
    expect(label).toMatchObject({text,lines:["Narrow","strainer"]});
    expect(label.box.y1-label.box.y0).toBeCloseTo(2*wanted[0]!.height);
    expect(label.box.x1-label.box.x0).toBeCloseTo(drawingTextWidth("strainer",nameSize(1)));
    expect(coveredNames(d,labels)).toEqual([]);
    const svg = renderSvg(file), pdf = new TextDecoder().decode(exportPdf(file,{date:new Date(0)}));
    for (const {text,y} of labelRows(label)) {
      expect(nameAt(labels,[0,y],0)).toBe("v");
      expect(hitTest(d,[0,y],1,labels)).toEqual({kind:"part",id:"v",name:true});
      expect(svg).toContain(">"+text+"</text>");
      const bytes = [...text].map(c => c.charCodeAt(0).toString(16)).join("");
      expect(pdf).toContain("<"+bytes+"> Tj");
    }
    expect(placeLabels(doc({parts:[p]}),wanted)[0]!.lines).toBeUndefined();
    expect(problems(file).some(p => p.kind === "covered-name")).toBe(false);
  });

  it("detects both names, a port stub and note lettering even on a note touching its part", () => {
    const n = {...newNote("text",[-25,10],"n"),text:"Keep clear",noOutline:true};
    const d = {...doc({parts:[valve]}),notes:[n]};
    const label: Label = {part:"v",kind:"name",text:"V",box:sideBox(partBounds(valve),"below",40,14),side:"below"};
    expect(coveredNames(d,[label])).toEqual([{part:"v",covers:"text"}]);
    expect(placeLabels(d,[want(d,"v")])[0]!.side).toBe("above");
    expect(coveredNames(doc({parts:[valve]}),[{...label,box:sideBox(partBounds(valve),"right",40,14)}]))
      .toEqual([{part:"v",covers:"port"}]);
    expect(coveredNames(doc({}),[label,{...label,part:"b"}])).toEqual([{part:"v",covers:"text"},{part:"b",covers:"text"}]);
  });

  it("reports unavoidable coverage once per name at the fixed export size", () => {
    const d = doc({parts:[{...valve,name:"Test"}],lines:[...rails,...[-60,-40,-20,20,40,60].map(y => horizontal(y))]});
    const file = {...newSchematic(),doc:d};
    expect(problems(file).filter(p => p.kind === "covered-name")).toEqual([{
      kind:"covered-name",severity:"warning",items:[{id:"v",name:"Test"}],
      message:"The name of Test covers a pipe. Move the part or the pipe to make room.",
    }]);
  });
});

describe("the side that the user chose for a name", () => {
  const names = new Map([["v","WRV-401"],["w","PG-407"]]);
  const put = (d: Document) => placeLabels(d, wantedNames(d, names, 12));
  const valve = (namePosition?: Part["namePosition"], angle: 0 | 90 = 0) => ({...part("v","ball-valve",[0,0],angle),...(namePosition && {namePosition})});

  it("is the side on the page for each choice, also for a turned part", () => {
    for (const angle of [0,90] as const) for (const side of ["above","below","left","right"] as const) {
      const d = doc({parts:[valve(side,angle)]}), [label] = put(d);
      expect(label!.side).toBe(side);
      expect(rectsOverlap(label!.box, partBounds(d.parts[0]!,d))).toBe(false);
    }
  });

  it("stays on a side with a pipe, and slides clear of the pipe", () => {
    const d = doc({parts:[valve("above",90)], lines:[line("l",{part:"v",port:"a"},{point:[0,-120]})]});
    const [label] = put(d);
    expect(label!.side).toBe("above");
    expect(onLine(d,label!.box)).toBe(false);
  });

  it("stays in the middle beside a port without a pipe", () => {
    const d = doc({parts:[valve("above",90)]}), labels = put(d);
    expect((labels[0]!.box.x0+labels[0]!.box.x1)/2).toBe(0);
    expect(coveredNames(d,labels)).toEqual([]);
  });

  it("puts two names in one row above two close gauges, and moves them a small distance", () => {
    const gauge = (id: string, x: number, above: boolean) => ({...part(id,"pressure-gauge",[x,0]),symbolSize:"small" as const,...(above && {namePosition:"above" as const})});
    // With a third gauge, all three names stay in one row.
    for (const third of [false,true]) {
      const d = doc({parts:[gauge("v",0,true),gauge("w",40,true),...(third ? [gauge("z",88,true)] : [])]});
      const [a,b,c] = placeLabels(d,wantedNames(d,new Map([["v","PG-407"],["w","PG-408"],["z","PG-409"]]),12)).map(l => l.box);
      expect(a!.y0).toBe(b!.y0);
      expect(b!.x0-a!.x1).toBeCloseTo(4);
      if (c) expect(c.x0-b!.x1).toBeCloseTo(4);
      if (c) expect(Math.abs((b!.x0+b!.x1)/2-40)).toBeLessThan(6); else expect((a!.x0+a!.x1+b!.x0+b!.x1)/4).toBeCloseTo(20);
      expect((a!.x0+a!.x1)/2).toBeGreaterThan(-18);
    }
  });

  it("stays within 18 units of the center of its part when a name moves for two neighbors", () => {
    const gauge = (id: string, x: number) => ({...part(id,"pressure-gauge",[x,10]),symbolSize:"small" as const,namePosition:"above" as const});
    const d = doc({parts:[gauge("a",150),gauge("b",100),gauge("c",120)]});
    const labels = placeLabels(d,wantedNames(d,new Map([["a","PG-407-AB"],["b","PG-408-A"],["c","PG1"]]),12));
    const row = Math.max(...labels.map(l => l.box.y0));
    for (const [i,l] of labels.entries()) {
      if (l.box.y0 === row) expect(Math.abs((l.box.x0+l.box.x1)/2-d.parts[i]!.at[0])).toBeLessThanOrEqual(18);
      for (const other of labels.slice(i+1)) expect(rectsOverlap(l.box,other.box)).toBe(false);
    }
  });

  it("comes before the name of a part that is earlier in the drawing", () => {
    // Both names want the space between the two parts.
    const d = doc({parts:[part("w","ball-valve",[0,-50]),valve("above")]}), labels = put(d);
    expect(labels.find(l => l.part === "v")!.side).toBe("above");
    expect(rectsOverlap(labels[0]!.box,labels[1]!.box)).toBe(false);
  });

  it("stays when a tank shows its capacity outside", () => {
    const d = doc({parts:[{...part("v","tank",[0,0]),namePosition:"left",tank:{...defaultTank,width:2,height:2,capacity:"2500 gal",showCapacity:true}}]});
    const labels = drawingLabels(d, wantedNames(d,names,12), "custom", 12);
    expect(labels.find(l => l.kind === "name")!.side).toBe("left");
    expect(rectsOverlap(labels[0]!.box,labels[1]!.box)).toBe(false);
  });

  it("is in the file, and the configure_part operation sets and removes it", () => {
    const file = {...newSchematic(),doc:doc({parts:[valve()]})};
    const set = operations(file,[{op:"configure_part",part:"v",namePosition:"above"}]);
    if (!set.ok) throw new Error(JSON.stringify(set));
    const again = read(write(set.file));
    if (!again.ok) throw new Error(again.problems.join());
    expect(again.file.doc.parts[0]!.namePosition).toBe("above");
    expect(write(again.file)).toBe(write(set.file));
    const removed = operations(set.file,[{op:"configure_part",part:"v",namePosition:"automatic"}]);
    if (!removed.ok) throw new Error(JSON.stringify(removed));
    expect(removed.file.doc.parts[0]).not.toHaveProperty("namePosition");
    const bad = read(write(set.file).replace('"above"','"top"'));
    expect(bad.ok ? "" : bad.problems.join()).toContain('"namePosition" must be "above", "below", "left", or "right"');
  });
});
