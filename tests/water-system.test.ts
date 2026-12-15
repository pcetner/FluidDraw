import Ajv2020 from "ajv/dist/2020";
import { editDefinitions, operationsInput } from "../src/core/operation-schema";
import { nets } from "../src/core/connect";
import { expect, it } from "vitest";
import example from "../examples/library-parts.fluid.json?raw";
import format from "../docs/format.md?raw";
import { changeRows } from "../src/core/change-text";
import { displayChild, makeUse } from "../src/core/child";
import { deleteItems } from "../src/core/edit";
import { hitsNote, newNote } from "../src/core/notes";
import { hitTest } from "../src/editor/hit";
import { findTypes } from "../src/editor/library";
import { copyIntoDrawing } from "../src/editor/my-symbols-actions";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import { ANGLES, grow, partBounds, partPorts, portPosition, rectOf, rectsOverlap, rotate } from "../src/core/geometry";
import { connectedLines, lettersOf, partNames, setFluid } from "../src/core/names";
import { configurePart, connectorPartners } from "../src/core/part-settings";
import { defaultTank } from "../src/core/part-geometry";
import { partType, styles } from "../src/core/parts";
import { problems } from "../src/core/problems";
import { flowOf } from "../src/core/flow";
import { exportDrawing } from "../src/core/export";
import { operations } from "../src/core/operations";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { lineRoute } from "../src/core/route";
import { outline } from "../src/core/shapes";
import { renderSvg } from "../src/core/svg";
import { inlineRun } from "../src/core/slide";
import { part } from "./helpers";
import { overlaps, throughBodies } from "./clear";
import { add, connect, cross, edited, load, port } from "./access-fixtures";

it.each([
  ["pressure-reducing-valve","Pressure reducing valve"], ["reducer","Reducer"], ["flexible-hose","Flexible hose"], ["pipe-cap","Pipe cap"], ["hose-reel","Hose reel"],
  ["off-page-connector","Off-page connector"], ["qd-coupling","Quick-disconnect coupling"], ["flow-sensor","Flow sensor"],
  ["level-transmitter","Level transmitter"], ["conductivity-sensor","Conductivity sensor"],
  ["pressure-transducer","Pressure transducer"], ["my-reducer","Reducer"], ["red","Pipe cap"],
])("opens an own %s named %s in a drawing and its revision", (id,name) => {
  const own = {...cross,id,name};
  const file = load(JSON.stringify({format:"fluiddraw",version:1,library:{types:[own]},
    parts:[{id:"p1",type:id,at:[0,0]}],lines:[{id:"l1",from:port("p1","A"),to:{point:[-90,0]}}]}));
  const copy = revisionCopy(load(write(saveRevision(file))),"1");
  for (const {doc} of [file,copy]) {
    expect(partType(doc.parts[0]!,doc).ports).toEqual(own.ports);
    expect(lettersOf(file.naming,id,doc)).toBe(own.letters);
    expect(findTypes(name,doc).flatMap(g => g.types).filter(t => t.type === id)).toHaveLength(1);
    expect(doc.library!.types[0]).toEqual(own);
  }
  expect(operations(file,[{op:"add_type",type:{...own,id:"another",letters:"AX"}}]).ok).toBe(false);
  expect(problems(file).some(p => p.kind === "unpaired-connector")).toBe(false);
});

it("reserves a hidden built-in name when copying a new own type into an old drawing", () => {
  const file = load(JSON.stringify({format:"fluiddraw",version:1,
    library:{types:[{...cross,id:"reducer",name:"Legacy adapter"}]}}));
  const copy = copyIntoDrawing(file,{...cross,id:"reducer",name:"Reducer",letters:"AX"});
  expect(copy.type.id).not.toBe("reducer");
  expect(copy.type.name).not.toBe("Reducer");
  expect(copyIntoDrawing(copy.drawing,{...cross,id:"reducer",name:"Reducer",letters:"AX"}).drawing).toBe(copy.drawing);
});

it("hits the outline, visible text or fill of a note and leaves equipment reachable", () => {
  for (const kind of ["rectangle","ellipse","line","text"] as const) {
    const note = newNote(kind,[0,0]);
    expect(note.layer).toBe(kind === "text" ? "front" : "back");
    expect(hitsNote(note,[80,30],4)).toBe(false);
    expect(hitsNote(note,[50,1],4)).toBe(true);
    if (kind === "text") expect(hitsNote(note,[10,12],4)).toBe(true);
    if (kind === "ellipse") expect(hitsNote({...note,fill:"#abcdef"},[1,1],2)).toBe(false);
  }
  const file = edited([add("pump",0),add("ball-valve",120),connect("p1","out","p2","a"),
    {op:"connect",from:port("p1","in"),to:{point:[-60,0]}},
    {op:"put_note",note:{id:"frame",kind:"rectangle",at:[-80,-60],width:280,height:120,fill:"#abcdef",layer:"front"}}]);
  const doc = {...file.doc,junctions:[{id:"j",at:[65,25] as const}]};
  for (const [x,y,kind] of [[0,0,"part"],[20,0,"port"],[60,0,"line"],[-60,0,"loose"],[65,25,"junction"],[80,35,"note"]] as const)
    expect(hitTest(doc,[x,y],1).kind).toBe(kind);
});

