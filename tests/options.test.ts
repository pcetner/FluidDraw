import { afterEach, describe, expect, it, vi } from "vitest";
import { chord, commands, commandFor, keysFor, refusedKey } from "../src/editor/commands";
import { drawingHandlers } from "../src/editor/keys";
import type { KeyHost } from "../src/editor/keys";
import { App } from "../src/editor/app";
import { animationFactor, defaults, defaultUnit, options, optionsStore, OPTIONS_KEY, themeAt, validateOptions } from "../src/editor/options";
import { symbolShortcut } from "../src/editor/symbol-key-actions";
import { newPart, makeDrag, planDrag } from "../src/editor/drag-parts";
import { findTarget } from "../src/editor/drag-lines";
import { lineRoute } from "../src/core/route";
import { inlineRun } from "../src/core/slide";
import { partBounds, rectOf, rectsOverlap } from "../src/core/geometry";
import { idSource, teePart } from "../src/core/edit";
import type { Document } from "../src/core/model";
import { renderSvg } from "../src/core/svg";
import { read } from "../src/core/file";
import { falseConnections } from "../src/core/check";

afterEach(() => options.set(defaults));
describe("command registry",() => {
  it("has unique IDs and unambiguous defaults in each context on both platforms",() => {
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length);
    for (const mac of [true,false]) for (const c of commands) for (const key of keysFor(c.id,{},mac)) {
      expect(commandFor(c.scope,key,{},mac)?.id).toBe(c.id);
      expect(refusedKey(key,c)).toBeUndefined();
    }
    expect(keysFor("options",{},true)).toEqual(["Cmd+,"]);
    expect(keysFor("follow-Right",{},true)).toEqual(["Ctrl+ArrowRight"]);
  });

  it("pairs every drawing handler with one command and resolves every symbol binding",() => {
    const host = new Proxy({}, {get:() => new Proxy(() => {},{get:() => () => {}})}) as KeyHost;
    const handlers = drawingHandlers({} as App,host,() => {});
    expect(Object.keys(handlers).sort()).toEqual(commands.filter(c => c.scope==="drawing").map(c => c.id).sort());
    for (const run of Object.values(handlers)) expect(typeof run).toBe("function");
    for (const c of commands.filter(c => c.scope === "symbol")) for (const k of keysFor(c.id,{})) {
      const bits = k.split("+"), key = bits.pop()!;
      const result = symbolShortcut({key,ctrlKey:bits.includes("Ctrl"),metaKey:bits.includes("Cmd"),
        shiftKey:bits.includes("Shift"),altKey:bits.includes("Alt")},"canvas");
      if (c.id.startsWith("move-") || c.id.startsWith("step-")) expect(result).toHaveProperty("move");
      else expect(result).toBe(c.id.split("-")[1]);
    }
  });
  it("recognizes printed punctuation, physical Alt letters and browser reservations",() => {
    const plain = {key:"?",ctrlKey:false,metaKey:false,altKey:false,shiftKey:true};
    expect(chord(plain)).toBe("?");
    expect(chord({...plain,key:"ß",code:"KeyS",metaKey:true,altKey:true,shiftKey:false})).toBe("Cmd+Alt+S");
    for (const mod of ["Cmd","Ctrl"]) for (const k of ["W","T","N"]) expect(refusedKey(mod+"+"+k)).toMatch(/browser/);
  });
});

