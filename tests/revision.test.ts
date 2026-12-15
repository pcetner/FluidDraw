import { expect, it, vi } from "vitest";
import { changeRows, fileDiff } from "../src/core/change-text";
import { diff, diffText } from "../src/core/diff";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import type { Schematic } from "../src/core/file";
import type { Part } from "../src/core/model";
import { partTypes } from "../src/core/parts";
import { numberAgain, partNames, setLetters } from "../src/core/names";
import { revisionCopy, revisionDraft, revisions, saveRevision, withoutHistory } from "../src/core/revision";
import { App } from "../src/editor/app";
import { compareRevisions, finishComparison } from "../src/editor/revision-actions";
import { add, connect, cross, edited, load, loop, threeWay } from "./access-fixtures";
import { applyToApp, randomOpsWithStates } from "./random-ops";

it("preserves history in version 1, writes each record on its own line and reuses complete copies", () => {
  const first = saveRevision(loop, {label:"A", author:"Lee", changes:["Issued for review."], date:new Date("2026-12-01T10:00:00Z")});
  expect(revisions(first)[0]).toMatchObject({date:"2026-12-01T10:00:00.000Z", changes:["Issued for review."], author:"Lee"});
  expect(revisionDraft(first)).toEqual([]);
  const newer = saveRevision(edited([{op:"set_title", title:"Second"}], first));
  const again = saveRevision({...newer, title:first.title}, {label:"1.1"});
  const history = revisions(again);
  expect(history[2]!.content).toEqual([]);
  expect(history[2]!.snapshot).toBe(history[0]!.snapshot);
  expect(history[1]!.content).toHaveLength(2);
  const original = write(first).split('"revisions": [\n')[1]!.split('\n  ],\n  "children"')[0]!;
  expect(write(again)).toContain(original + "\n    ,{");
  expect(original.split("\n").filter(s => /"type": "(pump|ball-valve|tank)"/.test(s))).toHaveLength(3);
  const reopened = load(write(again));
  expect(write(reopened)).toBe(write(again));
  expect(write(revisionCopy(reopened, "A"))).toBe(write(loop));
  expect(write(revisionCopy(reopened, "2"))).toBe(write(withoutHistory(newer)));
  expect(revisionCopy(reopened, "1.1").revisions).toEqual([]);
  expect(checkedWrite(reopened).ok).toBe(true);
  expect(() => saveRevision(first)).toThrow("No changes since revision A.");
  expect(() => saveRevision({...first, title:"New"}, {label:"A"})).toThrow("already exists");
  expect(() => saveRevision(loop, {label:"now"})).toThrow("label");
  expect(() => revisionCopy(first, "B")).toThrow("no revision");
});

it("compares an imported drawing at the same coordinate precision as its snapshot", () => {
  const file = load('{"format":"fluiddraw","version":1,"parts":[{"id":"p1","type":"pump","at":[0.0000001,0]}]}');
  const saved = saveRevision(file);
  expect(revisionDraft(saved)).toEqual([]);
  expect(changeRows(revisionCopy(saved,"1"),revisionCopy(saved,"now"))).toEqual([]);
  expect(() => saveRevision(saved)).toThrow("No changes");
});

it("opens old files and rejects dangling references and duplicate labels", () => {
  expect(load('{"format":"fluiddraw","version":1,"title":"Old"}').revisions).toEqual([]);
  const raw = JSON.parse(write(saveRevision(loop)));
  raw.revisions.push(raw.revisions[0]);
  expect(read(JSON.stringify(raw))).toMatchObject({ok:false});
  raw.revisions.pop();
  raw.revisions[0].snapshot = 1000;
  expect(read(JSON.stringify(raw))).toMatchObject({ok:false});
});

