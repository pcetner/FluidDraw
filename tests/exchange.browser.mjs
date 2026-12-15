import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server, url;
before(async () => {
  server = await createServer({server: {host: "127.0.0.1", port: 0}, logLevel: "error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel: process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const page = await browser.newPage();
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
    await page.locator("#export-button").click();
    await page.getByRole("menuitem", {name: "DEXPI", exact: true}).click();
    await page.getByRole("dialog", {name: "DEXPI", exact: true}).waitFor();
  } finally { await page.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

test("downloads all three formats, chooses a system and a state, and copies the result", async t => {
  const context = await browser.newContext({permissions: ["clipboard-read", "clipboard-write"], viewport: {width: 1100, height: 800}});
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const source = JSON.parse(await readFile("examples/filter-skid.fluid.json", "utf8"));
  source.lines.push({id: "separate", from: {point: [0, 400]}, to: {point: [100, 400]}, fluid: "water"});
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name: "skid.fluid.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(source))});
  await page.waitForFunction(() => window.fluiddraw.document().lines.some(l => l.id === "separate"));
  for (const [label, suffix, content] of [
    ["DEXPI", ".dexpi.xml", 'type="Core/EngineeringModel"'],
    ["DEXPI, older Proteus XML form", ".proteus.xml", 'SchemaVersion="4.2"'],
    ["EPANET simulation (.inp)", ".inp", "CLOSED ; Pump"],
  ]) {
    await page.locator("#export-button").click();
    await page.getByRole("menuitem", {name: label, exact: true}).click();
    const options = page.getByRole("dialog", {name: label, exact: true});
    await options.getByLabel("State", {exact: true}).selectOption({label: "Shutdown"});
    if (suffix === ".inp") {
      assert.ok(await options.getByRole("button", {name: "Download"}).isDisabled());
      await options.getByRole("button", {name: "Close (Esc)"}).focus();
      await page.keyboard.press("Tab");
      assert.ok(await options.getByLabel("State", {exact: true}).evaluate(el => el === document.activeElement));
      await page.keyboard.press("Tab");
      assert.ok(await options.getByLabel("Water system").evaluate(el => el === document.activeElement));
      await page.keyboard.press("ArrowDown");
      assert.equal(await options.getByLabel("Water system").inputValue(), "l1");
    }
    const [file] = await Promise.all([page.waitForEvent("download"), options.getByRole("button", {name: "Download"}).click()]);
    assert.ok(file.suggestedFilename().endsWith(suffix));
    assert.ok((await readFile(await file.path(), "utf8")).includes(content));
    const result = page.getByRole("dialog", {name: "Export result"});
    const lines = await result.getByRole("listitem").allTextContents();
    assert.ok(lines.some(l => l.includes("Shutdown")));
    await result.getByRole("button", {name: "Copy the list"}).click();
    await result.getByRole("button", {name: "Copied"}).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.deepEqual(copied.split(/\r?\n/), lines);
    if (process.env.FLUIDDRAW_REVIEW_DIR) {
      await mkdir(process.env.FLUIDDRAW_REVIEW_DIR, {recursive: true});
      await page.screenshot({path: join(process.env.FLUIDDRAW_REVIEW_DIR, "export" + suffix + ".png")});
    }
    await result.getByRole("button", {name: "Close", exact: true}).click();
  }
  assert.deepEqual(errors, []);
});

