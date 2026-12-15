import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { build, createServer } from "vite";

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

test("downloads selected PDF sheets and remembers the paper size", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  const drawing = JSON.parse(await readFile("examples/drain-mode.fluid.json", "utf8"));
  drawing.title += " 🧪";
  await page.locator("#file-input").setInputFiles({name:"drain-mode.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(drawing))});
  await page.waitForFunction(title => document.querySelector("#title").value === title,drawing.title);
  async function open() {
    await page.locator("#export-button").click();
    await page.getByRole("menuitem", {name:"PDF",exact:true}).click();
    return page.getByRole("dialog", {name:"PDF",exact:true});
  }
  const win = await open();
  const first = win.getByLabel("Default State"), drain = win.getByLabel("Drain mode");
  assert.ok(await first.isChecked() && await drain.isChecked());
  await first.uncheck();
  await drain.uncheck();
  assert.ok(await win.getByRole("button", {name:"Download"}).isDisabled());
  await drain.check();
  await win.getByLabel("Paper size").selectOption("tabloid");
  await win.getByLabel("Show flow arrows").check();
  const [download] = await Promise.all([page.waitForEvent("download"),win.getByRole("button", {name:"Download"}).click()]);
  assert.ok(download.suggestedFilename().endsWith(".pdf"));
  const bytes = await readFile(await download.path(), "latin1");
  assert.ok(bytes.startsWith("%PDF-1.4") && bytes.includes("/Count 2") && bytes.includes("/MediaBox [0 0 1224 792]"));
  const result = page.getByRole("dialog",{name:"Export result"});
  assert.match(await result.getByRole("listitem").first().innerText(),/U\+1F9EA.*replaced/);
  await result.getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await (await open()).getByLabel("Paper size").inputValue(),"tabloid");
});

test("downloads all three formats, chooses a system and a state, and copies the result", async t => {
  const context = await browser.newContext({permissions: ["clipboard-read", "clipboard-write"], viewport: {width: 1100, height: 800}});
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const source = JSON.parse(await readFile("examples/water-system-with-skid.fluid.json", "utf8"));
  source.lines.push({id: "separate", from: {point: [0, 400]}, to: {point: [100, 400]}, fluid: "water"});
  const root = await mkdtemp(join(tmpdir(), "fluiddraw-exchange-browser-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  await build({configFile: resolve("vite.tool.config.ts"), build: {outDir: root}, logLevel: "error"});
  await writeFile(join(root, "skid.fluid.json"), JSON.stringify(source));
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name: "skid.fluid.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(source))});
  await page.waitForFunction(() => window.fluiddraw.document().lines.some(l => l.id === "separate"));
  for (const [label, suffix, content] of [
    ["DEXPI", ".dexpi.xml", "Filter skid B / Pump"],
    ["DEXPI, older Proteus XML form", ".proteus.xml", "Filter skid B / Pump"],
    ["EPANET simulation (.inp)", ".inp", "CLOSED ; Filter skid B / Pump"],
  ]) {
    await page.locator("#export-button").click();
    await page.getByRole("menuitem", {name: label, exact: true}).click();
    const options = page.getByRole("dialog", {name: label, exact: true});
    await options.getByLabel("State", {exact: true}).selectOption({label: "Maintenance"});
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
    const downloaded = await readFile(await file.path(), "utf8");
    assert.ok(downloaded.includes(content));
    const format = suffix === ".inp" ? "epanet" : suffix.split(".")[1];
    const report = JSON.parse(execFileSync(process.execPath, [join(root, "fluiddraw.js"), "export", "skid.fluid.json",
      "--root", root, "--format", format, "--state", "Maintenance", ...(format === "epanet" ? ["--system", "l1"] : [])],
      {encoding: "utf8", maxBuffer: 8 * 1024 * 1024}));
    const model = text => text.replace(/urn:fluiddraw:[0-9a-f]{32}/, "urn:fluiddraw:test")
      .replace(/<DateTime>[^<]*<\/DateTime>/, "<DateTime/>").replace(/Date="[^"]*" Time="[^"]*"/, "");
    assert.equal(model(downloaded), model(report.text));
    const result = page.getByRole("dialog", {name: "Export result"});
    const lines = await result.getByRole("listitem").allTextContents();
    assert.deepEqual(lines, report.notes);
    assert.ok(lines.some(l => l.includes("Maintenance")));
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

