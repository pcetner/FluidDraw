import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { settledView } from "./settled.mjs";

let browser, server;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  await mkdir(".sbtmp/part-view",{recursive:true});
});
after(async () => {await browser?.close(); await server?.close();});

async function open(t,data) {
  const page = await browser.newPage({viewport:{width:1360,height:860}}), errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror",e => errors.push(e.message));
  t.after(async () => {await page.close(); assert.deepEqual(errors,[]);});
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"view.fluid.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,...data}))});
  await page.waitForFunction(n => window.fluiddraw.document().parts.length === n,data.parts.length);
  return page;
}
const part = (page,id) => page.evaluate(id => window.fluiddraw.document().parts.find(p => p.id === id),id);
const click = async (page,at) => page.mouse.click(...await page.evaluate(p => window.fluiddraw.toScreen(p),at));
const center = async target => {const b = await target.boundingBox(); return [b.x+b.width/2,b.y+b.height/2];};

test("flip a strainer in a vertical pipe from the panel, the keyboard and the menu",async t => {
  const page = await open(t,{parts:[{id:"s",type:"last-chance-filter",at:[0,0],angle:90}],
    lines:[{id:"a",from:{point:[0,-100]},to:{part:"s",port:"in"}},{id:"b",from:{part:"s",port:"out"},to:{point:[0,100]}}]});
  await click(page,[0,0]);
  const symbol = page.locator("#parts .part.selected"), before = await symbol.boundingBox();
  await page.screenshot({path:".sbtmp/part-view/strainer.png"});
  await page.getByRole("button",{name:"Flip left to right"}).click();
  await page.waitForFunction(() => window.fluiddraw.document().parts[0].mirrored);
  // The page draws the new symbol in the next frame.
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const after = await symbol.boundingBox();
  await page.screenshot({path:".sbtmp/part-view/strainer-flipped.png"});
  assert.ok(Math.abs(before.x-after.x) > 10,"The branch is on the other side.");
  assert.ok(Math.abs(before.y-after.y) < 1,"The ports stay in the pipe.");
  await page.keyboard.press("Shift+H");
  await page.waitForFunction(() => !window.fluiddraw.document().parts[0].mirrored);
  await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{button:"right"});
  await page.getByRole("menuitem",{name:/Flip top to bottom/}).click();
  assert.deepEqual([(await part(page,"s")).angle,(await part(page,"s")).mirrored],[90,true]);
});

test("drag and type the visible length of a hose, and start a pipe from its port",async t => {
  const page = await open(t,{parts:[{id:"h",type:"flexible-hose",at:[0,0]},{id:"v",type:"ball-valve",at:[200,0]}],
    lines:[{id:"a",from:{part:"h",port:"out"},to:{part:"v",port:"a"}}]});
  await click(page,[0,0]);
  const handle = page.locator('[data-hose-end="out"]'), [x,y] = await center(handle);
  const scale = await page.evaluate(() => window.fluiddraw.toScreen([1,0])[0]-window.fluiddraw.toScreen([0,0])[0]);
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+80*scale,y+3,{steps:8}); await page.mouse.up();
  assert.deepEqual([(await part(page,"h")).visibleLength,(await part(page,"h")).at],[12,[40,0]]);
  const field = page.getByLabel("Visible length in grid steps");
  await page.waitForFunction(() => document.querySelector('[aria-label="Visible length in grid steps"]').value === "12");
  await page.screenshot({path:".sbtmp/part-view/hose.png"});
  await field.fill("8"); await field.press("Enter");
  await page.waitForFunction(() => window.fluiddraw.document().parts[0].visibleLength === 8);
  await field.fill("7"); await field.press("Enter");
  await page.getByText("Give the visible length as an even number of grid steps from 2 to 200.").first().waitFor();
  await page.keyboard.press("Escape");
  const at = (await part(page,"h")).at, from = await page.evaluate(p => window.fluiddraw.toScreen(p),[at[0]-40,at[1]]);
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0]-60,from[1]+80,{steps:6}); await page.mouse.up();
  assert.equal(await page.evaluate(() => window.fluiddraw.document().lines.length),2);
});

