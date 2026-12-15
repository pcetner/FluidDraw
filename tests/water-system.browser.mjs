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
  async function sheet(t,parts,lines=[],extra={}) {
    const context = await browser.newContext({viewport:{width,height}});
    t.after(() => context.close());
    const page = await context.newPage(), errors = [];
    page.on("pageerror",error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors,[]));
    page.setDefaultTimeout(6000);
    await open(page);
    await page.locator("#file-input").setInputFiles({name:"review.fluid.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,title:"Water system review",parts,lines,...extra}))});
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

  if (width === 1440) {
    test("Find the regulator, drop it into a water pipe, slide it and heal the pipe", async t => {
      const pipe = {id:"main",from:{part:"left",port:"in"},to:{part:"right",port:"in"},fluid:"water"};
      const {page,drag} = await sheet(t,[
        {id:"left",type:"pipe-cap",at:[-180,0],angle:180},{id:"right",type:"pipe-cap",at:[180,0]}],[pipe]);
      const tile = page.getByRole("group",{name:"Valves"}).getByRole("button",{name:"Add a pressure reducing valve"});
      for (const query of ["PRV","pressure regulator","regulator","reducing"]) {
        await page.locator("#library-search").fill(query);
        await tile.waitFor();
      }
      const start = await tile.boundingBox();
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
      await page.mouse.down();
      await page.mouse.move(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{steps:12});
      await page.mouse.up();
      const drawing = () => page.evaluate(() => window.fluiddraw.document());
      const placed = await drawing(), valve = placed.parts.find(p => p.type === "pressure-reducing-valve");
      assert.deepEqual(placed.lines.map(l => [l.from,l.to]),[
        [pipe.from,{part:valve.id,port:"in"}],[{part:valve.id,port:"out"},pipe.to]]);
      await drag([0,0],[50,0]);
      assert.deepEqual((await drawing()).parts.find(p => p.id === valve.id).at,[50,0]);
      await page.keyboard.press("Delete");
      const {lines} = await drawing();
      assert.deepEqual(lines.map(l => [l.id,l.from,l.to,l.fluid]),[["main",pipe.from,pipe.to,"water"]]);
    });

    test("Drop a reverse osmosis tile on a pipe, slide it and delete it", async t => {
      const pipe = {id:"main",from:{part:"left",port:"in"},to:{part:"right",port:"in"},fluid:"water"};
      const {page,drag,side} = await sheet(t,[
        {id:"left",type:"pipe-cap",at:[-180,0],angle:180},{id:"right",type:"pipe-cap",at:[180,0]}],[pipe]);
      const tile = page.getByRole("group",{name:"Treatment"}).getByRole("button",{name:"Add a reverse osmosis unit"});
      for (const query of ["RO","reverse osmosis","membrane"]) {
        await page.locator("#library-search").fill(query);
        await tile.waitFor();
      }
      assert.equal(await tile.locator("svg text").textContent(),"RO");
      assert.equal(await tile.locator("svg polygon, svg polyline").count(),2);
      const start = await tile.boundingBox();
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
      await page.mouse.down();
      await page.mouse.move(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{steps:12});
      await page.mouse.up();
      await side.getByText(/Feed enters through RO in/).waitFor();
      const drawing = () => page.evaluate(() => window.fluiddraw.document());
      const unit = (await drawing()).parts.find(p => p.type === "reverse-osmosis-unit");
      assert.deepEqual((await drawing()).lines.map(l => [l.from,l.to]),[
        [pipe.from,{part:unit.id,port:"RO in"}],[{part:unit.id,port:"RO out"},pipe.to]]);
      await drag([0,0],[50,0]);
      assert.deepEqual((await drawing()).parts.find(p => p.id === unit.id).at,[50,0]);
      await page.keyboard.press("Delete");
      const healed = (await drawing()).lines;
      assert.equal(healed.length,1);
      assert.deepEqual([healed[0].id,healed[0].from,healed[0].to,healed[0].fluid],["main",pipe.from,pipe.to,"water"]);
      await page.keyboard.press("Control+z");
      await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([50,0])));
      await page.keyboard.press("]");
      await side.getByRole("button",{name:/Mirror the part/}).click();
      await page.waitForFunction(() => window.fluiddraw.document().parts.some(p => p.angle === 90 && p.mirrored));
      const letters = page.locator("#parts .selected text");
      const upright = await letters.evaluate(node => {
        const {a,b,c,d} = node.getScreenCTM();
        return a > 0 && d > 0 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6;
      });
      assert.ok(upright,"RO must read upright after a turn and mirror.");
    });

    test("Select and move equipment, start a pipe and box-select inside the Skid frame", async t => {
      const {page,click,drag} = await sheet(t,[{id:"pump",type:"pump",at:[0,0]},
        {id:"valve",type:"ball-valve",at:[120,0]}],[],{drawingNotes:[
          {id:"Skid",kind:"rectangle",layer:"front",at:[-100,-90],width:320,height:220}]});
      const selected = () => page.evaluate(() => window.fluiddraw.selection().sort());
      const before = await page.evaluate(() => window.fluiddraw.view());
      await drag([-70,75],[-55,85]);
      assert.notDeepEqual(await page.evaluate(() => window.fluiddraw.view()),before);
      assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().notes[0].at),[-100,-90]);
      await click([0,0]);
      assert.deepEqual(await selected(),["pump"]);
      await drag([0,0],[0,40]);
      assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().parts[0].at),[0,40]);
      await page.keyboard.press("Escape");
      await page.keyboard.down("Shift");
      try { await drag([-40,-40],[150,70]); } finally { await page.keyboard.up("Shift"); }
      assert.deepEqual(await selected(),["pump","valve"]);
      await page.keyboard.press("Escape");
      await drag([20,40],[100,0]);
      const line = await page.evaluate(() => window.fluiddraw.document().lines[0]);
      assert.deepEqual([line.from,line.to],[{part:"pump",port:"out"},{part:"valve",port:"a"}]);
    });

    test("Resize and mirror the tank at its dragged position", async t => {
      const {page,side,click,drag} = await sheet(t,[tank]);
      await click([0,0]);
      const field = side.getByLabel("Width in grid steps",{exact:true});
      await field.waitFor();
      await drag([10,-10],[110,90]);
      const position = () => page.evaluate(() => window.fluiddraw.document().parts[0].at);
      assert.deepEqual(await position(),[100,100]);
      await field.fill("8");
      await field.press("Enter");
      await page.waitForFunction(() => window.fluiddraw.document().parts[0].tank.width === 8);
      // The left edge stays at 70. The extra 20 units move the center right by 10.
      assert.deepEqual(await position(),[110,100]);
      await drag([110,100],[140,90]);
      await side.getByRole("button",{name:/Mirror the part/}).click();
      await page.waitForFunction(() => window.fluiddraw.document().parts[0].mirrored);
      assert.deepEqual(await position(),[140,90]);
    });

    for (const id of ["reducer","my-reducer"]) test("Reopen a stored drawing with an own Reducer tile for "+id, async t => {
      const own = {id,name:"Reducer",group:"own",letters:"CR",bounds:{x0:-30,y0:-20,x1:30,y1:20},
        ports:[{name:"A",at:[-30,0],direction:[-1,0]}],shapes:[{kind:"circle",centre:[0,0],radius:8,fill:"none"}]};
      const {page} = await sheet(t,[{id:"r",type:id,at:[0,0]}],[],{library:{types:[own]}});
      const tile = page.getByRole("button",{name:"Add a reducer (own)",exact:true});
      await tile.waitFor();
      assert.equal(await tile.locator("circle[r='8']").count(),1);
      assert.equal(await page.getByRole("button",{name:"Add a reducer",exact:true}).count(),id === "reducer" ? 0 : 1);
      await page.reload();
      await tile.waitFor();
      assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().library.types[0].ports),own.ports);
    });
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
    const midpoint = await page.locator("#lines polyline.line").evaluate(node => {
      const point = node.getPointAtLength(node.getTotalLength()/2);
      return [point.x,point.y];
    });
    await click(midpoint);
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
    const trigger = side.getByRole("button",{name:"Choose fill color",exact:true});
    await trigger.click();
    await field("Fill color").fill("#3978af");
    await page.keyboard.press("Enter");
    await focused(trigger);
    assert.equal(await page.evaluate(() => window.fluiddraw.document().notes[0].fill),"#3978af");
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
    await drag([30,0],[30,30]);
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
