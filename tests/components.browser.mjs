import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {mkdir} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {createServer} from "vite";

let server, browser;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => {await browser?.close(); await server?.close();});

async function drawing(t, type, settings = {}, height = 900) {
  const page = await browser.newPage({viewport:{width:1440,height}});
  t.after(() => page.close());
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors,[]));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  const file = {format:"fluiddraw",version:1,parts:[{id:"part",type,at:[0,0],...settings}]};
  await page.locator("#file-input").setInputFiles({name:"equipment.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts[0]?.id === "part");
  await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])));
  await page.locator("#side").waitFor();
  return page;
}

const value = (page,label) => page.getByRole("textbox",{name:label+", value 1",exact:true});
const row = (page,key) => page.locator('[data-key="value '+key+'"]');
const stored = (page,key,expected) => page.waitForFunction(([key,expected]) =>
  window.fluiddraw.document().parts[0][key]?.[0]?.value === expected,[key,expected]);

test("Enter pump flow, convert units, and undo the conversion", async t => {
  const page = await drawing(t,"pump");
  await row(page,"ratedFlow").click();
  const number = value(page,"Rated flow");
  await number.fill("10"); await number.press("Enter");
  await stored(page,"ratedFlow","10 gpm");
  await page.getByRole("combobox",{name:"Unit for rated flow, value 1"}).selectOption("L/min");
  await page.getByRole("button",{name:"Convert 10 gpm to 37.9 L/min"}).click();
  await stored(page,"ratedFlow","37.9 L/min");
  await number.press("Escape"); await page.keyboard.press("Control+z");
  await stored(page,"ratedFlow","10 L/min");
});

test("Enter both limits of a gauge range and a filter rating", async t => {
  const gauge = await drawing(t,"pressure-gauge");
  await row(gauge,"pressureRange").click();
  await gauge.getByRole("textbox",{name:"Range, value 1 from"}).fill("0");
  const upper = gauge.getByRole("textbox",{name:"Range, value 1 to"});
  await upper.fill("160"); await upper.press("Enter");
  await stored(gauge,"pressureRange","0 to 160 psig");
  const filter = await drawing(t,"filter");
  await row(filter,"filterRating").click();
  await value(filter,"Filter rating").fill("5");
  await value(filter,"Filter rating").press("Enter");
  await stored(filter,"filterRating","5 µm");
});

test("Edit and remove a retired size from an old pump", async t => {
  const page = await drawing(t,"pump",{size:{value:"2 in",marks:["design"]}});
  await row(page,"size").click();
  await value(page,"Size").fill("3"); await value(page,"Size").press("Enter");
  await stored(page,"size","3 in");
  await page.getByRole("button",{name:"Remove size value 1"}).click();
  await row(page,"size").waitFor({state:"detached"});
  await stored(page,"size",undefined);
  await page.keyboard.press("Control+z");
  await stored(page,"size","3 in");
  await row(page,"size").waitFor();
});

test("Find parts by supplier phrases", async t => {
  const page = await drawing(t,"pump");
  for (const [query,name] of [["pump centrifugal","pump"],["AIR-operated diaphragm","aodd pump"],["dial gage","pressure gauge"],
    ["cartridge housing","filter"],["groove and cam","quick-disconnect coupling"]]) {
    await page.locator("#library-search").fill(query);
    await page.locator("#tiles .tile").filter({hasText:new RegExp("^"+name+"$","i")}).waitFor();
  }
});

for (const [type,settings,key] of [
  ["pump",{ratedFlow:"30 gpm",ratedHead:"50 ft"},"ratedFlow"],
  ["pressure-gauge",{pressureRange:"0 to 160 psig"},"pressureRange"],
  ["filter",{filterRating:"5 µm"},"filterRating"],
  ["automated-ball-valve",{normal:"closed"}], ["reducer",{largeEndSize:"2 in",smallEndSize:"1 in"}],
  ["tank",{tank:{width:6,height:8,use:"holds-water",shape:"vertical",ports:[],capacity:"500 gal",showCapacity:true}}],
]) test("Inspect the "+type+" panel in both themes",async t => {
  const page = await drawing(t,type,settings,type === "tank" ? 1320 : 900);
  if (key) await row(page,key).click();
  const side = page.locator("#side"), dir = process.env.FLUIDDRAW_REVIEW_DIR;
  for (const theme of ["dark","light"]) {
    if (theme === "light") {
      await page.locator("#brand").click();
      await page.getByRole("menuitem",{name:"Light theme"}).click();
      if (key && await row(page,key).getAttribute("aria-expanded") === "false") await row(page,key).click();
    }
    assert.ok(await side.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (dir) {
      await mkdir(dir,{recursive:true});
      await page.mouse.move(0,0);
      await side.screenshot({path:join(dir,type+"-"+theme+".png"),animations:"disabled"});
    }
  }
});
