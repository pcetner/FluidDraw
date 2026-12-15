import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); await server?.close(); });

test("group, collapse, move and edit the filter bank in a three-state water system",async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}}), errors = [];
  t.after(async () => {await page.close(); assert.deepEqual(errors,[]);});
  page.on("pageerror",error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const file = JSON.parse(await readFile("examples/filter-skid.fluid.json","utf8"));
  file.drawingNotes = [{id:"frame",kind:"rectangle",at:[340,-80],width:380,height:150,
    fill:"tint-blue",stroke:"line-blue",text:"Filter bank"}];
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const screen = at => page.evaluate(p => window.fluiddraw.toScreen(p),at);
  const box = page.locator("[data-section-box]"), toggle = page.locator("[data-section-toggle]");
  const click = async at => page.mouse.click(...await screen(at));
  const theme = async name => {
    if ((await page.locator("html").getAttribute("data-theme") ?? "dark") === name) return;
    await page.locator("#brand").click();
    await page.getByRole("menuitem",{name:name === "dark" ? "Dark theme" : "Light theme"}).click();
  };
  const dir = ".sbtmp/sections";
  await mkdir(dir,{recursive:true});
  const snapshots = async state => {
    for (const color of ["dark","light"]) {
      await theme(color);
      await page.mouse.move(10,500);
      await page.getByRole("button",{name:"Close this message"}).first().click({timeout:300}).catch(() => {});
      await page.locator("#toast").waitFor({state:"hidden"});
      await page.waitForTimeout(350);
      await page.screenshot({path:join(dir,color+"-"+state+".png")});
    }
  };
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"filter-bank.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().notes?.some(n => n.id === "frame"));
  const initial = await read();
  await click([350,65]);
  await page.getByRole("button",{name:"Make sub-schematic from this outline"}).click();
  const group = (await read()).sections[0];
  assert.equal(group.name,"Filter bank");
  assert.deepEqual(group.members,["p4","p5","p6","p7","p8"]);
  const name = page.getByLabel("Name",{exact:true});
  await name.fill("Filter skid"); await name.press("Enter"); await name.blur();
  const inputs = page.locator(".section-controls input");
  assert.match(await page.locator("#side").innerText(),/Open sub-schematic, 5 parts/);
  for (const label of (await page.locator(".section-controls label").allInnerTexts()).slice(1)) assert.match(label,/^(Left side|Right side|Top|Bottom)(, \d of \d from the (top|left))?(, \S.* (enters|leaves))?$/);
  await inputs.nth(1).fill("Feed"); await inputs.nth(1).blur();
  await inputs.nth(2).fill("Return"); await inputs.nth(2).blur();
  assert.deepEqual((await read()).sections[0].portNames,{l11:"Feed",l6:"Return"});
  await page.locator(".flow-arrow").first().waitFor();
  await snapshots("open");
  const view = () => page.evaluate(() => window.fluiddraw.view());
  const beforeView = await view();
  await toggle.click();
  await box.waitFor();
  await page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
  assert.equal((await view()).scale,beforeView.scale);
  assert.equal(await box.textContent(),"Filter skidFeedReturn");
  assert.equal((await read()).parts.length,9);
  await snapshots("collapsed");
  const boxCenter = () => box.evaluate(n => {const m=n.getScreenCTM(); return [m.e,m.f];});
  const [x,y] = await boxCenter();
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+24,y+80,{steps:10}); await page.mouse.up();
  const moved = await read(), section = moved.sections[0];
  assert.ok(section.box);
  const delta = moved.parts[3].at.map((v,i) => v-initial.parts[3].at[i]);
  assert.notDeepEqual(delta,[0,0]);
  for (const p of initial.parts) assert.deepEqual(moved.parts.find(q => q.id === p.id).at,
    group.members.includes(p.id) ? p.at.map((v,i) => v+delta[i]) : p.at);
  await page.getByRole("tab",{name:"Filter change",exact:true}).click();
  await page.locator("#state-outlines > *").first().waitFor({state:"attached"});
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.getByText("2 parts differ",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tab",{name:"Default State",exact:true}).click();

  const target = await page.evaluate(() => {
    const n = document.querySelector('[data-line-id="l11"]'), points = [...n.points];
    const segments = points.slice(1).map((b,i) => ({a:points[i],b,d:Math.hypot(b.x-points[i].x,b.y-points[i].y)}));
    const {a,b} = segments.sort((a,b) => b.d-a.d)[0];
    return window.fluiddraw.toScreen([(a.x+b.x)/2,(a.y+b.y)/2]);
  });
  await page.mouse.click(...target,{button:"right"});
  await page.getByRole("menuitem",{name:"Add a part here"}).click();
  await page.getByRole("menuitem",{name:"Ball valve",exact:true}).click();
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 10);
  const inserted = await read(), valve = inserted.parts.at(-1);
  assert.equal(valve.type,"ball-valve");
  assert.ok(valve.number);
  const attached = inserted.lines.filter(l => l.from.part === valve.id || l.to.part === valve.id);
  assert.ok(attached.some(l => [l.from,l.to].some(e => e.part === "p4")),JSON.stringify({valve,attached,target}));
  await page.mouse.dblclick(...await boxCenter());
  await box.waitFor({state:"detached"});
  const opened = await read();
  assert.deepEqual(opened.parts,inserted.parts); assert.deepEqual(opened.lines,inserted.lines);
  await page.locator("#canvas").focus(); await page.keyboard.press("Control+z");
  await box.waitFor();
  await page.keyboard.press("Control+z");
  assert.deepEqual((await read()).parts,moved.parts);
  const undoData = f => {const {lastId,...rest} = f; return rest;};
  for (let i = 0; i < 10 && (await read()).sections?.length; i++) await page.keyboard.press("Control+z");
  assert.deepEqual(undoData(await read()),undoData(initial));
  for (let i = 0; i < 10 && !(await read()).sections?.[0]?.box; i++) await page.keyboard.press("Control+y");
  assert.deepEqual((await read()).sections,moved.sections);
  const saved = await read();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  const path = await (await download).path();
  assert.deepEqual(JSON.parse(await readFile(path,"utf8")),saved);
  await page.reload();
  await box.waitFor(); assert.deepEqual(await read(),saved);
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox",{name:"Find parts"});
  await search.fill("Filter inlet");
  await page.locator("[data-section-box].found").waitFor();
  await search.press("Enter");
  await box.waitFor({state:"detached"});
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["p4"]);
});