it("adds less than 3 KB per pump revision with forty own types", () => {
  const shapes = Array.from({length:60}, (_,i) => ({kind:"polygon", fill:"none",
    points:[[-29+i%20,-10],[-24+i%20,-7],[-20+i%20,-1],[-29+i%20,1]]} as const));
  const types = Array.from({length:40}, (_,i) => ({...cross, id:"own-" + i, name:"Own " + i,
    letters:String.fromCharCode(65+Math.floor(i/10),65+i%10), shapes}));
  const base = {...newSchematic(), more:{units:{pressure:"bar"}}};
  let file = saveRevision({...base, doc:{...base.doc, library:{types, symbols:[]}}});
  const sizes: number[] = [];
  for (let i = 0; i < 10; i++) {
    const start = Buffer.byteLength(write(file));
    file = saveRevision(edited([add("pump", i * 100)], file));
    sizes.push(Buffer.byteLength(write(file)) - start);
  }
  expect(Math.max(...sizes)).toBeLessThan(3000);
  expect(write(revisionCopy(load(write(file)), "11"))).toBe(write(withoutHistory(file)));
  console.log("Bytes added per pump revision:", sizes.join(", "));
}, 30000);

it("reads the original version 1 header and appends to its history", () => {
  const raw = JSON.parse(write(loop));
  const {revisions:unused, ...header} = raw;
  const content: unknown[] = [];
  const append = (v: unknown) => content.push(v) - 1;
  const manifest: Record<string, number> = {};
  for (const key of ["parts","junctions","lines","states","fluids","children"]) {
    const indices = header[key].map(append);
    manifest[key] = append(indices.length ? [append(indices)] : []);
    delete header[key];
  }
  manifest.header = append(header);
  raw.revisions = [{label:"Old", date:"2026-01-01T00:00:00Z", changes:[], content, snapshot:append(manifest)}];
  const next = saveRevision({...load(JSON.stringify(raw)), title:"New"});
  expect(write(revisionCopy(load(write(next)), "Old"))).toBe(write(loop));
  expect(next.revisions[0]).toEqual(raw.revisions[0]);
});

it("stores only the changed library entries alongside new references", () => {
  const base = edited([{op:"add_type",type:cross},{op:"add_type",type:threeWay},
    {op:"set_symbol",type:"pump",style:"custom",shapes:cross.shapes}]);
  const start = saveRevision({...base,more:{units:{pressure:"pascals"}},library:{...base.library, note:"Library extension"}});
  const after = saveRevision(edited([{op:"change_type",type:{...threeWay, name:"Three-port valve"}}],start));
  const content = JSON.stringify(revisions(after)[1]!.content);
  expect(content).toContain("Three-port valve");
  for (const old of ["Cross", '"pump"', "pascals", "Library extension"]) expect(content).not.toContain(old);
  expect(write(revisionCopy(load(write(after)), "2"))).toBe(write(withoutHistory(after)));
});

it("does not reuse an earlier data array as a forward reference", () => {
  const raw = JSON.parse(write(saveRevision(newSchematic())));
  const records = raw.revisions[0].content;
  records.push([records.length + 1]);
  const next = saveRevision(edited([add("pump",0)],load(JSON.stringify(raw))));
  expect(write(revisionCopy(load(write(next)),"2"))).toBe(write(withoutHistory(next)));
});

it("skips damaged snapshots for edits, name review and the next revision", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    const first = saveRevision(loop);
    const raw = JSON.parse(write(saveRevision(edited([{op:"move_part",part:"p1",at:[40,50]}],first))));
    raw.revisions[1].content.find((v: Part) => v?.id === "p1").at = "bad";
    const app = new App();
    app.load(load(JSON.stringify(raw)));
    const asked: string[] = [];
    app.askRename = (q, reply) => { asked.push(q.label); reply(q.renames.map(r => r.id)); };
    app.commitNames({naming:setLetters(app.naming,"pump","PP",app.doc)});
    expect(asked).toEqual(["1"]);
    const next = load(write(saveRevision(app.file())));
    expect(next.revisions[1]).toEqual(raw.revisions[1]);
    expect(revisionCopy(next,"3").naming).toEqual(app.naming);
    expect(() => revisionCopy(next,"2")).toThrow("Revision 2 is damaged and cannot be opened or compared.");
  } finally { vi.unstubAllGlobals(); }
});

it("round-trips reserved entries that only resemble revisions", () => {
  const entries: Schematic["revisions"] = [{label:"draft",content:"old note"}, {snapshot:3}, {label:7, date:"today", changes:[], content:[], snapshot:0}];
  const file = load(write({...loop, revisions:entries}));
  expect(revisions(file)).toEqual([]);
  expect(load(write(saveRevision(file))).revisions.slice(0,3)).toEqual(entries);
});