test("connect and disconnect a hose in one state with a double-click, the panel and the right-click menu",async t => {
  const page = await open(t,{parts:[{id:"p",type:"pump",at:[0,0]},{id:"h",type:"flexible-hose",name:"FH-1",at:[120,0]},{id:"t",type:"tank",at:[260,-20]}],
    lines:[{id:"s",from:{point:[-120,0],use:"supply"},to:{part:"p",port:"in"}},{id:"a",from:{part:"p",port:"out"},to:{part:"h",port:"in"}},
      {id:"b",from:{part:"h",port:"out"},to:{part:"t",port:"left"}}],
    states:[{id:"w",name:"Wash",set:{p:"running"}},{id:"n",name:"Stored",set:{}}]});
  const dashed = count => page.waitForFunction(c => [...document.querySelectorAll('[data-part-id="h"] polyline[stroke-dasharray]')]
    .filter(n => n.checkVisibility()).length === c,count,{timeout:3000}), set = state => page.evaluate(i => window.fluiddraw.states()[i].set.h,state);
  const at = await page.evaluate(() => window.fluiddraw.toScreen([120,0]));
  await page.getByRole("tab",{name:"Stored"}).click();
  await dashed(0);
  await page.waitForFunction(() => document.querySelectorAll(".flow-beads").length > 1);
  await page.mouse.dblclick(...at);
  await page.waitForFunction(() => window.fluiddraw.states()[1].set.h === "disconnected");
  await dashed(1);
  assert.notEqual(await set(0),"disconnected");
  await page.waitForFunction(() => !document.querySelector(".flow-beads"));
  await page.screenshot({path:".sbtmp/part-view/hose-stored.png"});
  const panel = page.getByRole("group",{name:"Position in Stored"});
  await panel.getByText("Connected",{exact:true}).click();
  await page.waitForFunction(() => window.fluiddraw.states()[1].set.h !== "disconnected");
  await dashed(0);
  await page.mouse.click(...at,{button:"right"});
  await page.screenshot({path:".sbtmp/part-view/hose-menu.png"});
  await page.getByRole("menu").getByText("Not connected",{exact:true}).click();
  await page.waitForFunction(() => window.fluiddraw.states()[1].set.h === "disconnected");
});

test("change a tank level at once when the state changes",async t => {
  const page = await open(t,{parts:[{id:"t",type:"tank",at:[0,0]}],
    states:[{id:"a",name:"Full",set:{},levels:{t:90}},{id:"b",name:"Empty",set:{},levels:{t:10}}]});
  const seen = await page.evaluate(async () => {
    const out = new Set(), tab = [...document.querySelectorAll('[role="tab"]')].find(n => n.textContent.trim() === "Empty");
    const read = () => {
      const n = document.querySelector('[data-level-path="t"]'), y = n.transform.baseVal.getItem(0).matrix.f;
      out.add(Math.round(100*(Number(n.dataset.levelBottom)-y)/Number(n.dataset.levelHeight)));
    };
    read(); tab.click();
    for (let i = 0; i < 40; i++) {await new Promise(requestAnimationFrame); read();}
    return [...out];
  });
  assert.deepEqual(seen,[90,10]);
});

test("remove the port marks of a closed section when it opens",async t => {
  const page = await open(t,{parts:[{id:"a",type:"ball-valve",at:[0,0]},{id:"b",type:"filter",at:[200,0]},{id:"c",type:"ball-valve",at:[500,0]}],
    lines:[{id:"l",from:{part:"a",port:"b"},to:{part:"b",port:"in"}},{id:"m",from:{part:"b",port:"out"},to:{part:"c",port:"a"}}],
    sections:[{id:"s",name:"Skid",members:["a","b"],collapsed:true}]});
  const toggle = page.locator('[data-section-toggle="s"]'), dots = page.locator(".port-dot");
  // Come from the box, so that its port marks are on the page.
  await page.mouse.move(...await center(page.locator("[data-section-box]")));
  await page.mouse.move(...await center(toggle),{steps:4});
  await page.mouse.down(); await page.mouse.up();
  await page.locator('[data-section-toggle="s"][aria-expanded="true"]').waitFor();
  await page.waitForTimeout(100);
  const stray = await dots.evaluateAll(nodes => nodes.length);
  const near = await page.evaluate(() => window.fluiddraw.overlay?.portDots?.length ?? 0);
  await page.screenshot({path:".sbtmp/part-view/section.png"});
  assert.equal(stray,near);
  assert.equal(stray,0);
});

test("fit into the room of the closed panel, and keep a selected part clear of the panel",async t => {
  const page = await open(t,{parts:[{id:"a",type:"tank",at:[0,0]},{id:"b",type:"ball-valve",at:[1600,-100]},{id:"c",type:"tank",at:[800,0]}],lines:[]});
  await page.keyboard.press("f"); await settledView(page);
  const part = page.locator('#parts [data-part-id="b"]'), side = page.locator("#side"), before = await part.boundingBox();
  const scale = () => page.evaluate(() => window.fluiddraw.view().scale), zoom = await scale();
  assert.ok(before.x+before.width > page.viewportSize().width-278,"The drawing uses the room of the panel.");
  await page.mouse.click(...await center(part));
  await side.waitFor(); await settledView(page);
  const after = await part.boundingBox(), panel = await side.boundingBox();
  assert.ok(after.x+after.width <= panel.x || after.y >= panel.y+panel.height,JSON.stringify([after,panel]));
  assert.equal(await scale(),zoom);
});
