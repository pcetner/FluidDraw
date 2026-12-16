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

async function checkUnits(win, defaultLabel) {
  const units = win.getByLabel("Units", {exact: true});
  assert.deepEqual(await units.locator("option").allTextContents(), [defaultLabel, "US", "Metric"]);
  assert.equal(await units.locator("option:checked").textContent(), defaultLabel);
}

test("downloads selected PDF sheets and remembers the paper size", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  const drawing = JSON.parse(await readFile("examples/drain-mode.fluid.json", "utf8"));
  drawing.lines.push({id:"supply", from:{point:[-200,200],use:"supply"}, to:{point:[200,200],use:"drain"}});
  drawing.states[1].flows = {supply:"10 gpm"};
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
  await checkUnits(win, "As entered");
  await win.getByLabel("Units").selectOption({label:"Metric"});
  await win.getByLabel("Show flow arrows").check();
  const [download] = await Promise.all([page.waitForEvent("download"),win.getByRole("button", {name:"Download"}).click()]);
  assert.ok(download.suggestedFilename().endsWith(".pdf"));
  const bytes = await readFile(await download.path(), "latin1");
  assert.ok(bytes.startsWith("%PDF-1.4") && bytes.includes("/Count 2") && bytes.includes("/MediaBox [0 0 1224 792]"));
  assert.ok(bytes.includes("<" + Buffer.from("37.9 L/min").toString("hex") + "> Tj"));
  const result = page.getByRole("dialog",{name:"Export result"});
  assert.match(await result.getByRole("listitem").first().innerText(),/U\+1F9EA.*replaced/);
  await result.getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await (await open()).getByLabel("Paper size").inputValue(),"tabloid");
  await checkUnits(win, "As entered");
});

test("downloads a standalone SVG of the shown state or a selected state", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const picture = await context.newPage(), page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  const win = page.getByRole("dialog", {name:"SVG picture"});
  const state = win.getByLabel("State", {exact:true}), theme = win.getByLabel("Theme");
  const flow = win.getByLabel("Show flow arrows"), sections = win.getByLabel("Show the parts of collapsed sub-schematics");
  async function open() {
    await page.locator("#export-button").click();
    const item = page.getByRole("menuitem", {name:"SVG picture"});
    assert.equal(await item.evaluate(el => el.previousElementSibling.textContent), "PDF");
    await item.click();
  }
  async function download() {
    const [file] = await Promise.all([page.waitForEvent("download"), win.getByRole("button", {name:"Download"}).click()]);
    assert.equal(file.suggestedFilename(), "Filter skid.svg");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await picture.goto(file.url());
    assert.equal(await picture.evaluate(() => document.contentType), "image/svg+xml");
  }
  await open();
  assert.equal(await sections.count(), 0);
  assert.ok(await flow.isChecked());
  await page.keyboard.press("Escape");

  const drawing = JSON.parse(await readFile("examples/filter-skid.fluid.json", "utf8"));
  drawing.states[0].flows = {l1:"10 L/min"};
  drawing.sections = [{id:"bank", name:"Filter bank", members:["p4","p5","p6","p7","p8"], collapsed:true}];
  await page.locator("#file-input").setInputFiles({name:"skid.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(drawing))});
  await page.getByRole("tab", {name:"Filter change",exact:true}).click();
  await page.locator("#flow-button").click();
  await open();
  assert.equal(await state.inputValue(), "s2");
  assert.equal(await theme.inputValue(), "light");
  await checkUnits(win, "As entered");
  assert.equal(await flow.isChecked(), false);
  assert.equal(await sections.isChecked(), false);
  await download();
  assert.ok(await picture.evaluate(() => {
    const svg = document.documentElement;
    return svg.namespaceURI === "http://www.w3.org/2000/svg" && svg.viewBox.baseVal.width > 0 && svg.viewBox.baseVal.height > 0
      && getComputedStyle(svg.querySelector("text")).fontFamily.includes("sans-serif");
  }));
  assert.match(await picture.title(), /Filter change/);
  assert.equal(await picture.locator("rect").first().getAttribute("fill"), "#ffffff");
  assert.equal(await picture.locator('[data-part-path="p5"]').count(), 0);
  assert.ok((await picture.locator("text").allTextContents()).includes("10 L/min"));
  assert.equal(await picture.locator("svg > polygon").count(), 0);

  await open();
  await state.selectOption({label:"Default State"});
  await theme.selectOption({label:"Dark"});
  await win.getByLabel("Units").selectOption({label:"US"});
  await flow.check();
  await sections.check();
  await download();
  assert.match(await picture.title(), /Default State/);
  assert.notEqual(await picture.locator("rect").first().getAttribute("fill"), "#ffffff");
  assert.equal(await picture.locator('[data-part-path="p5"]').count(), 1);
  assert.ok((await picture.locator("text").allTextContents()).includes("2.64 gpm"));
  assert.ok(await picture.locator("svg > polygon").count() > 0);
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
  for (const [label, suffix, content, units] of [
    ["DEXPI", ".dexpi.xml", "Filter skid B / Pump"],
    ["DEXPI, older Proteus XML form", ".proteus.xml", "Filter skid B / Pump"],
    ["EPANET simulation (.inp)", ".inp", "CLOSED ; Filter skid B / Pump"],
    ["EPANET simulation (.inp)", ".inp", "UNITS LPS", "metric"],
  ]) {
    await page.locator("#export-button").click();
    await page.getByRole("menuitem", {name: label, exact: true}).click();
    const options = page.getByRole("dialog", {name: label, exact: true});
    await options.getByLabel("State", {exact: true}).selectOption({label: "Maintenance"});
    if (suffix === ".inp") {
      await checkUnits(options, "From the drawing");
      assert.ok(await options.getByRole("button", {name: "Download"}).isDisabled());
      await options.getByRole("button", {name: "Close (Esc)"}).focus();
      await page.keyboard.press("Tab");
      assert.ok(await options.getByLabel("State", {exact: true}).evaluate(el => el === document.activeElement));
      await page.keyboard.press("Tab");
      assert.ok(await options.getByLabel("Water system").evaluate(el => el === document.activeElement));
      await page.keyboard.press("ArrowDown");
      assert.equal(await options.getByLabel("Water system").inputValue(), "l1");
      if (units) await options.getByLabel("Units").selectOption(units);
    } else assert.equal(await options.getByLabel("Units").count(), 0);
    const [file] = await Promise.all([page.waitForEvent("download"), options.getByRole("button", {name: "Download"}).click()]);
    assert.ok(file.suggestedFilename().endsWith(suffix));
    const downloaded = await readFile(await file.path(), "utf8");
    assert.ok(downloaded.includes(content));
    const format = suffix === ".inp" ? "epanet" : suffix.split(".")[1];
    const report = JSON.parse(execFileSync(process.execPath, [join(root, "fluiddraw.js"), "export", "skid.fluid.json",
      "--root", root, "--format", format, "--state", "Maintenance", ...(format === "epanet" ? ["--system", "l1"] : []),
      ...(units ? ["--units", units] : [])],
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