it("saves a readable revision after a history with no readable copy", () => {
  const raw = JSON.parse(write(saveRevision(loop)));
  raw.revisions[0].content.find((v: Part) => v?.id === "p1").at = "bad";
  const file = load(JSON.stringify(raw));
  const next = saveRevision(edited([add("pump",400)],file));
  const restored = load(write(next));
  expect(restored.revisions[0]).toEqual(file.revisions[0]);
  expect(revisionCopy(restored,"2").doc.parts).toHaveLength(4);
});

it("summarizes different revision histories in file comparisons", () => {
  const first = saveRevision(loop);
  const second = saveRevision({...first, title:"Second"});
  expect(diffText(diff({...second,revisions:[]}, second))).toBe("The second file has 2 more revisions.");
  expect(diffText(diff(first, {...first,revisions:[]}))).toBe("The second file has 1 fewer revision.");
  expect(diffText(diff(first, saveRevision(loop, {label:"B"})))).toBe("The files have different revision histories.");
});

it("describes parts, endpoints, line values, routes, states, and inherited positions", () => {
  const rows = (a: Schematic,b: Schematic) => changeRows(a,b).map(r => r.text);
  const empty = newSchematic(), added = rows(empty, loop), removed = rows(loop, empty);
  expect(added).toContain("Added the ball valve WBV-001 between WPU-001 and WTK-001.");
  expect(removed).toContain("Removed the ball valve WBV-001 between WPU-001 and WTK-001.");
  expect(added).toContain("Added the Water line from WPU-001 to WBV-001.");
  expect(removed).toContain("Removed the Water line from WPU-001 to WBV-001.");
  const old = edited([{op:"set_line",line:"l1",size:"1 in"},{op:"add_state",name:"Drain mode"}], loop);
  const next = edited([{op:"move_part",part:"p2",at:[150,40]}, {op:"turn_part",part:"p2",by:90},
    {op:"rename_part",part:"p1",name:"Feed pump"}, {op:"set_line",line:"l1",size:"2 in"},
    {op:"set_position",part:"p2",state:"Drain mode",position:"closed"}],old);
  const changes = changeRows(old,next);
  expect(changes.map(r => r.text)).toEqual(expect.arrayContaining([
    "Moved WBV-001 from (140, 0) to (150, 40).", "Turned WBV-001 from 0 to 90 degrees.",
    "Renamed WPU-001 to Feed pump.", "Changed the size of the Water line from 1 in to 2 in.",
    "Changed the position of WBV-001 in Drain mode from Open to Closed."
  ]));
  expect(changeRows(old,next,{moved:false}).some(r => r.text.startsWith("Moved"))).toBe(false);
  expect(changeRows(old,next,{state:old.states[0]!.id}).some(r => r.difference.field?.startsWith("position of "))).toBe(false);
  expect(changeRows(old,next,{state:old.states[1]!.id}).find(r => r.text.includes("Drain mode"))?.item).toBe("p2");
  expect(fileDiff(old,next,changes)).toMatch(/- .*"size": "1 in"[\s\S]+\+ .*"size": "2 in"/);
  const rerouted: Schematic = {...loop,doc:{...loop.doc,lines:loop.doc.lines.map(l => l.id === "l1" ? {...l,bends:[[20,20]]} : l)}};
  expect(changeRows(loop,rerouted,{moved:false}).map(r => r.text)).toEqual(["Rerouted the Water line."]);
  const other = {...loop,doc:{...loop.doc,parts:loop.doc.parts.map(p => p.id === "p2" ? {...p,type:"check-valve"} : p)}};
  expect(rows(loop,other).join("\n")).toMatch(/type .*Ball valve to Check valve/);
  expect(rows(loop,old)).toContain("Added the state Drain mode.");
  const reordered = {...old, states:[...old.states].reverse()};
  const order = changeRows(old, reordered);
  expect(order.some(r => r.text.includes("position 2 to 1 in the list"))).toBe(true);
  expect(fileDiff(old, reordered, order)).toContain("@@ state 2 to 1 @@");
});

