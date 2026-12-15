import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { before, after, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, url;
async function ready(page) {
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
}
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const warmup = await browser.newPage();
  try {
    await ready(warmup);
    await warmup.locator("#brand").click();
    await warmup.getByRole("menuitem",{name:"Tidy the layout"}).waitFor();
  } finally { await warmup.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

test("open a drawing without positions, tidy selected parts, and undo", async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  t.after(() => page.close());
  const errors = [];
  page.on("pageerror",e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await ready(page);
  const raw = {format:"fluiddraw",version:1,title:"Layout check",
    parts:[{id:"tank",type:"tank"},{id:"pump",type:"pump"},{id:"valve",type:"ball-valve"}],
    lines:[{id:"a",from:{part:"tank",port:"right"},to:{part:"pump",port:"in"}},
      {id:"b",from:{part:"pump",port:"out"},to:{part:"valve",port:"a"},size:"1 in"}],
    states:[{id:"s1",name:"Supply",set:{pump:"running",valve:"open"}}]};
  await page.locator("#file-input").setInputFiles({name:"layout.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(raw))});
  await page.getByText(/Placed 3 parts that had no position/).waitFor();
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const initial = await read();
  const [tank,pump,valve] = initial.parts;
  assert.ok(tank.at[0] < pump.at[0] && pump.at[0] < valve.at[0]);
  const screen = p => page.evaluate(at => window.fluiddraw.toScreen(at),p);
  const [x,y] = await screen(pump.at);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+40,y+120,{steps:12});
  await page.mouse.up();
  const before = await read();
  assert.notDeepEqual(before.parts[1].at,pump.at);
  const clickPart = async (p,button = "left") => page.mouse.click(...await screen(p.at),{button});
  await page.keyboard.down("Shift");
  try { await clickPart(before.parts[2]); } finally { await page.keyboard.up("Shift"); }
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection().sort()),["pump","valve"]);
  await clickPart(before.parts[1],"right");
  await page.getByRole("menuitem",{name:"Tidy the layout"}).click();
  const notice = page.getByRole("status").filter({hasText:"Tidied the selected parts."});
  await notice.waitFor();
  const tidy = await read();
  assert.deepEqual(tidy.parts[0],before.parts[0]);
  assert.notDeepEqual(tidy.parts[1].at,before.parts[1].at);
  assert.deepEqual(tidy.states,before.states);
  assert.deepEqual(tidy.lines.map(({bends,...l}) => l),before.lines.map(({bends,...l}) => l));
  if (process.env.FLUIDDRAW_REVIEW_DIR) {
    await mkdir(process.env.FLUIDDRAW_REVIEW_DIR,{recursive:true});
    await page.screenshot({path:join(process.env.FLUIDDRAW_REVIEW_DIR,"selection.png")});
  }
  await notice.getByRole("button",{name:"Undo"}).click();
  assert.deepEqual(await read(),before);
  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"Tidy the layout"}).click();
  const all = page.getByRole("status").filter({hasText:"Tidied the layout."});
  await all.getByRole("button",{name:"Undo"}).click();
  assert.deepEqual(await read(),before);
  assert.deepEqual(errors,[]);
});

test("tidy and arrange the annotated pump bank and undo each command", async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  t.after(() => page.close());
  await ready(page);
  await page.locator("#file-input").setInputFiles("tests/alder-works.fluid.json");
  await page.waitForFunction(() => window.fluiddraw.document().parts.some(p => p.id==="pool"));
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const before = await read();
  for (const name of ["Tidy the layout","Arrange again from the start"]) {
    await page.locator("#brand").click();
    await page.getByRole("menuitem",{name}).click();
    const notice = page.getByRole("status").filter({hasText:/Tidied the layout|Arranged the layout/});
    await notice.waitFor();
    const after = await read();
    const at = d => d.parts.find(p => p.id==="pool").at;
    const delta = at(after).map((v,i) => v-at(before)[i]);
    assert.notDeepEqual(delta,[0,0]);
    for (const n of before.drawingNotes.slice(0,7)) {
      const next = after.drawingNotes.find(m => m.id===n.id);
      assert.deepEqual(next.at,n.at.map((v,i) => v+delta[i]),n.id);
    }
    await notice.getByRole("button",{name:"Undo"}).click();
    assert.deepEqual(await read(),before);
  }
});
