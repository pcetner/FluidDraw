import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen(); url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); await server?.close(); });

test("X and Y move a part exactly, and a refused value comes back", async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.getByRole("button",{name:"Open the sample drawing",exact:true}).click();
  await page.waitForFunction(() => window.fluiddraw.document().parts.length > 0);
  const at = () => page.evaluate(() => window.fluiddraw.document().parts.find(p => p.id === "p1").at);
  await page.locator('[data-part-id="p1"]').first().click({force:true});
  if (process.env.SHOT) await page.screenshot({path:process.env.SHOT,animations:"disabled"});
  const x = page.getByLabel("X",{exact:true}), y = page.getByLabel("Y",{exact:true}), [x0,y0] = await at();
  assert.equal(await x.inputValue(), String(x0));
  await x.fill(String(x0-37)); await x.press("Enter");
  assert.deepEqual(await at(), [x0-37,y0]);
  await y.fill(String(y0+15)); await y.press("Tab");
  assert.deepEqual(await at(), [x0-37,y0+15]);
  await y.fill("9999999999"); await y.press("Enter");
  await page.getByText("This location is outside the drawing limits.").waitFor();
  assert.equal(await y.inputValue(), String(y0+15));
  await page.locator("#undo").click(); await page.locator("#undo").click();
  assert.deepEqual(await at(), [x0,y0]);
  await page.waitForFunction(v => document.querySelector('[aria-label="X"]').value === v, String(x0));
});