it("describes a healed pipe and custom positions in the saved draft and the compare list", () => {
  const valve = {...threeWay, id:"own-valve", name:"Diverter valve", letters:"DV", positions:[
    {id:"position",name:"To right",role:"go",normal:"R"}, {id:"position-2",name:"To bottom",role:"stop",normal:"B"}]};
  const before = saveRevision(edited([{op:"add_type",type:valve}, add("pump",-160), add(valve.id,0),
    add("relief-valve",160), add(valve.id,0,100), connect("p1","out","p2","A"), connect("p2","B","p3","in"),
    {op:"set_line",line:"l1",fluid:"water"}, {op:"rename_part",part:"p4",name:"TV-001"}, {op:"add_state",name:"Drain mode"}]));
  const after = edited([{op:"delete",id:"p2"}, add("ball-valve",300),
    {op:"set_position",part:"p4",state:"Drain mode",position:"position-2"}],before);
  const expected = ["Removed the diverter valve WDV-001 between WPU-001 and WRV-001, and joined the pipe.",
    "Added the ball valve BV-001.", "Changed the position of TV-001 in Drain mode from To right to To bottom."];
  expect(revisionDraft(after)).toEqual(expected);
  const changes = changeRows(before,after,{moved:false,state:"s2"});
  expect(changes.map(r=>r.text)).toEqual(expected);
  expect(fileDiff(before,after,changes)).toMatch(/- .*"id": "l2"/);
  const pinned = edited([{op:"set_position",part:"p4",state:"Drain mode",position:"position"}],before);
  expect(revisionDraft(pinned)).toEqual(["Set TV-001 to stay To right in Drain mode."]);
  const normal = {...before,doc:{...before.doc,parts:before.doc.parts.map(p=>p.id === "p4" ? {...p,normal:"position-2"} : p)}};
  expect(revisionDraft(normal)).toEqual(["Changed the normal position of TV-001 from unspecified to To bottom."]);
});

it("keeps manual route edits visible when a connected part also moved", () => {
  const before = {...loop, doc:{...loop.doc, lines:loop.doc.lines.map((l,i)=>i === 0
    ? {...l,bends:[[60,0],[60,60],[100,60],[100,0]] as const} : l)}};
  const moved = edited([{op:"move_part",part:"p1",at:[0,20]}],before);
  const routes = (after:Schematic, show?:boolean) => changeRows(before,after,{moved:show}).filter(r=>r.text.startsWith("Rerouted"));
  expect(routes(moved,true).map(r=>r.item)).toEqual(["l1"]);
  expect(routes(moved,false)).toEqual([]);
  expect(routes(moved)).toEqual([]);
  const manual = {...moved,doc:{...moved.doc,lines:moved.doc.lines.map((l,i)=>i === 0
    ? {...l,bends:[[70,20],[70,80],[90,80],[90,0]] as const} : l)}};
  expect(routes(manual,false).map(r=>r.item)).toEqual(["l1"]);
});

it("names unnamed lines from their ends and keeps independent changes to a joined line", () => {
  const blank = newSchematic(), junction = {id:"j1",at:[10,20] as const};
  const next = {...blank,doc:{...blank.doc,junctions:[junction],lines:[{id:"l1",from:{junction:"j1"},to:{point:[60,20] as const},bends:[]}]}};
  expect(changeRows(blank,next).map(r=>r.text)).toEqual(["Added a junction.","Added the line from a junction to a loose end."]);
  const after = edited([{op:"delete",id:"p2"},{op:"set_line",line:"l1",size:"2 in"}],loop);
  expect(changeRows(loop,after).map(r=>r.text)).toEqual([
    "Removed the ball valve WBV-001 between WPU-001 and WTK-001, and joined the pipe.",
    "Changed the size of the Water line from unspecified to 2 in."]);
});

it("names every changed line in a fluid circuit by its ends", () => {
  const air = edited([{op:"set_line",line:"l1",fluid:"air"}],loop);
  const rows = changeRows(air,loop).filter(r => r.difference.field === "fluid");
  expect(rows.map(r => r.text)).toEqual([
    "Changed the fluid of the Water line from WPU-001 to WBV-001 from Compressed air to Water.",
    "Changed the fluid of the Water line from WBV-001 to WTK-001 from Compressed air to Water.",
    "Changed the fluid of the Water line from WTK-001 to WPU-001 from Compressed air to Water."
  ]);
});