test("edit membership, resize, duplicate and ungroup a section made from selected parts",async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}}), errors = [];
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.on("pageerror",error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles("examples/filter-skid.fluid.json");
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 9);
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const initial = await read();
  const clickPart = async id => {
    const at = await page.evaluate(id => window.fluiddraw.toScreen(window.fluiddraw.document().parts.find(p => p.id === id).at),id);
    await page.mouse.click(...at);
  };
  await clickPart("p2"); await page.keyboard.down("Shift"); await clickPart("p3"); await page.keyboard.up("Shift");
  await page.keyboard.press("Control+g");
  await page.locator("[data-section-outline]").waitFor();
  const section = (await read()).sections[0];
  assert.deepEqual(section.members,["p2","p3"]);
  await clickPart("p4");
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["p4"]);
  await page.getByLabel("Sub-schematic",{exact:true}).selectOption(section.id);
  assert.deepEqual((await read()).sections[0].members,["p2","p3","p4"]);
  await page.getByLabel("Sub-schematic",{exact:true}).selectOption("");
  assert.deepEqual((await read()).sections[0].members,["p2","p3"]);
  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"Collapse all sub-schematics"}).click();
  const box = page.locator("[data-section-box]").first();
  await box.waitFor();
  await page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
  const [cx,cy] = await box.evaluate(n => {const m = n.getScreenCTM(); return [m.e,m.f];});
  await page.mouse.click(cx,cy);
  const handle = page.locator("[data-section-resize]").nth(1), r = await handle.boundingBox();
  await page.mouse.move(r.x+r.width/2,r.y+r.height/2); await page.mouse.down();
  await page.mouse.move(r.x+40,r.y+30,{steps:6}); await page.mouse.up();
  const original = await read();
  assert.ok(original.sections[0].box.width >= 120);
  assert.deepEqual(original.parts,initial.parts);
  await page.keyboard.press("Control+c"); await page.keyboard.press("Control+v");
  await page.waitForFunction(() => window.fluiddraw.document().sections.length === 2);
  const pasted = await read(), copy = pasted.sections[1];
  assert.equal(copy.members.length,2); assert.notEqual(copy.id,section.id);
  assert.equal(pasted.parts.length,initial.parts.length+2);
  assert.deepEqual(pasted.sections[0],original.sections[0]);
  for (const state of pasted.states) if (original.states.find(s => s.id === state.id).set.p2)
    assert.equal(state.set[copy.members[0]],state.set.p2);
  // A copy from the menu replaces an older copy from the keys.
  await clickPart("p4"); await page.keyboard.press("Control+c");
  await box.click({button:"right",force:true});
  await page.getByRole("menuitem",{name:"Copy sub-schematic"}).click();
  await page.keyboard.press("Control+v");
  await page.waitForFunction(() => window.fluiddraw.document().sections.length === 3);
  await page.keyboard.press("Control+z");
  await page.mouse.click(cx,cy);
  await page.getByRole("button",{name:"Duplicate sub-schematic"}).click();
  const duplicate = await read();
  assert.equal(duplicate.sections.length,3);
  await page.keyboard.press("Delete");
  assert.deepEqual((await read()).parts,pasted.parts);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.locator("#brand").click(); await page.getByRole("menuitem",{name:"Open all sub-schematics"}).click();
  await page.locator("[data-section-toggle]").first().click();
  await page.getByRole("button",{name:"Ungroup",exact:true}).click();
  assert.equal((await read()).sections.length,1);
  assert.deepEqual((await read()).parts,pasted.parts);
});

