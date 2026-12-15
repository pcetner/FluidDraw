import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server, url;
async function open(page) {
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
}
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL});
  const page = await browser.newPage();
  try { await open(page); } finally { await page.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

const tank = {id:"tank",type:"tank",at:[0,0]};
for (const [width,height] of [[800,600],[1440,900]]) {
  async function sheet(t,parts,lines=[]) {
    const context = await browser.newContext({viewport:{width,height}});
    t.after(() => context.close());
    const page = await context.newPage(), errors = [];
    page.on("pageerror",error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors,[]));
    page.setDefaultTimeout(6000);
    await open(page);
    await page.locator("#file-input").setInputFiles({name:"review.fluid.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,title:"Water system review",parts,lines}))});
    await page.waitForFunction(() => window.fluiddraw.document().parts.length > 0);
    const screen = point => page.evaluate(p => window.fluiddraw.toScreen(p),point);
    const click = async p => page.mouse.click(...await screen(p));
    const drag = async (a,b) => {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const from = await screen(a), to = await screen(b);
      const target = await page.evaluate(([x,y]) => document.elementFromPoint(x,y)?.closest("#canvas")?.id,from);
      assert.equal(target,"canvas","Drag start "+a+" at "+from+" must be on the canvas.");
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to,{steps:8});
      await page.mouse.up();
    };
    const shot = async name => {
      const dir = process.env.FLUIDDRAW_REVIEW_DIR;
      if (!dir) return;
      await mkdir(dir,{recursive:true});
      await page.screenshot({path:join(dir,name+"-"+width+".png")});
    };
    return {page,click,drag,shot,side:page.locator("#side")};
  }

  test("Tab through tank, line and note properties at "+width+" by "+height,async t => {
    const {page,side,click} = await sheet(t,[tank],[
      {id:"feed",from:{part:"tank",port:"right"},to:{point:[100,20]}}]);
    const field = name => side.getByLabel(name,{exact:true});
    const focused = async control => {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.equal(await control.evaluate(el => el === document.activeElement),true);
    };
    const type = async value => {
      await page.keyboard.press("Control+a");
      await page.keyboard.type(value);
    };
    await click([0,0]);
    await field("Width in grid steps").click();
    await type("4");
    await page.keyboard.press("Tab");
    await focused(field("Height in grid steps"));
    const fileActions = [];
    page.on("filechooser",() => fileActions.push("open"));
    page.on("download",() => fileActions.push("save"));
    await page.keyboard.press("Control+o");
    await page.keyboard.press("Control+s");
    await type("5");
    assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["tank"]);
    await page.keyboard.press("Tab");
    await focused(field("Shape"));
    assert.deepEqual(fileActions,[]);
    assert.deepEqual(await page.evaluate(() => {
      const {width,height} = window.fluiddraw.document().parts[0].tank;
      return [width,height];
    }),[4,5]);

    await side.getByRole("button",{name:"Close (Esc)"}).click();
    await side.waitFor({state:"hidden"});
    await click([80,20]);
    assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["feed"]);
    await side.locator('[data-key="value size"]').click();
    await focused(side.getByRole("textbox",{name:"Size, value 1",exact:true}));
    await type("2");
    await page.keyboard.press("Tab");
    await focused(field("Unit for size, value 1"));
    await page.keyboard.press("Tab");
    await focused(side.getByRole("checkbox",{name:"Design",exact:true}));
    // Walk out of the value editor to commit the row by Tab.
    for (const control of [
      side.getByRole("checkbox",{name:"Measured",exact:true}),
      side.getByRole("checkbox",{name:"Approximate",exact:true}),
      side.getByRole("button",{name:"Remove size value 1"}),
      side.getByRole("button",{name:"Add second value"}),
      side.locator('[data-key="value material"]'),
    ]) {
      await page.keyboard.press("Tab");
      await focused(control);
    }
    const size = await page.evaluate(() => window.fluiddraw.document().lines[0].size[0].value);
    assert.match(size,/^2(?: |$)/);

    await page.getByRole("button",{name:"Text box",exact:true}).click();
    await click([-60,-50]);
    await field("Text").fill("Tank note");
    await page.keyboard.press("Tab");
    await focused(field("Text size"));
    await type("16");
    await page.keyboard.press("Tab");
    await focused(field("Width"));
    await page.keyboard.press("Shift+Tab");
    await focused(field("Text size"));
    assert.deepEqual(await page.evaluate(() => {
      const {text,textSize} = window.fluiddraw.document().notes[0];
      return [text,textSize];
    }),["Tank note",16]);
    const color = field("Fill color");
    await color.fill("#3978af");
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Enter");
    await focused(color);
    assert.deepEqual(await color.evaluate(el => [el.selectionStart,el.selectionEnd,el.selectionDirection]),[5,7,"backward"]);
    await field("Text").fill("Updated note");
    await side.getByRole("button",{name:"Copy note"}).click({delay:100});
    assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().notes.map(n => n.text)),
      ["Updated note","Updated note"]);
  });

  test("Add, drag and resize a tank port at "+width+" by "+height,async t => {
    const {page,click,drag,side,shot} = await sheet(t,[tank],[
      {id:"feed",from:{part:"tank",port:"right"},to:{point:[100,20]}}]);
    await click([0,0]);
    await side.getByRole("button",{name:"Add a port",exact:true}).click();
    const dot = page.locator('#marks [data-port="port 1"]');
    await dot.waitFor({state:"attached"});
    const start = await dot.evaluate(n => ["cx","cy"].map(k => Number(n.getAttribute(k))));
    await drag(start,[20,40]);
    await page.waitForFunction(() => window.fluiddraw.document().parts[0].tank.ports.some(p => p.name === "port 1" && p.side === "bottom" && p.place === 2));
    await drag([30,20],[30,30]);
    const field = side.getByLabel("Height in grid steps",{exact:true});
    await field.fill("4");
    await field.press("Enter");
    await page.waitForFunction(() => window.fluiddraw.document().parts[0].tank.height === 4);
    const doc = await page.evaluate(() => window.fluiddraw.document());
    assert.equal(doc.parts[0].tank.ports.find(p => p.name === "right").place,2);
    assert.deepEqual(doc.lines[0].from,{part:"tank",port:"right"});
    await side.getByLabel("Use",{exact:true}).selectOption("washed");
    await side.getByText("This tank ends a fluid path. It has no standing water.").waitFor();
    await shot("tank");
  });

  test("Edit, move, resize and send a note behind a tank at "+width+" by "+height,async t => {
    const {page,click,drag,side,shot} = await sheet(t,[tank]);
    await page.getByRole("button",{name:"Text box",exact:true}).click();
    await click([-60,-50]);
    const text = side.getByLabel("Text",{exact:true});
    await text.fill("Skid A");
    await text.press("Tab");
    await page.waitForFunction(() => window.fluiddraw.document().notes?.[0].text === "Skid A");
    await drag([-45,-35],[-25,-15]);
    await page.waitForFunction(() => window.fluiddraw.document().notes[0].at[0] === -40);
    await drag([60,20],[70,30]);
    assert.equal(await page.evaluate(() => window.fluiddraw.document().notes[0].width),110);
    await side.getByRole("button",{name:"Send to back"}).click();
    await page.locator("#lines [data-note-id]").waitFor({state:"attached"});
    await click([0,0]);
    await side.getByRole("button",{name:"Add a port",exact:true}).waitFor();
    await shot("note-behind-tank");
    const exposed = await page.evaluate(() => window.fluiddraw.toScreen([-32,-23]));
    await page.mouse.dblclick(...exposed);
    await page.waitForFunction(() => document.activeElement?.id === "note-text");
    await side.getByRole("button",{name:"Copy note",exact:true}).click();
    await page.waitForFunction(() => window.fluiddraw.document().notes.length === 2);
    await page.keyboard.press("Delete");
    await page.waitForFunction(() => window.fluiddraw.document().notes.length === 1);
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => window.fluiddraw.document().notes.length === 2);
  });

  test("Jump between off-page connectors and disconnect a coupling at "+width+" by "+height,async t => {
    const connector = x => ({type:"off-page-connector",at:[x,0],connectorName:"To skid B"});
    const {page,side,click,shot} = await sheet(t,[{id:"a",...connector(-100)},{id:"b",...connector(100)},
      {id:"c",...connector(-100),at:[-100,90]},{id:"qd",type:"qd-coupling",at:[100,70]}]);
    await click([-100,0]);
    await side.getByRole("button",{name:"Go to partner",exact:true}).click();
    await page.waitForFunction(() => window.fluiddraw.selection()[0] === "b");
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const frame = await page.evaluate(() => {
      const bounds = document.querySelector("#parts .selected").getBoundingClientRect();
      const left = document.querySelector("#library").getBoundingClientRect().right;
      const right = document.querySelector("#side").getBoundingClientRect().left;
      return {middle:(bounds.left + bounds.right)/2,left,right};
    });
    assert.ok(Math.abs(frame.middle-(frame.left+frame.right)/2) < 12,"The partner must center between the panels. " + JSON.stringify(frame));
    await side.getByRole("button",{name:"Go to partner",exact:true}).click();
    await page.waitForFunction(() => window.fluiddraw.selection()[0] === "c");
    const third = await page.evaluate(() => window.fluiddraw.toScreen([-100,90]));
    await page.mouse.dblclick(...third);
    await page.waitForFunction(() => window.fluiddraw.selection()[0] === "a");
    await side.getByRole("button",{name:"Go to partner",exact:true}).click();
    await page.waitForFunction(() => window.fluiddraw.selection()[0] === "b");
    await click([100,70]);
    await side.getByRole("button",{name:"Disconnected",exact:true}).click();
    await page.waitForFunction(() => window.fluiddraw.states()[0].set.qd === "disconnected");
    await page.locator("#parts .part.role-stop").waitFor({state:"attached"});
    await shot("disconnected-coupling");
  });
}