it("distinguishes records that share a display name or both line ends", () => {
  const fluids = [{id:"rinse-a",name:"Rinse",letter:"R"}, {id:"rinse-b",name:"Rinse",letter:"R"}];
  const base = {...newSchematic(), fluids};
  const lines = ["one","two"].map(id => ({id,from:{point:[0,0] as const},to:{point:[40,20] as const},bends:[]}));
  const next = {...base, fluids:fluids.map(f => ({...f,letter:"W"})), doc:{...base.doc,lines}};
  const rows = changeRows(base,next).map(r => r.text);
  expect(rows).toHaveLength(4);
  expect(new Set(rows).size).toBe(4);
});

it("uses display names throughout random sequences of drawing and state edits", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  const positions = new Set(partTypes.flatMap(t => t.positions?.map(p=>p.id) ?? []));
  const internal = new RegExp("\\b[pljs]\\d+\\b|\\b(?:from|to|stay) (?:" + [...positions].join("|") + ")(?= to | in |\\.)");
  try {
    for (let seed = 1; seed <= 40; seed++) {
      const app = new App(), initial = app.file();
      for (const [step, op] of randomOpsWithStates(seed).entries()) {
        const before = app.file();
        applyToApp(app,op);
        const texts = changeRows(before,app.file()).map(r => r.text);
        expect(new Set(texts).size, `seed ${seed}, step ${step}: ${texts.join(" ")}`).toBe(texts.length);
        for (const text of texts) expect(text,`seed ${seed}, step ${step}`).not.toMatch(internal);
        const batch = changeRows(initial,app.file()).map(r => r.text);
        expect(new Set(batch).size, `seed ${seed}, step ${step}: ${batch.join(" ")}`).toBe(batch.length);
      }
    }
  } finally { vi.unstubAllGlobals(); }
});

it("keeps references in file extensions and child snapshots out of the written list", () => {
  const next = {...loop,more:{linked:{part:"p1",line:"l1"}},children:[{drawing:{id:"s2"}}],
    doc:{...loop.doc,parts:loop.doc.parts.map((p,i)=>i === 0 ? {...p,order:"l2"} : p)}};
  const texts = changeRows(loop,next).map(r=>r.text);
  expect(texts).toEqual(["Changed additional settings of the pump WPU-001.",
    "Changed the child schematics.", "Changed additional settings of the drawing."]);
});

it("describes changes to fluids, part types and symbols", () => {
  const file = newSchematic(), fluid = {id:"test-glycol",name:"Glycol",letter:"G"};
  const own: Schematic = {...file, fluids:[...file.fluids,fluid], doc:{...file.doc,library:{types:[cross],
    symbols:[{type:"pump",style:"custom",shapes:cross.shapes}]}}};
  const withHistory = load(write(saveRevision(own)));
  expect(write(revisionCopy(withHistory, "1"))).toBe(write(own));
  const rows = changeRows(file,own);
  expect(rows.map(r => r.text)).toEqual(expect.arrayContaining(["Added the fluid Glycol.","Added the part type Cross.","Added the pump symbol in the FluidDraw style."]));
  const changed: Schematic = {...own, fluids:own.fluids.map(f => f.id === "test-glycol" ? {...f,letter:"C"} : f),doc:{...own.doc,library:{
    types:[{...cross,letters:"XX",basedOn:"solenoid-valve"}], symbols:[{type:"pump",style:"custom",shapes:[]}]
  }}};
  expect(changeRows(own,changed).map(r => r.text)).toEqual(expect.arrayContaining(["Changed the letter of the fluid Glycol from G to C.",
    "Changed the letters of the part type Cross.", "Changed the base type of the part type Cross from unspecified to Solenoid valve.",
    "Changed the shapes of the pump symbol in the FluidDraw style."]));
});