test("drop parts into an open outline and show the overlap warning when hidden parts reappear",async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}}), errors = [];
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.on("pageerror",error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  const valve = (id,at) => ({id,type:"ball-valve",at});
  const file = {format:"fluiddraw",version:1,title:"Valve bank",
    parts:[valve("a",[0,100]),valve("b",[200,0]),valve("c",[420,0]),valve("free",[400,150])],
    lines:[{id:"pipe",from:{part:"b",port:"b"},to:{part:"c",port:"a"}}],
    drawingNotes:[{id:"frame",kind:"rectangle",at:[-50,-50],width:310,height:230,text:"Bank"}],
    sections:[{id:"bank",name:"Bank",members:["a","b"],collapsed:false,outline:"frame"}]};
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"valves.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  const toggle = page.locator("[data-section-toggle]");
  await toggle.waitFor();
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const screen = at => page.evaluate(p => window.fluiddraw.toScreen(p),at);
  const drag = async (a,b) => {
    const from = await screen(a), to = await screen(b);
    await page.mouse.move(...from); await page.mouse.down();
    await page.mouse.move(...to,{steps:10}); await page.mouse.up();
  };
  await drag([400,150],[150,120]);
  await page.waitForFunction(() => window.fluiddraw.document().sections[0].members.includes("free"));
  await page.getByLabel("Sub-schematic",{exact:true}).selectOption("");
  await toggle.click();
  const port = page.locator("[data-section-box] polygon").first();
  await port.waitFor();
  await page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
  const at = await port.evaluate(n => {
    const p = new DOMPoint(n.getBBox().x+n.getBBox().width/2,n.getBBox().y+n.getBBox().height/2).matrixTransform(n.getScreenCTM());
    return [p.x,p.y];
  });
  await page.mouse.click(...at);
  await page.locator("#toast").getByText(/Each port of a collapsed sub-schematic serves one pipe/).waitFor();
  assert.equal((await read()).lines.length,1);
  const delta = (await read()).closeUp.at?.free ?? [0,0];
  const shifted = at => at.map((x,i) => x+delta[i]);
  await drag(shifted([150,120]),shifted([0,100]));
  assert.deepEqual((await read()).sections[0].members,["a","b"]);
  assert.deepEqual((await read()).parts.at(-1).at,[0,100]);
  await toggle.click();
  await page.locator("#toast").getByText(/overlaps/).waitFor();
  await page.keyboard.press("Control+z");
  await page.locator("[data-section-box]").waitFor();
});