describe("page options",() => {
  it("migrates once, notifies subscribers and restores independent values",() => {
    const data = new Map([["fluiddraw-theme","light"],["fluiddraw-names","hidden"]]);
    const storage = {getItem:(key:string) => data.get(key) ?? null,setItem:(k:string,v:string) => {data.set(k,v);}};
    const store = optionsStore(storage), fn = vi.fn(), stop = store.subscribe(fn);
    expect(store.get()).toMatchObject({theme:"light",flowView:true,names:false});
    const sheet = optionsStore(storage);
    data.set("fluiddraw-theme","dark");
    store.set({labels:"large",snap:false,bindings:{fit:["Q"]}}); stop();
    store.set({animation:"fast"});
    expect(fn).toHaveBeenCalledTimes(1);
    expect(optionsStore(storage).get()).toEqual(store.get());
    sheet.set({theme:"system"});
    expect(optionsStore(storage).get()).toEqual({...store.get(),theme:"system"});
    data.set(OPTIONS_KEY,"{");
    expect(optionsStore(storage).get()).toEqual(defaults);
    expect(() => optionsStore({getItem:()=>{throw Error();},setItem:()=>{throw Error();}}).set({flowView:false})).not.toThrow();
  });
  it("shows the flow unless the user hides it, whatever an earlier page saved",() => {
    const data = new Map([[OPTIONS_KEY,JSON.stringify({theme:"light",flow:false})]]);
    const storage = {getItem:(key:string) => data.get(key) ?? null,setItem:(k:string,v:string) => {data.set(k,v);}};
    expect(optionsStore(storage).get()).toMatchObject({theme:"light",flowView:true});
    optionsStore(storage).set({flowView:false});
    expect(optionsStore(storage).get().flowView).toBe(false);
  });
  it("falls back per invalid value and preserves valid conflicts resolved by the user",() => {
    expect(validateOptions({theme:"pink",snap:0,flowView:false,darkAt:"24:00",lightAt:"10:71",bindings:{fit:["?"],undo:["Ctrl+W"]}}))
      .toEqual({...defaults,flowView:false});
    expect(validateOptions({bindings:{fit:["?"],shortcuts:[]}}).bindings).toEqual({fit:["?"],shortcuts:[]});
    expect(validateOptions({lastUnits:{pressure:"gal",size:"mm"},animation:"invalid"}).lastUnits).toEqual({size:"mm"});
    options.set({units:"metric"}); expect(defaultUnit("capacity")).toBe("L");
    options.set({units:"last",lastUnits:{pressure:"bara"}}); expect(defaultUnit("pressureRating")).toBe("bara");
    expect(["normal","fast","off"].map(speed => animationFactor(speed as typeof defaults.animation,false))).toEqual([1,.5,0]);
    expect(animationFactor("fast",true)).toBe(0);
  });
  it("changes at the exact local minute, including a light interval across midnight",() => {
    const at = (hours:number,min:number,lightAt="07:00",darkAt="19:00") =>
      themeAt({...defaults,theme:"time",lightAt,darkAt},new Date(2026,0,2,hours,min),true);
    expect([at(6,59),at(7,0),at(18,59),at(19,0)]).toEqual(["dark","light","light","dark"]);
    expect([0,6,7,18,19,23].map(h => at(h,0,"19:00","07:00"))).toEqual(["light","light","dark","dark","light","light"]);
  });
});

it("keeps off-grid ports joined and straight runs clear when inserting, sliding and reversing snap",() => {
  options.set({snap:false});
  const doc: Document = {parts:[],junctions:[],lines:[{id:"pipe",from:{point:[-107,3]},to:{point:[152,3]},bends:[]}]};
  const ctx = {doc,ids:idSource(),view:{scale:1}};
  const part = newPart(ctx,"ball-valve"), inserted = part.plan([31.2,4.7],false).commit();
  expect(inserted.parts[0]?.at).toEqual([31,3]);
  const drag = makeDrag(inserted,{parts:[part.id],junctions:[],lines:[]},{kind:"part",id:part.id});
  expect(inlineRun(inserted,part.id)?.both).toBe(true);
  const slid = planDrag(ctx,drag,[56.8,5.2],false).commit();
  expect(slid.parts[0]?.at).toEqual([57,3]);
  expect(falseConnections(slid)).toEqual([]);
  for (const line of slid.lines) expect(lineRoute(slid,line)).toHaveLength(2);
  expect(planDrag(ctx,drag,[56.8,5.2],true).commit().parts[0]?.at).toEqual([60,3]);
  expect(findTarget(ctx,slid,{page:[211.6,33.2],alt:false})).toEqual({kind:"point",at:[212,33]});
});

it("keeps a sideways gauge clear of an off-grid pipe corner",() => {
  options.set({snap:false});
  const doc: Document = {parts:[{id:"g",type:"pressure-gauge",at:[63,-27],angle:0}],junctions:[],
    lines:[{id:"main",from:{point:[23,3]},to:{point:[183,103]},bends:[[103,3],[103,103]]}]};
  const ids = idSource(), base = teePart(doc,"g","main",[63,3],ids,Math.round)!;
  const drag = makeDrag(base,{parts:["g"],junctions:[],lines:[]},{kind:"part",id:"g"});
  const slid = planDrag({ids,view:{scale:1}},drag,[103.1,62.2],false).commit();
  const body = partBounds(slid.parts[0]!,slid);
  for (const pipe of slid.lines.slice(0,2)) {
    const route = lineRoute(slid,pipe);
    for (let i=1;i<route.length;i++) expect(rectsOverlap(body,rectOf([route[i-1]!,route[i]!]))).toBe(false);
  }
  expect(slid.parts[0]!.at.every(Number.isInteger)).toBe(true);
  expect(falseConnections(slid)).toEqual([]);
});

it("exports identical drawing text and label geometry at every page label size",() => {
  const result = read(JSON.stringify({format:"fluiddraw",version:1,parts:[{id:"v",type:"ball-valve",at:[17,3]}],lines:[]}));
  if (!result.ok) throw Error(result.problems.join(" "));
  const expected = renderSvg(result.file);
  for (const labels of ["small","normal","large"] as const) {
    options.set({labels});
    expect(renderSvg(result.file)).toBe(expected);
  }
});
