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

const port = (part,port) => ({part,port});
const file = {format:"fluiddraw",version:1,
  parts:[{id:"t",type:"tank",at:[0,0]},{id:"v",type:"ball-valve",at:[160,0]},{id:"w",type:"ball-valve",at:[160,160]}],
  lines:[{id:"a",from:port("t","right"),to:port("v","a"),fluid:"water"},{id:"b",from:port("v","b"),to:{point:[300,0],use:"drain"},fluid:"water"},
    {id:"c",from:port("w","b"),to:{point:[300,160]}}],
  states:[{id:"s1",name:"Default State",set:{v:"closed"}},{id:"s2",name:"Drain",set:{v:"open"}}]};

async function open(t, width = 1440, reducedMotion = "no-preference") {
  const page = await browser.newPage({viewport:{width,height:800},reducedMotion}), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"flow.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 3);
  return page;
}
const pressed = (page, on) => page.locator(`#flow-button[aria-pressed=${on}]`).waitFor();
const counts = page => page.evaluate(() => ["flow-arrow","flow-beads"].map(c => document.querySelectorAll("." + c).length));

test("the Flow button shows the pipes that carry flow in the open state", async t => {
  const page = await open(t), button = page.getByRole("button",{name:"Flow",exact:true});
  const gray = () => page.locator("#lines .line").evaluateAll(l => l.map(n => n.style.getPropertyValue("--wire") === "var(--control)"));
  // The flow is on from the start. Without any flow, no pipe is faint.
  await pressed(page,true);
  assert.deepEqual(await counts(page),[0,0]);
  assert.deepEqual(await gray(),[false,false,false]);
  await button.click();
  await pressed(page,false);
  await button.click();
  await page.getByText("No pipe has flow in this state.",{exact:true}).waitFor();
  await page.getByRole("tab",{name:"Drain",exact:true}).click();
  await page.locator(".flow-arrow").first().waitFor();
  const [arrows,beads] = await counts(page);
  assert.ok(arrows >= 2);
  assert.equal(beads,2);
  // The message was about the other state.
  assert.equal(await page.getByText("No pipe has flow in this state.").count(),0);
  // The beads move along the pipe.
  const offset = () => page.locator(".flow-beads").first().evaluate(n => parseFloat(getComputedStyle(n).strokeDashoffset));
  const first = await offset();
  await page.waitForTimeout(150);
  assert.notEqual(await offset(),first);
  assert.deepEqual(await gray(),[false,false,true]);
  assert.equal(await page.locator("#lines .line").last().evaluate(n=>getComputedStyle(n).strokeWidth),"1.5px");
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.locator(".differ-label").waitFor();
  assert.deepEqual(await counts(page),[0,0]);
  await page.keyboard.press("Escape");
  await page.reload();
  await page.waitForFunction(() => window.fluiddraw?.document().parts.length === 3);
  await pressed(page,true);
  await page.locator("#canvas").focus();
  await page.keyboard.press("w");
  await pressed(page,false);
  // The browser keeps the choice.
  await page.reload();
  await page.waitForFunction(() => window.fluiddraw?.document().parts.length === 3);
  await pressed(page,false);
  assert.deepEqual(await counts(page),[0,0]);
});

test("without motion the arrows stay and the beads go away", async t => {
  const page = await open(t,1440,"reduce");
  await page.getByRole("tab",{name:"Drain",exact:true}).click();
  await page.locator(".flow-arrow").first().waitFor();
  assert.equal(await page.locator(".flow-beads").first().isVisible(),false);
});

for (const width of [600,800,1024,1440]) test(`the Flow button is clear of the other bars at ${width} px`, async t => {
  const page = await open(t,width);
  const [view,states] = await Promise.all(["#view","#states"].map(s => page.locator(s).boundingBox()));
  assert.ok(view.x >= 0 && view.x + view.width <= width);
  assert.ok(states.x + states.width <= view.x || states.y + states.height <= view.y, JSON.stringify({view,states}));
});
