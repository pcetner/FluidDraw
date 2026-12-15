import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => {await browser?.close(); await server?.close();});

test("delete several drawings with one message, keep the last empty drawing, and undo",async t => {
  const page = await browser.newPage({viewport:{width:1360,height:860}}), errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror",e => errors.push(e.message));
  t.after(async () => {await page.close(); assert.deepEqual(errors,[]);});
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  for (const title of ["One","Two"]) {
    await page.locator("#file-input").setInputFiles({name:title+".fluid.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,title,parts:[{id:"p",type:"pump",at:[0,0]}]}))});
    await page.waitForFunction(title => document.title.startsWith(title),title);
  }
  const rows = page.locator(".drawing"), open = async () => {
    if (!await rows.count()) await page.locator("#drawings-button").click();
  };
  await open();
  assert.ok(!/Never downloaded|just now/.test(await page.locator(".drawing-list").innerText()));
  for (let i = 0; i < 12; i++) {
    await open();
    const bin = rows.first().getByRole("menuitem",{name:/^Delete/});
    await rows.first().hover();
    if (await bin.isDisabled()) break;
    const name = await bin.getAttribute("aria-label"), count = await rows.count();
    await bin.click();
    await page.waitForFunction(([name,count]) => document.querySelectorAll(".drawing").length !== count
      || document.querySelector('.drawing [aria-label^="Delete"]')?.getAttribute("aria-label") !== name,[name,count]);
  }
  assert.equal(await rows.count(),1);
  assert.ok(await rows.first().getByRole("menuitem",{name:/^Delete/}).isDisabled());
  const notices = page.locator(".notice").filter({hasText:"Deleted"});
  assert.equal(await notices.count(),1);
  await notices.filter({hasText:/Deleted \d drawings\./}).waitFor();
  await notices.getByRole("button",{name:"Undo"}).click();
  await page.waitForFunction(() => /One|Two/.test(document.title));
  await open();
  const names = await page.locator(".drawing .name").allTextContents();
  assert.ok(names.includes("One") && names.includes("Two"),names.join());
});
