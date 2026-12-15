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

const file = {format:"fluiddraw",version:1,parts:[{id:"v",type:"ball-valve",at:[200,0]}],
  lines:[{id:"a",from:{point:[0,0],use:"supply"},to:{part:"v",port:"a"}},
    {id:"b",from:{part:"v",port:"b"},to:{point:[400,0],use:"drain"}},
    {id:"other",from:{point:[0,120],use:"supply"},to:{point:[400,120],use:"drain"}}],
  states:[{id:"s1",name:"Default State",set:{v:"open"}},{id:"s2",name:"Wash",set:{}},
    {id:"s3",name:"Off",set:{v:"closed"}}]};

test("a pipe's label, inherited rate and bead speed follow the open state",async t => {
  const page = await browser.newPage({viewport:{width:1440,height:800},reducedMotion:"no-preference"}), errors = [];
  page.on("pageerror",e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"rates.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().lines[0]?.id === "a");
  const select = async x => page.mouse.click(...await page.evaluate(x => window.fluiddraw.toScreen([x,0]),x));
  const state = name => page.getByRole("tab",{name,exact:true}).click();
  const field = name => page.getByRole("textbox",{name:"Flow rate in "+name,exact:true});
  const enter = async (name,text) => {
    await field(name).fill(text);
    await field(name).press("Enter");
  };
  const shown = text => page.locator(".flow-rate-label").filter({hasText:text}).waitFor();
  const durations = () => page.locator(".flow-beads").evaluateAll(nodes => nodes.map(n => parseFloat(getComputedStyle(n).animationDuration)));
  await select(90);
  for (const text of ["-4","0"]) {
    await enter("Default State",text);
    await page.getByText("Use a flow rate greater than zero.",{exact:true}).waitFor();
  }
  await enter("Default State","5 gpm");
  await shown("5 gpm");
  assert.equal(await page.locator(".flow-beads").count(),0);
  await state("Wash");
  await page.getByText("Same as Default State",{exact:true}).waitFor();
  assert.equal(await field("Wash").inputValue(),"5");
  await enter("Wash","20");
  await shown("20 gpm");
  await page.getByRole("button",{name:"Flow",exact:true}).click();
  await page.locator(".flow-beads").first().waitFor({state:"attached"});
  assert.equal(await page.locator(".flow-beads").first().evaluate(n => n.getAnimations().length),1);
  assert.deepEqual(await durations(),[.6,.6,1.2]);
  const first = await page.locator(".flow-beads").first().elementHandle();
  const delay = await first.evaluate(n => parseFloat(n.style.getPropertyValue("--flow-time")));
  assert.ok(delay <= 0 && delay > -600);
  await select(300);
  await page.getByText("Calculated from the other pipes: 20 gpm.",{exact:true}).waitFor();
  assert.equal(await page.locator(".flow-rate-label").count(),1);
  assert.equal(await first.evaluate(n => n.isConnected),true);
  await state("Default State");
  await shown("5 gpm");
  const times = await durations();
  assert.equal(times.length,3);
  assert.equal(times[2],1.2);
  for (const time of times.slice(0,2)) assert.ok(Math.abs(time-1.2/(.3+1.7/4)) < .0001);
  await state("Off");
  await page.locator(".flow-rate-label").waitFor({state:"detached"});
  assert.deepEqual(await durations(),[1.2]);
  await state("Wash");
  await select(90);
  await page.getByRole("button",{name:"Remove flow rate"}).click();
  await shown("5 gpm");
  await page.getByText("Same as Default State",{exact:true}).waitFor();
  await page.getByRole("combobox",{name:"Unit for flow rate in wash",exact:true}).selectOption("L/min");
  await shown("5 L/min");
  await page.getByRole("button",{name:"Convert 5 gpm to",exact:false}).click();
  await page.waitForFunction(() => window.fluiddraw.states()[1].flows.a.endsWith(" L/min") && window.fluiddraw.states()[1].flows.a !== "5 L/min");
});
