// The public site as a visitor gets it: built, under a repository path, with the request policy on.
// This test builds the site first.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { build } from "vite";

const types = {".html":"text/html",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2",".txt":"text/plain"};
let browser, server, origin;
before(async () => {
  await build({configFile:"vite.site.config.ts",logLevel:"error"});
  server = createServer(async (request,response) => {
    const path = new URL(request.url,"http://x").pathname;
    try {
      if (!path.startsWith("/FluidDraw/")) throw new Error("outside the site");
      const file = normalize(path.slice("/FluidDraw/".length) + (path.endsWith("/") ? "index.html" : ""));
      const body = await readFile(join("site",file));
      response.writeHead(200,{"content-type":types[extname(file)] ?? "application/octet-stream"}).end(body);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0,"127.0.0.1",done));
  origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); server?.close(); });

test("a visitor draws, reloads and exports, and nothing leaves the device",async () => {
  const context = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  const page = await context.newPage(), faults = [], requests = [];
  context.on("request",r => requests.push(r));
  context.on("response",r => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) faults.push(r.status() + " " + r.url()); });
  context.on("console",m => { if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico")) faults.push(m.text()); });
  page.on("pageerror",e => faults.push(e.message));
  page.setDefaultTimeout(8000);
  const ready = () => page.waitForFunction(() => document.querySelector("#tiles button") && !document.body.classList.contains("loading"));

  await page.goto(origin + "/FluidDraw/");
  await page.waitForURL("**/FluidDraw/editor/");
  await ready();
  await page.getByRole("button",{name:"Open the sample drawing"}).click();
  const parts = page.locator("#parts > *");
  await parts.first().waitFor();
  const count = await parts.count(), title = await page.locator("#title").inputValue();
  await page.locator('#save-status[data-status="saved"]').waitFor();
  await page.waitForTimeout(1000);
  await page.reload();
  await ready();
  await parts.first().waitFor();
  assert.equal(await parts.count(),count);
  assert.equal(await page.locator("#title").inputValue(),title);

  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"About and license"}).click();
  await page.getByText("Commercial use needs a separate license.").waitFor();
  await mkdir("site-pictures",{recursive:true});
  await page.screenshot({path:"site-pictures/about.png"});
  await page.keyboard.press("Escape");
  await page.screenshot({path:"site-pictures/editor.png"});

  await page.locator("#export-button").click();
  const names = await page.getByRole("menuitem").allTextContents();
  console.log("Export menu:",names.join(" | "));
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem").first().click();
  const file = await download;
  assert.equal(JSON.parse(await readFile(await file.path(),"utf8")).format,"fluiddraw");

  await page.locator("#new-symbol").click();
  await page.waitForTimeout(800);
  await page.screenshot({path:"site-pictures/symbol-editor.png"});

  const sheet = await context.newPage();
  await sheet.goto(origin + "/FluidDraw/editor/symbols.html");
  await sheet.locator("#sheet svg").first().waitFor();

  // The policy must stop a page script that tries to send data out.
  const before = faults.length;
  const sent = await sheet.evaluate(() => fetch("https://example.com/",{method:"POST",body:"x"}).then(() => "sent",() => "blocked"));
  assert.equal(sent,"blocked");
  faults.splice(before);

  assert.deepEqual(faults,[]);
  const outside = requests.filter(r => !/^(blob|data):/.test(r.url()) && (!r.url().startsWith(origin + "/") || r.method() !== "GET")).map(r => r.method() + " " + r.url());
  assert.deepEqual(outside.filter(u => u !== "POST https://example.com/"),[]);
  console.log(requests.length + " requests, all for the site's own files");
  await context.close();
});