it("asks before applying automatic names to issued parts, supports both answers and undoes the whole edit", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    const app = new App();
    app.load(saveRevision(edited([{op:"rename_part",part:"p1",name:"Feed pump"}],loop)));
    const before = app.drawing, questions: string[] = [];
    let reply: ((ids:readonly string[]) => void) | undefined;
    app.askRename = (q,answer) => { questions.push(...q.renames.map(r => q.label + ": " + r.before + " to " + r.after)); reply = answer; };
    const change = () => app.commitNames({naming:setLetters(app.naming,"ball-valve","VV",app.doc)});
    change();
    expect(questions).toEqual(["1: WBV-001 to WVV-001"]);
    expect(app.drawing).toBe(before);
    reply!([]);
    expect(revisionDraft(app.file())).toContain("Kept WBV-001 as the fixed name of the part.");
    expect(partNames(app.doc,app.names).get("p2")).toBe("WBV-001");
    app.undo();
    expect(app.drawing).toBe(before);
    change();
    reply!(["p2"]);
    expect(partNames(app.doc,app.names).get("p2")).toBe("WVV-001");
    expect(partNames(app.doc,app.names).get("p1")).toBe("Feed pump");
    compareRevisions(app,"1","now");
    expect(app.revisionCompare?.colors.get("p2")).toBe("changed");
    const locked = app.drawing;
    app.undo();
    app.commitRevision([]);
    expect(app.drawing).toBe(locked);
    finishComparison(app);
    app.undo();
    expect(app.drawing).toBe(before);
  } finally { vi.unstubAllGlobals(); }
});

it("asks about issued parts during renumbering and leaves new parts free to change", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    const app = new App();
    const initial = edited([{op:"add_part",type:"pump",at:[100,0]}, {op:"add_part",type:"pump",at:[0,0]}]);
    app.load(saveRevision(initial));
    const asked: string[] = [];
    app.askRename = (q,reply) => { asked.push(q.renames.map(r => r.before).join(", ")); reply([]); };
    app.commitNames({doc:numberAgain(app.doc,app.names)});
    expect(asked).toEqual(["PU-001, PU-002"]);
    expect([...partNames(app.doc, app.names).values()]).toEqual(["PU-001","PU-002"]);
    app.commit({...app.doc, parts:[...app.doc.parts,{id:"p3",type:"tank",angle:0,at:[250,0]}]});
    app.commitNames({naming:setLetters(app.naming,"tank","RT",app.doc)});
    expect(asked).toHaveLength(1);
    expect(partNames(app.doc, app.names).get("p3")).toBe("RT-001");
  } finally { vi.unstubAllGlobals(); }
});

it("reviews all proposed names once, using the saved names after an earlier rename", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  try {
    const app = new App();
    app.load(saveRevision(edited([add("pump",0), add("pump",150)])));
    const questions: string[][] = [];
    app.askRename = (q, reply) => {
      questions.push(q.renames.map(r => r.before + " → " + r.after));
      reply(questions.length === 1 ? ["p1","p2"] : ["p2"]);
    };
    const change = (letters: string) => app.commitNames({naming:setLetters(app.naming,"pump",letters,app.doc)});
    change("PP");
    const before = app.drawing;
    change("FP");
    expect(questions).toEqual([["PU-001 → PP-001","PU-002 → PP-002"], ["PU-001 → FP-001","PU-002 → FP-002"]]);
    expect([...partNames(app.doc,app.names).values()]).toEqual(["PU-001","FP-002"]);
    app.undo();
    expect(app.drawing).toBe(before);
  } finally { vi.unstubAllGlobals(); }
});

it("opens 200 revisions of 300 parts in under one second and shares unchanged records", () => {
  const parts: Part[] = Array.from({length:300}, (_,i) => ({id:"p"+(i+1),type:"tank",number:i+1,at:[i*100,0],angle:0}));
  let file = load(write({...newSchematic(),doc:{parts,junctions:[],lines:[]}}));
  const fullBytes = new TextEncoder().encode(write(file)).length;
  for (let i=0; i<200; i++) {
    file = saveRevision({...file,doc:{...file.doc,parts:file.doc.parts.map((p,j) => j === i ? {...p,angle:90} : p)}});
  }
  const text = write(file), bytes = new TextEncoder().encode(text).length;
  const start = performance.now(), restored = load(text);
  const ms = performance.now() - start;
  expect(revisions(restored)).toHaveLength(200);
  expect(revisionCopy(restored,"1").doc.parts[199]!.angle).toBe(0);
  expect(revisionCopy(restored,"200").doc.parts[199]!.angle).toBe(90);
  expect(ms).toBeLessThan(1000);
  expect(bytes).toBeLessThan(fullBytes * 200 / 5);
  console.log(`200 revisions, 300 parts: ${bytes} bytes, ${ms.toFixed(1)} ms to open. Separate full copies: at least ${200*fullBytes} bytes.`);
}, 30000);