it("leaves two ends when the automatic route misses the deleted valve (seed 875, step 13)", () => {
  const doc = {parts:[part("p1","ball-valve",[150,200]),part("p2","ball-valve",[140,50]),part("p3","pressure-gauge",[70,170])],
    junctions:[],lines:[{id:"l1",from:port("p1","a"),to:port("p2","a"),bends:[]},
      {id:"l2",from:port("p3","process"),to:port("p2","b"),bends:[]}]};
  const after = deleteItems(doc,{parts:["p2"],lines:[],junctions:[]});
  expect(after.lines.map(l => l.to)).toEqual([{point:[120,50]},{point:[160,50]}]);
});

it("rejects conflicting tank port renames and accepts a swap without moving the third line", () => {
  const [a,b,c] = [{name:"A",side:"top",place:0},{name:"B",side:"top",place:1},{name:"C",side:"bottom",place:0}] as const;
  const tank = {...defaultTank,ports:[a,b,c]};
  const file = edited([{...add("tank",0),tank},...[a,b,c].map((p,i) => ({op:"connect",from:port("p1",p.name),to:{point:[10*i,100]}}))]);
  const change = (ports: readonly {name:string; side:string; place:number}[], renamedPorts: Record<string,string>) =>
    ({op:"configure_part",part:"p1",tank:{...tank,ports},renamedPorts});
  for (const op of [change([{...b,name:"A"},c],{B:"A"}),change([{...a,name:"B"},c],{A:"B"}),
    change([a,b,c],{missing:"A"}),change([a,b,c],{A:"missing"}),change([a,b,c],{A:"C",B:"C"})]) {
    expect(operations(file,[op])).toMatchObject({ok:false,message:expect.stringMatching(/port.*[ABCmissing]"/i)});
  }
  const swapped = edited([change([{...a,name:"B"},{...b,name:"A"},c],{A:"B",B:"A"})],file);
  expect(swapped.doc.lines.map(l => l.from)).toEqual(["B","A","C"].map(name => port("p1",name)));
});

it.each(["isa","iso1219"] as const)("scales the %s tank symbol for each shape and keeps the configured ports", style => {
  const standard = partType("tank").symbols[style].shapes;
  for (const shape of ["vertical","horizontal","basin"] as const) {
    const sized = partType({type:"tank",tank:{...defaultTank,shape,width:12,height:16,
      ports:[{name:"wash",side:"bottom",place:2}]}});
    expect(sized.ports).toEqual([{name:"wash",at:[20,80],direction:[0,1]}]);
    const first = standard[0]!, drawn = sized.symbols[style].shapes[0]!;
    expect(drawn.kind).toBe("path");
    if (first.kind === "path" && drawn.kind === "path") expect(drawn.start).toEqual(first.start.map(x => 2*x));
  }
});

it("draws the ISO inlet at the configured port and the wide ISA dished end within its bounds", () => {
  const tank = {...defaultTank,width:12,height:4,ports:[{name:"wash",side:"top",place:3}] as const};
  const type = partType({type:"tank",tank});
  const inlets = type.symbols.iso1219.shapes.filter(s => s.kind === "polyline");
  expect(inlets).toEqual([{kind:"polyline",points:[[30,-20],[30,13]]}]);
  const dish = type.symbols.isa.shapes[0]!;
  expect(dish.kind).toBe("path");
  expect(Math.min(...outline(dish).map(p => p[1]))).toBeCloseTo(-20,2);
  expect(type.symbols.isa.shapes.slice(1)).toContainEqual(expect.objectContaining({kind:"polyline",
    points:[[30,-20],[30,expect.closeTo(-19.15,0)]]}));
});

it("anchors the left and bottom edges of a tank and keeps its side port inside after shrinking", () => {
  const file = edited([add("tank",0),{op:"connect",from:port("p1","right"),to:{point:[120,20]}}]);
  const after = edited([{op:"configure_part",part:"p1",tank:{...defaultTank,width:10,height:2}}],file);
  const p = after.doc.parts[0]!;
  expect(partBounds(p,after.doc)).toEqual({x0:-30,x1:70,y0:20,y1:40});
  expect(portPosition(p,"right",after.doc)).toEqual([70,30]);
  expect(lineRoute(after.doc,after.doc.lines[0]!)[0]).toEqual([70,30]);
});

it("reserves a supplied note identifier in the shared counter", () => {
  const file = edited([{op:"put_note",note:{id:"p70",kind:"text",at:[0,0]}},add("pump",80)]);
  expect(file.doc.parts[0]!.id).toBe("p71");
  expect(load(write(file)).doc.notes?.[0]?.id).toBe("p70");
});

it("keeps both pipe sizes and explains the loose ends when deleting a reducer", () => {
  const file = edited([add("reducer",100),{op:"connect",from:{point:[0,0]},to:port("p1","in"),size:"2 in"},
    {op:"connect",from:port("p1","out"),to:{point:[200,0]},size:"1 in"}]);
  const after = operations(file,[{op:"delete",id:"p1"}]);
  if (!after.ok) throw new Error(after.message);
  expect(after.file.doc.lines.map(l => l.size?.[0]?.value)).toEqual(["2 in","1 in"]);
  expect(after.file.doc.lines.map(l => [l.from,l.to])).toEqual([
    [{point:[0,0]},{point:[80,0]}],[{point:[120,0]},{point:[200,0]}]]);
  expect(after.notes.join(" ")).toMatch(/different sizes/);
});

it.each(["front","back"])("reports only the note sent to the back from the %s layer", layer => {
  const note = (id:string) => ({id,kind:"text",at:[0,0],layer});
  const file = edited((layer === "front" ? ["a","b","c"] : ["c","b","a"]).map(id => ({op:"put_note",note:note(id)})));
  const after = edited([{op:"put_note",note:{...note("c"),layer:"back"}}],file);
  expect(new Set(changeRows(file,after).map(row => row.difference.id))).toEqual(new Set(["c"]));
});

const water = load(example), shapes = (type: string) => partType(type).symbols.custom.shapes;
it("documents the complete part table and the flow rules for connectors and couplings", () => {
  const table = format.slice(format.indexOf("| Part type |")).split(/\r?\n\r?\n/)[0]!;
  expect(table).toContain("| qd-coupling |");
  const rule = format.split(/\r?\n/).find(line => line.includes("fluid of a path"))!;
  expect(rule).toMatch(/connector.*same name/i);
  expect(rule).toMatch(/stops.*disconnected.*coupling/i);
});
it("publishes the tank, note and line fields with the same operation boundaries as the tool", () => {
  const validate = new Ajv2020({strict:false}).compile({...operationsInput,$defs:editDefinitions});
  expect(editDefinitions.partType).toMatchObject({examples:expect.arrayContaining(["last-chance-filter","automated-ball-valve"])});
  for (const operation of [
    add("pressure-reducing-valve",0),connect("p1","out","p2","in"),
    {...add("automated-ball-valve",0),symbolSize:"small"},add("last-chance-filter",60),connect("p1","b","p2","in"),
    add("reverse-osmosis-unit",0),connect("p1","RO out","p2","RO in"),
    {...add("pressure-gauge",0),symbolSize:"small"}, {op:"configure_part",part:"p1",symbolSize:"small"},
    {...add("tank",0),tank:defaultTank}, {op:"configure_part",part:"p1",tank:defaultTank},
    {op:"put_note",note:{id:"n1",kind:"text",at:[0,0],text:"Skid A",layer:"back"}},
    {op:"connect",from:{point:[0,0]},to:{point:[20,0]},size:"1 in"},
  ]) expect(validate([operation]),JSON.stringify(validate.errors)).toBe(true);
  for (const operation of [
    {...add("pressure-gauge",0),symbolSize:"smallest"}, {...add("filter",0),symbolSize:"small"},
    {op:"configure_part",part:"p1",size:"1 in"}, {op:"set_part",part:"p1",tank:defaultTank},
    {op:"put_note",note:{id:"n1",kind:"ellipse",port:"in",at:[0,0]}},
    {op:"connect",from:{point:[0,0]},to:{point:[20,0]},symbolSize:"small"},
  ]) expect(validate([operation])).toBe(false);
});

it("reopens the complete water library and checks the stacked tanks and both reducer sizes", () => {
  expect(problems(water)).toEqual([]);
  expect(overlaps(water.doc)).toEqual([]);
  expect(throughBodies(water.doc)).toEqual([]);
  expect(load(write(water))).toEqual(water);
  const {doc} = water;
  const regulator = doc.parts.find(p => p.type === "pressure-reducing-valve")!;
  expect(doc.lines.some(l => l.fluid === "water" && "part" in l.to && l.to.part === regulator.id && l.to.port === "in")).toBe(true);
  expect(doc.lines.some(l => l.fluid === "water" && "part" in l.from && l.from.part === regulator.id && l.from.port === "out")).toBe(true);
  expect(lineRoute(doc,doc.lines[1]!)).toEqual([[0,-70],[0,-60]]);
  expect(doc.lines.filter(l => [l.from,l.to].some(e => "part" in e && e.part === "p7")).map(l => l.size?.[0]?.value)).toEqual(["2 in","1 in"]);
  expect(doc.parts.find(p => p.type === "hose-reel")!.at).toEqual(portPosition(doc.parts.find(p => p.type === "hose-reel")!,"in",doc));
  for (const style of styles) expect(renderSvg({...water,style:style.id})).toContain("Skid A");
});

it("draws the hose reel without circles and keeps both pipe endpoints", () => {
  const reel = partType("hose-reel");
  expect(reel.ports.map(p => [p.name,p.at,p.direction])).toEqual([["in",[0,0],[-1,0]],["out",[20,0],[1,0]]]);
  for (const {id} of styles) expect(reel.symbols[id].shapes.some(s => s.kind === "circle")).toBe(false);
});

it("reads the connections from an 80 by 40 reverse osmosis unit without warnings", () => {
  // This is the version 1 layout. The file stores port names and hand-routed bends.
  const ports = ["RO in","RO out","Reject","Flush"];
  const caps = [[-60,0,180],[120,-20,0],[-30,100,90],[30,100,90]];
  const lines = ports.map((name,i) => ({id:"l"+i,from:port("ro",name),to:port("c"+i,"in"),fluid:"water",
    ...(i === 1 && {bends:[[90,0],[90,-20]]})}));
  const saved = JSON.stringify({format:"fluiddraw",version:1,parts:[{id:"ro",type:"reverse-osmosis-unit",at:[0,0]},
    ...caps.map(([x,y,angle],i) => ({id:"c"+i,type:"pipe-cap",at:[x,y],angle}))],lines});
  const result = read(saved);
  if (!result.ok) throw new Error(result.problems.join(" "));
  expect(result.message).toBeUndefined();
  expect(problems(result.file)).toEqual([]);
  expect(result.file.doc.lines.map(l => [l.from,l.to])).toEqual(lines.map(l => [l.from,l.to]));
  expect(result.file.doc.lines[1]!.bends).toEqual([[90,0],[90,-20]]);
  expect(throughBodies(result.file.doc)).toEqual([]);
});

it("centers RO in the membrane gap at every turn and reflection", () => {
  const ro = part("ro","reverse-osmosis-unit",[0,0]);
  for (const {id} of styles) {
    const shapes = partType(ro).symbols[id].shapes;
    expect(shapes.slice(1)).toEqual([
      {kind:"polyline",points:[[-40,-30],[-1,-10.5]],dash:[5,4.5]},
      {kind:"polyline",points:[[80,30],[41,10.5]],dash:[5,4.5]},
      {kind:"text",text:"RO",at:[20,0],size:20},
    ]);
    for (const angle of ANGLES) for (const mirrored of [true,false]) {
      const unit = {...ro,angle,mirrored}, turned = partType(unit).symbols[id].shapes;
      const letters = turned.find(s => s.kind === "text")!;
      const [x,y] = rotate(letters.at,angle);
      // Allow a 32 by 24 box for the two upright letters, including font ascenders and descenders.
      const textBox = {x0:x-16,y0:y-12,x1:x+16,y1:y+12};
      for (const s of turned.filter(s => s.kind === "polyline")) {
        expect(rectsOverlap(grow(rectOf(s.points.map(p => rotate(p,angle))),.9),textBox)).toBe(false);
      }
    }
  }
  const svg = renderSvg(edited([add(ro.type,0)]));
  expect(svg.match(/stroke-dasharray="5 4.5"/g)).toHaveLength(2);
  expect(svg).toContain(">RO</text>");
  expect(svg).not.toMatch(/>(Feed|Product|Reject|Flush)<\/text>/);
});

it("keeps the RO letters upright inside a turned child schematic", () => {
  const file = newSchematic(), skid = saveRevision(edited([{...add("reverse-osmosis-unit",0),angle:90}]));
  const use = {...makeUse(file,skid,"1","skid",[0,0]), angle:90 as const};
  const doc = displayChild({...file.doc,parts:[use]},use,"in-place");
  expect(renderSvg({...file,doc})).toMatch(/<text [^>]*transform="rotate\(-180 20 0\)"[^>]*>RO<\/text>/);
});

it("saves a small pressure gauge and scales every style around its connected port", () => {
  const file = edited([add("pressure-gauge",0),{op:"connect",from:port("p1","process"),to:{point:[0,90]}},
    {op:"configure_part",part:"p1",symbolSize:"small"}]);
  const saved = load(write(file)), gauge = saved.doc.parts[0]!;
  const normal = partType("pressure-gauge"), small = partType(gauge,saved.doc);
  expect(gauge.symbolSize).toBe("small");
  expect(small.ports).toEqual(normal.ports);
  expect(lineRoute(saved.doc,saved.doc.lines[0]!)).toEqual([[0,20],[0,90]]);
  expect((small.bounds.y1-small.bounds.y0)/(normal.bounds.y1-normal.bounds.y0)).toBeCloseTo(0.6);
  for (const {id} of styles) expect(small.symbols[id].shapes).toContainEqual(
    expect.objectContaining({kind:"circle",centre:[0,8],radius:14*0.6}));
  expect(operations(file,[{op:"configure_part",part:"p1",symbolSize:"smallest"}]).ok).toBe(false);
  expect(read(write(file).replace('"symbolSize": "small"','"symbolSize": "smallest"')).ok).toBe(false);
});

it("joins all four reverse osmosis lines and warns for each open branch", () => {
  const unit = water.doc.parts.find(p => p.type === "reverse-osmosis-unit")!;
  const attached = water.doc.lines.filter(l => [l.from,l.to].some(e => "part" in e && e.part === unit.id));
  expect(attached).toHaveLength(4);
  expect(attached.map(l => l.fluid)).toEqual(Array(4).fill("water"));
  const changed = setFluid(water.doc,attached[3]!.id,"air").doc;
  for (const l of attached) expect(changed.lines.find(other => other.id === l.id)?.fluid).toBe("air");
  const open = edited([{op:"delete",id:"l14"},{op:"delete",id:"l15"}],water);
  expect(problems(open).filter(p => p.kind === "open-port").map(p => p.message))
    .toEqual([expect.stringContaining("Port Reject "),expect.stringContaining("Port Flush ")]);
});

it("keeps the port positions and pipe connections when a turned and mirrored RO unit is reopened", () => {
  const placed = edited([add("reverse-osmosis-unit",0,60),
    {op:"connect",from:{point:[-160,0]},to:{point:[160,0]},fluid:"water"},
    {op:"insert_part",part:"p1",line:"l1",at:[0,0]}]);
  expect(placed.doc.lines.map(l => [l.from,l.to])).toEqual([
    [{point:[-160,0]},port("p1","RO in")],[port("p1","RO out"),{point:[160,0]}]]);
  const turned = edited([{op:"turn_part",part:"p1",by:90},{op:"configure_part",part:"p1",mirrored:true}],placed);
  const saved = load(write(turned));
  expect(saved.doc).toEqual(turned.doc);
  expect(partPorts(saved.doc.parts[0]!,saved.doc).map(p => [p.name,p.at])).toEqual([
    ["RO in",[-20,40]],["RO out",[-20,-80]],["Reject",[-50,10]],["Flush",[-50,-50]]]);
});

it.each([["conductivity-sensor","CE",1],["flow-sensor","FE",2],["level-transmitter","LT",1],["pressure-transducer","PT",1]] as const)(
  "%s shows its letters in each style, uses the water prefix and accepts a symbol edit", (id,letters,ports) => {
    const type = partType(id), p = water.doc.parts.find(p => p.type === id)!;
    expect(type.ports).toHaveLength(ports);
    expect(partNames(water.doc,water).get(p.id)).toBe("W"+letters+"-001");
    for (const style of styles) expect(type.symbols[style.id].shapes).toContainEqual(expect.objectContaining({kind:"text",text:letters}));
    const file = edited([{op:"set_symbol",type:id,style:"custom",shapes:[...shapes(id),{kind:"circle",centre:[0,0],radius:3,fill:"none"}]}],water);
    expect(partType(id,load(write(file)).doc).symbols.custom.shapes).toHaveLength(shapes(id).length+1);
  });

it.each(["orifice","last-chance-filter","automated-ball-valve","pressure-reducing-valve","flow-sensor","flexible-hose","reducer","hose-reel","qd-coupling"])("%s inserts, slides, mirrors, turns and checks the route on deletion", type => {
  let file = edited([add(type,0,60),{op:"connect",from:{point:[-150,0]},to:{point:[150,0]},size:"1 in"},
    {op:"insert_part",part:"p1",line:"l1",at:[0,0]}]);
  expect(file.doc.lines).toHaveLength(2);
  expect(inlineRun(file.doc,"p1")?.both).toBe(true);
  expect(edited([{op:"delete",id:"p1"}],file).doc.lines).toHaveLength(1);
  file = edited([{op:"move_part",part:"p1",at:[30,0]},{op:"turn_part",part:"p1",by:90},
    {op:"configure_part",part:"p1",mirrored:true}],file);
  expect(partPorts(file.doc.parts[0]!,file.doc).every(p => p.at.every(v => v%10 === 0))).toBe(true);
  const ports = partPorts(file.doc.parts[0]!,file.doc);
  file = edited([{op:"delete",id:"p1"}],file);
  if (type === "hose-reel") {
    // After the turn, the hub is on the original pipe but the outlet is off it.
    expect(file.doc.lines).toHaveLength(2);
    expect(file.doc.lines.flatMap(l => [l.from,l.to])).toEqual(expect.arrayContaining(ports.map(p => ({point:p.at}))));
    return;
  }
  expect(file.doc.lines).toHaveLength(1);
  expect(file.doc.lines[0]).toMatchObject({from:{point:[-150,0]},to:{point:[150,0]},size:[{value:"1 in",marks:[]}]});
});

it("moves attached ends with a resized or rotated tank and keeps renamed connections", () => {
  const tank = {...defaultTank,width:12,ports:[{name:"wash",side:"top",place:5}]};
  const file = edited([{...add("tank",0),tank},{op:"connect",from:port("p1","wash"),to:{point:[50,-140]},fluid:"water"}]);
  const p = file.doc.parts[0]!;
  const next = configurePart(file.doc,p,{tank:{...p.tank!,width:5,ports:[{name:"rinse",side:"top",place:5}]}},{wash:"rinse"});
  expect(next.message).toContain("rinse");
  expect(next.doc.lines[0]!.from).toEqual(port("p1","rinse"));
  expect(lineRoute(next.doc,next.doc.lines[0]!)[0]).toEqual([-10,-40]);
  expect(partNames(next.doc,file).get("p1")).toBe("WTK-001");
  const rotated = edited([{op:"turn_part",part:"p1",by:90}],{...file,doc:next.doc});
  expect(lineRoute(rotated.doc,rotated.doc.lines[0]!)[0]).toEqual([0,30]);
  const deleted = edited([{op:"configure_part",part:"p1",tank:{...rotated.doc.parts[0]!.tank,ports:[]}}],rotated);
  expect(deleted.doc.lines[0]!.from).toEqual({point:[0,30]});
  expect(read(write(deleted)).ok).toBe(true);
});

it("retains legacy tank geometry and distinguishes each body and liquid level", () => {
  const legacy = part("p","tank",[0,0]), type = partType("tank");
  expect(partType(legacy)).toBe(type);
  const shrunk = configurePart({...newSchematic().doc,parts:[legacy]},legacy,{tank:{...defaultTank,width:4}});
  expect(shrunk.message).toContain("right");
  const bodies = new Set<string>();
  for (const shape of ["vertical","horizontal","basin"] as const) {
    const t = {...defaultTank,shape,width:12,height:4};
    const wet = partType({...legacy,tank:t}), dry = partType({...legacy,tank:{...t,holdsLiquid:false}});
    expect(dry.endsPath).toBe(true);
    expect(wet.symbols.custom.shapes).toHaveLength(dry.symbols.custom.shapes.length+1);
    expect(wet.bounds).toEqual({x0:-60,x1:60,y0:-20,y1:20});
    bodies.add(JSON.stringify(dry.symbols.custom.shapes));
  }
  expect(bodies.size).toBe(3);
});

it("allows stacking with a one-step seam, and reports deeply overlapping tanks", () => {
  const f = edited([add("tank",0),{op:"add_part",type:"tank",from:port("p1","bottom"),port:"top",gap:10}]);
  expect(lineRoute(f.doc,f.doc.lines[0]!)).toEqual([[0,40],[0,50]]);
  const taller = edited([{op:"configure_part",part:"p1",tank:{...defaultTank,height:12}}],f);
  expect(lineRoute(taller.doc,taller.doc.lines[0]!)).toEqual([[0,40],[0,50]]);
  expect(partBounds(taller.doc.parts[0]!,taller.doc).y0).toBe(-80);
  for (const y of [70,80]) {
    const d = edited([{op:"move_part",part:"p2",at:[0,y]}],f);
    expect(problems(d).filter(p => p.kind === "overlap")).toEqual([]);
  }
  const touching = edited([add("tank",0),add("tank",0,80)]);
  expect(problems(touching).filter(p => p.kind === "false-connection" || p.kind === "overlap")).toEqual([]);
  expect(problems(edited([{op:"move_part",part:"p2",at:[0,20]}],f)).map(p => p.kind)).toContain("overlap");
});

it("joins three named connectors, cycles in drawing order and flags a missing partner", () => {
  const f = edited([0,160,320].flatMap((x,i) => [{...add("off-page-connector",x),connectorName:"To skid B"},
    {op:"connect",from:port("p"+(i+1),"port"),to:{point:[x-80,0]}}]));
  expect(nets(f.doc)).toContainEqual(["p1.port","p2.port","p3.port"]);
  expect(setFluid(f.doc,"l1","water").changed).toBe(3);
  for (let i=0;i<3;i++) expect(connectorPartners(f.doc,f.doc.parts[i]!)[0]!.id).toBe("p"+((i+1)%3+1));
  const alone = edited([{op:"configure_part",part:"p3",connectorName:"Return"}],f);
  expect(problems(alone).filter(p => p.kind === "unpaired-connector").map(p => p.message)).toEqual(['Connector "Return" has no partner with the same name.']);
  expect(connectedLines(alone.doc,"l1").map(l => l.id)).toEqual(["l1","l2"]);
  const paired = edited([{op:"set_line",line:"l1",fluid:"water"},
    {op:"configure_part",part:"p3",connectorName:"To skid B"}],alone);
  expect(paired.doc.lines.map(l => l.fluid)).toEqual(["water","water","water"]);
});

it("stops the fluid change at a disconnected coupling and checks the running pump in that state", () => {
  const f = edited([add("pump",0),add("qd-coupling",100),add("tank",240,-20),connect("p1","out","p2","in"),connect("p2","out","p3","left"),
    {op:"add_state",name:"Hose removed"},{op:"set_position",part:"p2",state:"s2",position:"disconnected"}]);
  expect(connectedLines(f.doc,"l1",f.states[0]!.set)).toHaveLength(2);
  expect(setFluid(f.doc,"l1","air",f.states[1]!.set).changed).toBe(1);
  expect(problems(f).filter(p => p.kind === "blocked-outlet").map(p => p.state)).toEqual(["s2"]);
  const separate = edited([{op:"set_position",state:"s1",part:"p2",position:"disconnected"},
    {op:"set_line",line:"l1",fluid:"water"},{op:"set_line",line:"l2",fluid:"air"},
    {op:"set_position",state:"s2",part:"p2",position:"connected"}],f);
  expect(problems(separate).filter(p => p.kind === "mixed-fluids").map(p => p.state)).toEqual(["s2"]);
});

it("sends the Reject and the Flush of two reverse osmosis units into one drain pipe", () => {
  const ro = "reverse-osmosis-unit", valve = (id: string,x: number) => ({id,type:"ball-valve",at:[x,90],angle:90});
  const f = load(JSON.stringify({format:"fluiddraw",version:1,
    parts:[{id:"r1",type:ro,at:[0,0]},{id:"r2",type:ro,at:[300,0]},valve("v1",-10),valve("v2",50),valve("v3",290),valve("v4",350)],
    junctions:[{id:"j1",at:[-10,200]},{id:"j2",at:[50,200]},{id:"j3",at:[290,200]},{id:"j4",at:[350,200]}],
    lines:[{id:"feed",from:{point:[-200,0],use:"supply"},to:port("r1","RO in")},{id:"mid",from:port("r1","RO out"),to:port("r2","RO in")},
      {id:"product",from:port("r2","RO out"),to:{point:[600,0],use:"drain"}},
      ...[["r1","Reject","v1"],["r1","Flush","v2"],["r2","Reject","v3"],["r2","Flush","v4"]].flatMap(([r,p,v],i) => [
        {id:"a"+i,from:port(r!,p!),to:port(v!,"a")},{id:"b"+i,from:port(v!,"b"),to:{junction:"j"+(i+1)}}]),
      {id:"d1",from:{junction:"j1"},to:{junction:"j2"}},{id:"d2",from:{junction:"j2"},to:{junction:"j3"}},{id:"d3",from:{junction:"j3"},to:{junction:"j4"}},
      {id:"drain",from:{junction:"j1"},to:{point:[-200,200],use:"drain"}}],
    states:[{id:"s1",name:"Fill",set:{v1:"open",v2:"open",v3:"open",v4:"open"}}]}));
  const {lines} = flowOf(f,"s1");
  for (const id of ["a0","a1","a2","a3","b0","b1","b2","b3"]) expect([id,lines[id]]).toEqual([id,"forward"]);
  expect(lines).toMatchObject({d1:"backward",d2:"backward",d3:"backward",drain:"forward"});
});

it("stops the flow at a hose that is not connected, and opens an old file with the hose connected", () => {
  const raw = {format:"fluiddraw",version:1,parts:[{id:"p",type:"pump",at:[0,0]},{id:"h",type:"flexible-hose",name:"Wash hose",at:[100,0],visibleLength:8},{id:"t",type:"tank",at:[240,-20]}],
    lines:[{id:"a",from:port("p","out"),to:port("h","in"),fluid:"water"},{id:"b",from:port("h","out"),to:port("t","left"),fluid:"air"}],
    states:[{id:"s1",name:"Wash",set:{p:"running"}},{id:"s2",name:"Stored",set:{h:"disconnected"}}]};
  const f = load(JSON.stringify(raw)), hose = partType(f.doc.parts[1]!,f.doc);
  expect(hose.positions!.map(p => p.name)).toEqual(["Connected","Not connected"]);
  for (const style of styles) expect(hose.symbols[style.id].shapes).toContainEqual({kind:"polyline",points:[[-40,0],[40,0]],dash:true,in:["disconnected"]});
  // The flow reaches the tank only through a connected hose.
  const supplied = load(JSON.stringify({...raw,lines:[...raw.lines.map(l => ({...l,fluid:"water"})),{id:"c",from:{point:[-100,0],use:"supply"},to:port("p","in")}]}));
  expect(flowOf(supplied,"s1").lines).toMatchObject({a:"forward",b:"forward"});
  expect(flowOf(supplied,"s2").lines).toMatchObject({a:"none",b:"none"});
  const found = problems(f);
  expect(found.filter(p => p.kind === "mixed-fluids").map(p => p.state)).toEqual([undefined]);
  expect(found.find(p => p.kind === "blocked-outlet")).toMatchObject({state:"s2",message:expect.stringContaining("review the pump and hose positions")});
  const epanet = (state: string) => exportDrawing(supplied,"epanet",{state,system:"a"}).text.split("\n").find(l => /^L\d+ .*Wash hose/.test(l));
  expect(epanet("s1")).toContain(" OPEN ");
  expect(epanet("s2")).toContain(" CLOSED ");
});

it("keeps hose length as marked values, caps a loose end and sizes a ball valve without moving its ports", () => {
  const f = edited([add("flexible-hose",0),{op:"set_part",part:"p1",length:{value:"6 ft",marks:["measured"]}},
    {op:"connect",from:port("p1","out"),to:{point:[70,0]}}]);
  expect(load(write(f)).doc.parts[0]!.length).toEqual([{value:"6 ft",marks:["measured"]}]);
  expect(partType(f.doc.parts[0]!).symbols.custom.shapes).toEqual(shapes("flexible-hose"));
  expect(problems(f).some(p => p.kind === "loose-end")).toBe(true);
  const capped = edited([add("pipe-cap",80)],f);
  const closed = {...capped,doc:{...capped.doc,lines:capped.doc.lines.map(l => ({...l,to:port("p2","in")}))}};
  expect(problems(closed).some(p => p.kind === "loose-end")).toBe(false);
  expect(partType("pipe-cap").endsPath).toBe(true);
  const v = part("v","ball-valve",[0,0],90);
  const drawings = ["normal","small","smallest"] as const;
  for (const symbolSize of drawings) expect(partPorts({...v,symbolSize})).toEqual(partPorts(v));
  expect(new Set(drawings.map(symbolSize => JSON.stringify(partType({...v,symbolSize}).symbols.custom.shapes))).size).toBe(3);
});

it("stores, orders, exports and compares notes independently of parts and pipes", () => {
  const initial = saveRevision(newSchematic()), note = {id:"n1",kind:"text",at:[5,10],text:"Skid A",layer:"back"};
  const f = edited([{op:"put_note",note}],initial);
  expect(changeRows(initial,f).map(r => r.text)).toContain('Added a text note "Skid A".');
  const r = saveRevision(f), saved = revisionCopy(load(write(r)),"2");
  expect(saved.doc.notes).toEqual(f.doc.notes);
  const moved = edited([{op:"put_note",note:{...note,at:[-10,20],text:"<Skid>",layer:"front",dashed:true}}],
    saved);
  expect(changeRows(saved,moved).every(r => r.difference.entity === "note")).toBe(true);
  expect(renderSvg(moved)).toContain("&lt;Skid&gt;");
  expect(problems(moved)).toEqual([]);
  const gone = edited([{op:"delete",id:"n1"}],moved);
  expect(changeRows(moved,gone).map(r => r.text)).toEqual(['Removed a text note "<Skid>".']);
});

it("rejects invalid geometry, duplicate note identifiers and unsafe note colors", () => {
  for (const extra of [{drawingNotes:[{id:"p",kind:"text",at:[0,0]}]},
    {drawingNotes:[{id:"n",kind:"ellipse",at:[0,0],fill:"url(x)"}]},
    {parts:[{id:"p",type:"tank",at:[0,0],tank:{...defaultTank,width:-1}}]}])
    expect(read(JSON.stringify({format:"fluiddraw",version:1,parts:[{id:"p",type:"tank",at:[0,0]}],...extra})).ok).toBe(false);
});

it("renders loose ends in amber and stopped parts in red in both themes", () => {
  const f = edited([add("ball-valve",0),{op:"set_position",part:"p1",state:"s1",position:"closed"},
    {op:"connect",from:port("p1","a"),to:{point:[-90,0]}}]);
  for (const [theme,amber,red] of [["dark","#d9a64a","#c23737"],["light","#865c0c","#e05555"]] as const) {
    const svg = renderSvg(f,"s1",theme);
    expect(svg).toContain('cx="-90" cy="0" r="5" fill="'+amber+'"');
    expect(svg).toContain('fill="'+red+'"');
  }
});

it("round-trips seeded sequences of edits to all water system parts and note shapes", () => {
  let seed = 999, file = water;
  const rand = (max: number) => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 2**32 * max) | 0;
  const kinds = ["text","rectangle","ellipse","line"];
  for (let i=0;i<80;i++) {
    const p = file.doc.parts[rand(file.doc.parts.length)]!;
    const note = {id:"n"+(rand(5)+2),kind:kinds[rand(4)],at:[10*rand(20),10*rand(20)],layer:rand(2) ? "back" : "front"};
    const ops = [{op:"put_note",note},rand(2) ? {op:"turn_part",part:p.id,by:90} : {op:"move_part",part:p.id,at:note.at}];
    const result = operations(file,ops);
    if (!result.ok) throw new Error(result.message);
    file = result.file;
    expect(checkedWrite(file).ok).toBe(true);
    expect(load(write(file)).doc).toEqual(file.doc);
    expect(Number.isFinite(partBounds(file.doc.parts[0]!,file.doc).x0)).toBe(true);
  }
});
