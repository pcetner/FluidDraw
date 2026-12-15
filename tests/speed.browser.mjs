// A large drawing stays fast because the page changes few elements. These tests count the changes, so they
// give the same result on a slow computer.
import assert from "node:assert/strict";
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

const ROWS = 20, COLUMNS = 20, parts = [], lines = [];
for (let y=0;y<ROWS;y++) for (let x=0;x<COLUMNS;x++) {
  parts.push({id:`v${y}-${x}`,type:"ball-valve",at:[x*120,y*100]});
  if (x) lines.push({id:`l${y}-${x}`,from:{part:`v${y}-${x-1}`,port:"b"},to:{part:`v${y}-${x}`,port:"a"},fluid:"water"});
}
const file = {format:"fluiddraw",version:1,parts,lines,
  states:[{id:"s1",name:"Default State",set:{}},{id:"s2",name:"Drain",set:{"v0-0":"closed","v5-5":"closed"}}]};

async function open(t) {
  const page = await browser.newPage({viewport:{width:1440,height:800}}), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"large.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 400);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.changes = {nodes:0,attributes:0};
    new MutationObserver(list => { for (const m of list) {
      if (m.type === "attributes") window.changes.attributes++;
      else window.changes.nodes += m.addedNodes.length+m.removedNodes.length;
    } }).observe(document.querySelector("#world"),{subtree:true,childList:true,attributes:true});
  });
  return page;
}
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const changes = page => page.evaluate(() => { const c = window.changes; window.changes = {nodes:0,attributes:0}; return c; });
const at = (page,p) => page.evaluate(p => window.fluiddraw.toScreen(p),p);

test("A pan moves the picture, and the page draws again only when the pan stops", async t => {
  const page = await open(t), [x,y] = await at(page,[300,150]);
  await page.mouse.move(x,y); await settle(page); await changes(page);
  await page.mouse.down({button:"middle"});
  const moved = page.evaluate(() => new Promise(done => {
    const seen = {frames:0,world:0}, world = document.querySelector("#world"), sheet = document.querySelector("#sheet"), start = world.getAttribute("transform");
    let last = "";
    const tick = () => {
      if (sheet.classList.contains("moving") && sheet.style.transform !== last) { last = sheet.style.transform; seen.frames++; if (world.getAttribute("transform") !== start) seen.world++; }
      if (seen.frames < 5) requestAnimationFrame(tick); else done(seen);
    };
    tick();
  }));
  for (let i=1;i<=30;i++) { await page.mouse.move(x+i*4,y+i*2); await settle(page); }
  assert.deepEqual(await moved,{frames:5,world:0});
  await page.mouse.up({button:"middle"});
  await page.waitForFunction(() => !document.querySelector("#sheet").classList.contains("moving"));
  const {nodes} = await changes(page);
  assert.ok(nodes < 20,nodes+" elements changed");
  // The picture is where the pointer put it.
  const [a,b] = await page.evaluate(() => { const m = document.querySelector("#world").getScreenCTM(), p = window.fluiddraw.toScreen([0,0]); return [[m.e,m.f],p]; });
  assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1]) < 0.01);
});

test("A hover and a state change touch only the items that change", async t => {
  const page = await open(t);
  const [x,y] = await at(page,[360,200]);
  await page.mouse.move(x-40,y+30); await settle(page); await changes(page);
  await page.mouse.move(x,y); await page.locator(".part.hover").waitFor(); await settle(page);
  const hover = await changes(page);
  assert.ok(hover.nodes < 30 && hover.attributes < 10,JSON.stringify(hover));
  await page.mouse.move(700,790); await settle(page); await changes(page);
  await page.keyboard.press("2");
  await page.locator("#state-outlines > *").first().waitFor({state:"attached"}); await settle(page);
  const state = await changes(page);
  assert.ok(state.nodes < 60 && state.attributes < 40,JSON.stringify(state));
  // An animated opacity makes the browser keep a separate picture of each outline.
  assert.equal(await page.evaluate(() => document.querySelector("#state-outlines > *").getAnimations()[0].effect.getKeyframes().some(k => "opacity" in k)),false);
});
