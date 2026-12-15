import { newSchematic, read, write } from "../src/core/file";
import type { Schematic } from "../src/core/file";
import { layout } from "../src/core/layout";
import { lineRoute } from "../src/core/route";
import { nameSize, placeLabels, wantedNames } from "../src/core/labels";
import { partNames } from "../src/core/names";
import { partBounds, rectOf, rectsOverlap } from "../src/core/geometry";
import { noteBounds } from "../src/core/notes";
import type { Document, End, Rect } from "../src/core/model";
import { randomDocuments } from "./random-ops";

function load(text: string) {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join(" "));
  return result.file;
}

export function withoutPositions(file: Schematic) {
  const raw = JSON.parse(write(file));
  for (const part of raw.parts) delete part.at;
  return JSON.stringify(raw);
}

const examples = import.meta.glob<string>(["../examples/*.fluid.json","!../examples/water-system*.fluid.json"],
  {eager:true, query:"?raw", import:"default"});

function fixture(title: string, types: string[], pipes: [string,string][], fields: Record<string,unknown>[] = []) {
  const junctions = new Set<string>();
  function end(text: string): End {
    const [id,port] = text.split(".");
    if (port) return {part:id!,port};
    junctions.add(id!);
    return {junction:id!};
  }
  const lines = pipes.map(([a,b],i) => ({id:"l"+i,from:end(a),to:end(b),fluid:"water",size:"1 in"}));
  return load(JSON.stringify({format:"fluiddraw",version:1,title,parts:types.map((type,i) =>
    ({id:"p"+i,type,at:[30*i,50*i],...fields[i]})),junctions:[...junctions].map(id => ({id,at:[0,0]})),lines}));
}

export function layoutCases() {
  const cases: {name:string; file:Schematic; importFile:boolean}[] = [];
  for (const [path,text] of Object.entries(examples)) {
    cases.push({name:path.split("/").pop()!.replace(".fluid.json",""),file:load(text),importFile:true});
  }
  const add = (name: string, file: Schematic) => cases.push({name,file,importFile:false});
  add("pump-loop-bypass", fixture("Pump loop with a bypass",
    ["tank","pump","filter","ball-valve","check-valve","ball-valve"],[
      ["p0.right","p1.in"],["p1.out","supply"],["supply","p2.in"],["p2.out","merge"],
      ["supply","p3.a"],["p3.b","merge"],["merge","p4.in"],["p4.out","p5.a"],["p5.b","p0.bottom"],
    ]));
  add("parallel-filters", fixture("Three parallel filters",
    ["pump","filter","filter","filter","tank"],[
      ["p0.out","inlet"],["inlet","p1.in"],["p1.out","outlet"],["inlet","p2.in"],
      ["p2.out","outlet"],["inlet","p3.in"],["p3.out","outlet"],["outlet","p4.left"],
    ]));
  add("stacked-tanks",fixture("Stacked tanks with sensors",["tank","tank","pressure-gauge","level-transmitter"],[
    ["p0.bottom","p1.top"],["p0.top","p2.process"],["p1.left","p3.process"],
  ]));
  add("separate-systems",fixture("Two separate systems",["pump","ball-valve","tank","filter"],[
    ["p0.out","p1.a"],["p2.right","p3.in"],
  ]));
  add("off-page",fixture("Off-page supply",["off-page-connector","pump","filter","off-page-connector"],[
    ["p1.out","p0.port"],["p2.in","p3.port"],
  ],[{connectorName:"Supply"},{},{},{connectorName:"Supply"}]));
  add("single-part",fixture("One pump",["pump"],[]));
  for (const seed of [7,41,1808]) {
    const doc = randomDocuments(seed,randomTypes).at(-1)!;
    add("random-"+seed,load(write({...newSchematic("Random drawing "+seed),doc})));
  }
  return cases;
}

// A fixed list, so a new part type does not replace these drawings.
const randomTypes = ["pump","aodd-pump","tank","ball-valve","automated-ball-valve","three-way-ball-valve","solenoid-valve","check-valve",
  "relief-valve","pressure-reducing-valve","pressure-gauge","temperature-gauge","flow-meter","conductivity-sensor","flow-sensor",
  "level-transmitter","pressure-transducer","filter","last-chance-filter","reverse-osmosis-unit","flexible-hose","pipe-cap","reducer",
  "off-page-connector","hose-reel","qd-coupling","orifice","muffler"];

export function resultFor(file: Schematic, importFile: boolean): Schematic {
  return importFile ? load(withoutPositions(file)) : {...file,doc:layout(file.doc,undefined,file)};
}

/** Measure the exported geometry, including the labels chosen by the renderer.
 * A crossing is a transverse intersection inside both segments of distinct pipes. */
export function quality(file: Schematic) {
  const {doc} = file, segments: {box:Rect; horizontal:boolean; line:string}[] = [];
  let crossings = 0, bends = 0;
  for (const line of doc.lines) {
    const route = lineRoute(doc,line);
    bends += Math.max(0,route.length-2);
    for (let i=1; i<route.length; i++) {
      const a = route[i-1]!, b = route[i]!, box = rectOf([a,b]), horizontal = a[1] === b[1];
      for (const prev of segments) {
        if (line.id === prev.line || horizontal === prev.horizontal) continue;
        const [h,v] = horizontal ? [box,prev.box] : [prev.box,box];
        if (h.x0 < v.x0 && v.x0 < h.x1 && v.y0 < h.y0 && h.y0 < v.y1) crossings++;
      }
      segments.push({box,horizontal,line:line.id});
    }
  }
  const boxes = doc.parts.map(p => ({id:p.id,box:partBounds(p,doc)}));
  for (const n of doc.notes ?? []) boxes.push({id:n.id,box:noteBounds(n)});
  for (const l of placeLabels(doc,wantedNames(doc,partNames(doc,file),nameSize(1)))) boxes.push({id:l.part+" label",box:l.box});
  const overlaps = boxes.flatMap((a,i) => boxes.slice(i+1).filter(b => rectsOverlap(a.box,b.box)).map(b => [a.id,b.id]));
  return {crossings,bends,overlaps};
}

/** Twenty-five circulation systems with four tanks each. Each tank has a
 * pumped filter line and a separate return. Every port has one physical line. */
export function largeDrawing(): Document {
  const types = Array.from({length:300},(_,i) => ["tank","pump","filter"][i%3]!);
  const pipes: [string,string][] = [];
  for (let i=0; i<300; i+=3) {
    const next = i%12 === 9 ? i-9 : i+3;
    pipes.push(["p"+i+".right","p"+(i+1)+".in"],["p"+(i+1)+".out","p"+(i+2)+".in"],
      ["p"+(i+2)+".out","p"+next+".left"],["p"+next+".bottom","p"+i+".top"]);
  }
  return fixture("Circulation systems",types,pipes).doc;
}
