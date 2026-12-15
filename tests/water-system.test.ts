import Ajv2020 from "ajv/dist/2020";
import { editDefinitions, operationsInput } from "../src/core/operation-schema";
import { nets } from "../src/core/connect";
import { expect, it } from "vitest";
import example from "../examples/library-parts.fluid.json?raw";
import { changeRows } from "../src/core/change-text";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import { partBounds, partPorts, portPosition } from "../src/core/geometry";
import { connectedLines, partNames, setFluid } from "../src/core/names";
import { configurePart, connectorPartners } from "../src/core/part-settings";
import { defaultTank } from "../src/core/part-geometry";
import { partType, styles } from "../src/core/parts";
import { problems } from "../src/core/problems";
import { operations } from "../src/core/operations";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { lineRoute } from "../src/core/route";
import { renderSvg } from "../src/core/svg";
import { inlineRun } from "../src/core/slide";
import { part } from "./helpers";
import { add, connect, edited, load, port } from "./access-fixtures";

const water = load(example), shapes = (type: string) => partType(type).symbols.custom.shapes;
it("publishes the tank, note and line fields with the same operation boundaries as the tool", () => {
  const validate = new Ajv2020({strict:false}).compile({...operationsInput,$defs:editDefinitions});
  for (const operation of [
    {...add("tank",0),tank:defaultTank}, {op:"configure_part",part:"p1",tank:defaultTank},
    {op:"put_note",note:{id:"n1",kind:"text",at:[0,0],text:"Skid A",layer:"back"}},
    {op:"connect",from:{point:[0,0]},to:{point:[20,0]},size:"1 in"},
  ]) expect(validate([operation]),JSON.stringify(validate.errors)).toBe(true);
  for (const operation of [
    {op:"configure_part",part:"p1",size:"1 in"}, {op:"set_part",part:"p1",tank:defaultTank},
    {op:"put_note",note:{id:"n1",kind:"ellipse",port:"in",at:[0,0]}},
    {op:"connect",from:{point:[0,0]},to:{point:[20,0]},symbolSize:"small"},
  ]) expect(validate([operation])).toBe(false);
});

it("reopens the complete water library and checks the stacked tanks and both reducer sizes", () => {
  expect(problems(water)).toEqual([]);
  expect(load(write(water))).toEqual(water);
  const {doc} = water;
  expect(lineRoute(doc,doc.lines[1]!)).toEqual([[0,-70],[0,-60]]);
  expect(doc.lines.filter(l => [l.from,l.to].some(e => "part" in e && e.part === "p7")).map(l => l.size?.[0]?.value)).toEqual(["2 in","1 in"]);
  expect(doc.parts.find(p => p.type === "hose-reel")!.at).toEqual(portPosition(doc.parts.find(p => p.type === "hose-reel")!,"in",doc));
  for (const style of styles) expect(renderSvg({...water,style:style.id})).toContain("Skid A");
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

it.each(["flow-sensor","flexible-hose","reducer","hose-reel","qd-coupling"])("%s inserts, slides, mirrors, turns and heals", type => {
  let file = edited([add(type,0,60),{op:"connect",from:{point:[-150,0]},to:{point:[150,0]},size:"1 in"},
    {op:"insert_part",part:"p1",line:"l1",at:[0,0]}]);
  expect(file.doc.lines).toHaveLength(2);
  expect(inlineRun(file.doc,"p1")?.both).toBe(true);
  file = edited([{op:"move_part",part:"p1",at:[30,0]},{op:"turn_part",part:"p1",by:90},
    {op:"configure_part",part:"p1",mirrored:true}],file);
  expect(partPorts(file.doc.parts[0]!,file.doc).every(p => p.at.every(v => v%10 === 0))).toBe(true);
  file = edited([{op:"delete",id:"p1"}],file);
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
  expect(lineRoute(next.doc,next.doc.lines[0]!)[0]).toEqual([30,-40]);
  expect(partNames(next.doc,file).get("p1")).toBe("WTK-001");
  const rotated = edited([{op:"turn_part",part:"p1",by:90}],{...file,doc:next.doc});
  expect(lineRoute(rotated.doc,rotated.doc.lines[0]!)[0]).toEqual([40,30]);
  const deleted = edited([{op:"configure_part",part:"p1",tank:{...rotated.doc.parts[0]!.tank,ports:[]}}],rotated);
  expect(deleted.doc.lines[0]!.from).toEqual({point:[40,30]});
  expect(read(write(deleted)).ok).toBe(true);
});

it("retains legacy tank geometry and distinguishes each body and liquid level", () => {
  const legacy = part("p","tank",[0,0]), type = partType("tank");
  expect(partType(legacy)).toBe(type);
  const shrunk = configurePart({...newSchematic().doc,parts:[legacy]},legacy,{tank:{...defaultTank,width:4}});
  expect(shrunk.message).toMatch(/left.*right/);
  const bodies = new Set<string>();
  for (const shape of ["vertical","horizontal","basin"] as const) {
    const t = {...defaultTank,shape,width:12,height:4};
    const wet = partType({...legacy,tank:t}), dry = partType({...legacy,tank:{...t,use:"washed"}});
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
  for (const [theme,amber,red] of [["dark","#d9a64a","#b02323"],["light","#9a6a10","#e05555"]] as const) {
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
