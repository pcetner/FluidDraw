import { expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import tokens from "../src/shared/tokens.css?raw";
import { drawingLabels } from "../src/core/capacity-labels";
import { changeRows } from "../src/core/change-text";
import { describe } from "../src/core/describe";
import { hues } from "../src/core/drawing-colors";
import { checkedWrite, read, write } from "../src/core/file";
import { add as offset, grow, inRect, partBounds, partPorts, rectOf, rectsOverlap } from "../src/core/geometry";
import { nameSize, wantedNames } from "../src/core/labels";
import type { Document, TankGeometry, Vec } from "../src/core/model";
import { drawNote, hitsNote, newNote, textPositions, textRows } from "../src/core/notes";
import { editDefinitions, operationsInput } from "../src/core/operation-schema";
import { operations } from "../src/core/operations";
import { defaultTank, legacyTank, tankBounds } from "../src/core/part-geometry";
import { configurePart } from "../src/core/part-settings";
import { partType } from "../src/core/parts";
import { revisionCopy, saveRevision } from "../src/core/revision";
import { lineRoute } from "../src/core/route";
import { outline } from "../src/core/shapes";
import { renderSvg } from "../src/core/svg";
import { tankLooks } from "../src/core/tank-looks";
import { displayValue, readCapacity, writeValue } from "../src/core/units";
import { hitTest } from "../src/editor/hit";
import { add, edited, load, port } from "./access-fixtures";

const looks = Object.keys(tankLooks) as TankGeometry["shape"][];
const turns = [0,90,180,270] as const;
const tankDoc = (tank: TankGeometry,angle: typeof turns[number]) => {
  const part = {id:"t",name:"WT-001",type:"tank",angle,at:[80,-30] as Vec,tank,
    makerModel:[{value:"Original vessel",marks:[]}]};
  const doc: Document = {parts:[part],junctions:[],lines:partPorts(part).map((p,i) => ({id:"p"+i,from:port("t",p.name),
    to:{point:offset(p.at,[p.direction[0]*30,p.direction[1]*30])},bends:[]}))};
  return {doc,part};
};

it("keeps every port, route, value and name when swapping each look and wall at each turn",() => {
  for (const [width,height] of [[2,2],[5,7],[4,18],[24,3],[1000,2]]) for (const angle of turns) {
    const b = tankBounds({...defaultTank,width:width!,height:height!});
    const ports = defaultTank.ports.flatMap(p => {
      const v = p.side === "left" || p.side === "right";
      return [...new Set([v ? b.y0/10 : b.x0/10,0,v ? b.y1/10 : b.x1/10])].map(place => ({...p,name:p.side+place,place}));
    });
    const {doc,part} = tankDoc({...legacyTank,width:width!,height:height!,ports},angle);
    const routes = doc.lines.map(l => lineRoute(doc,l));
    for (const shape of looks) for (const doubleWall of [false,true]) {
      const next = configurePart(doc,part,{tank:{...part.tank,shape,doubleWall}}).doc, p = next.parts[0]!;
      expect(p).toMatchObject({id:part.id,name:part.name,makerModel:part.makerModel,at:part.at,angle});
      expect(p.tank?.ports).toEqual(ports);
      expect(partPorts(p,next)).toEqual(partPorts(part,doc));
      expect(next.lines.map(l => lineRoute(next,l))).toEqual(routes);
      const type = partType(p,next), shapes = type.symbols.custom.shapes;
      expect(shapes.filter(s => s.kind === "path")).toHaveLength(doubleWall ? 2 : 1);
      expect(shapes.flatMap(outline).every(v => inRect(v,grow(b,.00001)))).toBe(true);
      const baseline = partType(part,doc);
      for (const style of ["isa","iso1219"] as const) expect(type.symbols[style]).toEqual(baseline.symbols[style]);
    }
  }
});

it("reads original tanks and note text without adding settings or moving their ports",() => {
  const original = load(JSON.stringify({format:"fluiddraw",version:1,parts:[{id:"t",name:"WT-001",type:"tank",at:[0,0],
    size:"2 in",makerModel:"Sample",ownerField:{project:14}}],lines:[{id:"l",from:port("t","left"),to:{point:[-100,20]}}],
    drawingNotes:[{id:"n",kind:"text",text:"Old text",at:[10,20]}]}));
  const n = original.doc.notes![0]!;
  expect(n.textPosition).toBeUndefined();
  expect(textRows(n)).toEqual([{text:"Old text",x:14,y:36.8}]);
  expect(load(write(original))).toEqual(original);
  const part = original.doc.parts[0]!;
  expect(part.tank).toBeUndefined();
  for (const shape of ["vertical","basin","horizontal"] as const) {
    const op = {op:"configure_part",part:"t",tank:{...legacyTank,shape}};
    const changed = edited([op],original);
    expect(partPorts(changed.doc.parts[0]!)).toEqual(partPorts(part));
    expect(changed.doc.parts[0]).toMatchObject({ownerField:{project:14},size:part.size,makerModel:part.makerModel});
    expect(load(write(changed))).toEqual(changed);
  }
});

it("swaps one tank look in a drawing with replacement artwork and preserves the other tanks",() => {
  const circle = {kind:"circle",centre:[0,0],radius:18,fill:"panel"};
  const f = edited([{op:"set_symbol",type:"tank",style:"custom",shapes:[circle]},
    {...add("tank",0),tank:legacyTank},add("tank",160)]);
  expect(partType(f.doc.parts[0]!,f.doc).symbols.custom.shapes).toEqual([circle]);
  const volume = edited([{op:"configure_part",part:"p1",tank:{...legacyTank,capacity:"25 gal",showCapacity:true}}],f);
  expect(partType(volume.doc.parts[0]!,volume.doc).symbols.custom.shapes).toEqual([circle]);
  const next = edited([{op:"configure_part",part:"p1",tank:{...volume.doc.parts[0]!.tank,shape:"basin"}}],volume);
  const first = next.doc.parts[0]!, second = next.doc.parts[1]!;
  expect(first.tank?.useLook).toBe(true);
  expect(partType(first,next.doc).symbols.custom.shapes[0]?.kind).toBe("path");
  expect(partType(second,next.doc).symbols.custom.shapes).toEqual([circle]);
  expect(load(write(next))).toEqual(next);
});

it("reads US volume grouping and converts volume independently of drawing size",() => {
  for (const [input,canonical] of [["5000","5000 gal"],["5e3","5e3 gal"],["5,000 gal","5,000 gal"],["1,234.50 gallons","1,234.50 gal"],
    [" 12 L ","12 L"],["1 m3","1 m³"],["1.5 ft³","1.5 ft³"],["250 mL","250 mL"]]) {
    expect(writeValue(readCapacity(input!))).toBe(canonical);
  }
  for (const input of ["-2 gal","1,00 gal","2 psi","1 ft","2 gal []","Infinity L",""]) expect(() => readCapacity(input)).toThrow();
  expect(displayValue("capacity",readCapacity("5,000 gal"),"metric")).toMatchObject({value:{text:"18.9 m³"}});
  expect(displayValue("capacity",readCapacity("3.785411784 L"),"US")).toMatchObject({value:{text:"1 gal"}});
  expect(displayValue("capacity",readCapacity("5,000 gal"),"as typed")).toMatchObject({value:{text:"5,000 gal"}});
});

it("keeps an older tank's exact capacity text when reading, saving and changing its wall", () => {
  const original = edited([add("tank",0)]);
  for (const capacity of ["  05,000  gallons  ","250 ML","8.00 ft3","025"]) {
    const raw = JSON.parse(write(original));
    raw.parts[0].tank = {...legacyTank,capacity};
    const opened = load(JSON.stringify(raw)), part = opened.doc.parts[0]!;
    expect(JSON.parse(write(opened)).parts[0].tank.capacity).toBe(capacity);
    const updated = configurePart(opened.doc,part,{tank:{...part.tank!,doubleWall:true}});
    expect(updated.doc.parts[0]!.tank!.capacity).toBe(capacity);
  }
});

it("fits capacity inside each vessel and keeps fallback labels clear of names, pipes and notes",() => {
  const size = nameSize(1), lineBox = (a: Vec,b: Vec) => grow(rectOf([a,b]),1);
  for (const shape of looks) for (const angle of turns) {
    const wide = tankDoc({...legacyTank,shape,width:24,height:22,capacity:"5,000 gal",showCapacity:true,doubleWall:true},angle);
    const labels = drawingLabels(wide.doc,wantedNames(wide.doc,new Map([["t","WT-001"]]),size),"custom",size);
    const cap = labels.find(l => l.kind === "capacity")!.box, b = partBounds(wide.part,wide.doc);
    for (const point of [[cap.x0,cap.y0],[cap.x1,cap.y1]] as const) expect(inRect(point,b),shape+" at "+angle).toBe(true);
    const level = angle%180 ? lineBox([80,b.y0],[80,b.y1]) : lineBox([b.x0,-30],[b.x1,-30]);
    expect(rectsOverlap(cap,level)).toBe(false);
  }
  const normal = tankDoc({...defaultTank,capacity:"5,000 gal",showCapacity:true},0);
  const standardBox = drawingLabels(normal.doc,[],"custom",size)[0]!.box;
  expect(inRect([standardBox.x0,standardBox.y0],partBounds(normal.part,normal.doc))).toBe(true);
  const {part,doc} = tankDoc({...defaultTank,width:2,height:2,capacity:"5,000 gal",showCapacity:true},0);
  const name = new Map([["t","WT-001"]]), text = wantedNames(doc,name,size);
  const initial = drawingLabels(doc,text,"custom",size).find(l => l.kind === "capacity")!.box;
  const n = {...newNote("text",[initial.x0-4,initial.y0-4]),text:"Pipe A"};
  const labels = drawingLabels({...doc,notes:[n]},text,"custom",size);
  const cap = labels.find(l => l.kind === "capacity")!.box, nameBox = labels.find(l => l.kind === "name")!.box;
  expect(cap.y0).toBeGreaterThan(nameBox.y1);
  expect(rectsOverlap(cap,partBounds(part,doc))).toBe(false);
  const row = textRows(n)[0]!;
  expect(rectsOverlap(cap,{x0:row.x,y0:row.y-n.textSize,x1:row.x+row.width!,y1:row.y+n.textSize*.2})).toBe(false);
  expect(cap.y0-nameBox.y1).toBeCloseTo(4);
  for (const l of doc.lines) {
    const route = lineRoute(doc,l);
    for (let i=1;i<route.length;i++) expect(rectsOverlap(cap,lineBox(route[i-1]!,route[i]!))).toBe(false);
  }
});

it("wraps, aligns and hit-tests text at all nine positions with no fill or outline",() => {
  const n = {...newNote("text",[8,10],"caption"),width:110,height:120,noOutline:true,text:"Feed water\nSkid A"};
  const first = new Set<string>();
  for (const textPosition of textPositions) {
    const note = {...n,textPosition}, rows = textRows(note);
    const {x,y,width} = rows[0]!;
    first.add(x+","+y);
    expect(rows).toHaveLength(2);
    expect(hitsNote(note,[x+width!/2,y-n.textSize/2],0)).toBe(true);
    expect(hitsNote({...note,weight:1000},n.at,0)).toBe(false);
    const nodes = drawNote(note,"black");
    expect(nodes[0]!.attrs.stroke).toBe("none");
    expect(nodes[1]!.attrs).toMatchObject({x,y,textLength:width,fill:"black"});
    expect(hitTest({parts:[],lines:[],junctions:[],notes:[note]},[x+width!/2,y-4],1).kind).toBe("note");
    for (const r of textRows({...note,width:36,text:"WWW supercalifragilisticexpialidocious"})) {
      expect(r.x).toBeGreaterThanOrEqual(n.at[0]+4-.001);
      expect(r.x+r.width!).toBeLessThanOrEqual(n.at[0]+32+.001);
      expect(r.y+n.textSize*.2).toBeLessThanOrEqual(n.at[1]+n.height-4+.001);
    }
  }
  expect(first.size).toBe(9);
  for (const kind of ["ellipse","rectangle"] as const) {
    const note = {...newNote(kind,[0,0]),noOutline:true};
    expect(hitsNote(note,[50,0],0)).toBe(false);
    expect(hitsNote({...note,fill:"tint-blue"},[50,25],0)).toBe(true);
  }
});

const luminance = (hex:string) => {
  const [r,g,b] = hex.slice(1).match(/../g)!.map(x => parseInt(x,16)/255).map(c => c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4);
  return .2126*r!+.7152*g!+.0722*b!;
};
const contrast = (a:string,b:string) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
it("keeps labels at 4.5:1 and pipe and status strokes at 3:1 on every skid tint in both themes",() => {
  const palettes = [...tokens.matchAll(/:root(?:\[data-theme="light"\])?\s*\{([^}]+)\}/g)]
    .map(m => Object.fromEntries([...m[1]!.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map(m => [m[1],m[2]!])));
  expect(palettes).toHaveLength(2);
  for (const hue of hues) {
    const fill = "tint-"+hue, stroke = "line-"+hue;
    const f = edited([{op:"put_note",note:{kind:"rectangle",id:"skid",at:[-30,-30],fill,stroke:"#624abc"}},
      {op:"set_fluid_color",fluid:"water",color:stroke},{op:"connect",from:{point:[0,0]},to:{point:[50,0]},fluid:"water"}]);
    expect(load(write(f))).toEqual(f);
    for (const [index,theme] of (["dark","light"] as const).entries()) {
      const colors = palettes[index]!;
      for (const name of ["ink","ink-2"]) expect(contrast(colors[fill]!,colors[name]!)).toBeGreaterThanOrEqual(4.5);
      for (const name of ["water","air","stop","go","change",...hues.map(h=>"line-"+h)])
        expect(contrast(colors[fill]!,colors[name]!)).toBeGreaterThanOrEqual(3);
      const svg = renderSvg(f,undefined,theme);
      for (const literal of [colors[fill],colors[stroke],"#624abc"]) expect(svg).toContain(literal);
      expect(svg).not.toMatch(/var\(--|tint-/);
    }
  }
});

it("publishes the fields, explains changes, and preserves every choice through a revision",() => {
  const validate = new Ajv2020({strict:false}).compile({...operationsInput,$defs:editDefinitions});
  const original = edited([{...add("tank",0),name:"WT-001"}]);
  const tank = {...legacyTank,shape:"cone",doubleWall:true,showCapacity:true,capacity:"5000 gal"};
  const note = {id:"tag",kind:"text",at:[0,90],noOutline:true,textPosition:"bottom-right",fill:"tint-amber",stroke:"line-purple"};
  const ops = [{op:"configure_part",part:"WT-001",tank},{op:"put_note",note},{op:"set_fluid_color",fluid:"water",color:"line-teal"}];
  expect(validate(ops)).toBe(true);
  for (const bad of [{...ops[0],tank:{...tank,doubleWall:2}},{op:"put_note",note:{...note,textPosition:"center"}},
    {op:"set_fluid_color",fluid:"water",color:"url(x)"}]) expect(validate([bad])).toBe(false);
  const f = edited(ops,original);
  expect(changeRows(original,f).map(r=>r.text)).toContain("Changed the capacity of WT-001 from no value to 5,000 gal.");
  const r = revisionCopy(load(write(saveRevision(f))),"1");
  expect(r.doc).toEqual(f.doc);
  expect(checkedWrite(r).ok).toBe(true);
  expect(describe(r)).toMatch(/capacity is 5000 gal/);
  expect(describe(r)).toMatch(/bottom right/);
  expect(renderSvg(r,undefined,"dark","metric")).toContain("18.9 m³");
  expect(renderSvg(r)).toContain("5000 gal");
  expect(operations(r,[{op:"configure_part",part:"WT-001",tank:{...tank,capacity:"6 in"}}]).ok).toBe(false);
  expect(read(write(f)).ok).toBe(true);
});

it("keeps the capacity clear of an unfilled outline and ignores a frame around the tank",() => {
  const doc: Document = {parts:[{id:"t",type:"tank",name:"T",at:[0,0],angle:0,
    tank:{...defaultTank,capacity:"5 gal",showCapacity:true}}],lines:[],junctions:[]} as unknown as Document;
  const box = (notes: Document["notes"]) => {
    const d = {...doc,notes};
    return drawingLabels(d,[],"custom",nameSize(1)).find(l => l.kind === "capacity")!.box;
  };
  const free = box([]), edge = (free.y0+free.y1)/2;
  const shape = {...newNote("rectangle",[-20,edge],"n"),width:40,height:30,layer:"front" as const}, moved = box([shape]);
  expect(moved.y0 < edge && moved.y1 > edge).toBe(false);
  const thick = box([{...shape,weight:20}]);
  expect(thick.y0 < edge+10 && thick.y1 > edge-10).toBe(false);
  expect(box([{...shape,noOutline:true}])).toEqual(free);
  expect(box([{...shape,at:[-200,-200],width:400,height:400}])).toEqual(free);
  expect(box([{...shape,kind:"ellipse",at:[-200,-200],width:400,height:400}])).toEqual(free);
});
