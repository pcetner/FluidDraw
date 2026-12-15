import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { settledView } from "./settled.mjs";

let browser, server, url;
async function open(page) {
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
}
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const page = await browser.newPage();
  try { await open(page); } finally { await page.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

const tank = {id:"tank",type:"tank",at:[0,0]};
async function detailShot(page,name,box,padding) {
  const dir = process.env.FLUIDDRAW_REVIEW_DIR;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  const {width,height} = page.viewportSize();
  const x = Math.max(0,box.x-padding), y = Math.max(0,box.y-padding);
  await page.screenshot({path:join(dir,name+".png"),clip:{x,y,
    width:Math.min(width,box.x+box.width+padding)-x,height:Math.min(height,box.y+box.height+padding)-y}});
}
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
      await page.locator("#toast").waitFor({state:"hidden",timeout:12000});
      await page.mouse.move(0,0);
      await page.screenshot({path:join(dir,name+"-"+width+".png"),animations:"disabled"});
    };
    return {page,click,drag,shot,side:page.locator("#side")};
  }

  async function lightTheme(page) {
    await page.locator("#brand").click();
    await page.getByRole("menuitem",{name:"Light theme"}).click();
  }

  if (width === 800) test("Keep the system state label visible while the tabs scroll", async t => {
    const states = Array.from({length:14},(_,i) => ({id:"s"+i,name:"Cleaning cycle "+(i+1),set:{}}));
    const {page,shot} = await sheet(t,[tank],[],{states});
    await page.waitForFunction(()=>window.fluiddraw.states().length===14);
    const bar = page.getByRole("navigation",{name:"System state",exact:true});
    const tabs = bar.getByRole("tablist",{name:"System state",exact:true});
    const label = bar.getByText("System state",{exact:true});
    const before = await label.boundingBox();
    assert.ok(before && before.x >= 0 && before.y+before.height <= 600);
    assert.equal(await bar.getByRole("button",{name:"Add a system state"}).getAttribute("title"),"Add a system state");
    assert.equal(await bar.getByRole("button",{name:"Compare"}).getAttribute("title"),"Compare two system states");
    await tabs.getByRole("tab").last().click();
    assert.ok(await tabs.evaluate(el => el.scrollLeft > 0));
    assert.deepEqual(await label.boundingBox(),before);
    const labelRight = await label.evaluate(el => {const r=document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().right;});
    assert.ok(labelRight < (await tabs.boundingBox()).x);
    for (const name of ["Add a system state","Compare"]) {
      const rect = await bar.getByRole("button",{name}).boundingBox();
      assert.ok(rect.x >= before.x+before.width && rect.x+rect.width <= 800);
    }
    await page.waitForFunction(()=>window.fluiddraw.stateId()==="s13");
    await shot("system-state-dark");
    await lightTheme(page);
    await shot("system-state-light");
    await bar.getByRole("button",{name:"Compare"}).click();
    await bar.getByRole("button",{name:"Done"}).click();
    await tabs.waitFor();
  });

  if (width === 1440) {
    test("Switch states, inspect the changed symbols and use the state menu", async t => {
      const {partType} = await server.ssrLoadModule("/src/core/parts.ts");
      const reel = partType("hose-reel");
      const own = {id:"reel",name:"Supply reel",group:"own",letters:"SR",basedOn:reel.type,
        bounds:reel.bounds,ports:reel.ports,shapes:reel.symbols.custom.shapes,
        positions:[{id:"parked",name:"Parked",role:"stop"},{id:"ready",name:"Ready",role:"go"}]};
      const {page} = await sheet(t,[
        {id:"tv",type:"three-way-ball-valve",at:[-120,0],angle:90,mirrored:true},
        {id:"ball",type:"ball-valve",at:[-40,0],angle:270,symbolSize:"small"},
        {id:"cam",type:"qd-coupling",at:[40,0]}, {id:"hr",type:"reel",at:[120,0],mirrored:true},
        {id:"fixed",type:"hose-reel",at:[120,80]}],[],{library:{types:[own]},states:[
          {id:"service",name:"Service",set:{tv:"a",ball:"open",cam:"connected",hr:"parked"}},
          {id:"flush",name:"Flush",set:{tv:"b",ball:"closed",cam:"disconnected",hr:"ready"}}]});
      const service = page.getByRole("tab",{name:"Service",exact:true});
      const flush = page.getByRole("tab",{name:"Flush",exact:true});
      const menu = page.getByRole("menu"), outlines = page.locator("#state-outlines > g");
      for (const theme of ["dark","light"]) {
        if (theme === "light") await lightTheme(page);
        // The outlines of the last state change go away first.
        await page.waitForFunction(() => !document.querySelector("#state-outlines > g"));
        await flush.click();
        await outlines.first().waitFor();
        assert.equal(await menu.count(),0);
        assert.equal(await outlines.count(),4);
        const matches = await outlines.evaluateAll(groups => {
          const layer = document.querySelector("#parts"), shapes = [...layer.children];
          return groups.every((g,i) => {
            const part = shapes[i], actual = part.querySelector(".symbol");
            const stroke = getComputedStyle(g.firstElementChild);
            return !!(g.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING)
              && g.getAttribute("transform") === part.getAttribute("transform") && g.innerHTML === actual.innerHTML
              && stroke.fill === "none" && stroke.strokeWidth === "13px" && stroke.vectorEffect === "non-scaling-stroke";
          });
        });
        assert.ok(matches);
        if (process.env.FLUIDDRAW_REVIEW_DIR) {
          await outlines.evaluateAll(groups => groups.forEach(g => {
            const a = g.getAnimations()[0]; a.pause(); a.currentTime = 300;
          }));
          await detailShot(page,"outline-300ms-"+theme,await page.locator("#parts").boundingBox(),40);
          await outlines.evaluateAll(groups => groups.forEach(g => g.getAnimations()[0].play()));
          await detailShot(page,"state-bar-"+theme,await page.locator("#states").boundingBox(),8);
        }
        await page.waitForTimeout(800);
        assert.equal(await outlines.count(),0);
        assert.equal(await flush.getAttribute("aria-expanded"),"false");
        assert.equal(await flush.getAttribute("aria-haspopup"),"menu");
        assert.equal((await flush.locator("svg").boundingBox()).width,12);
        await flush.locator("span").click();
        await menu.waitFor();
        assert.equal(await flush.getAttribute("aria-expanded"),"true");
        await flush.locator("svg").click();
        await menu.waitFor({state:"hidden"});
        await service.click({button:"right"});
        await page.getByRole("menu",{name:"Menu for the state Service"}).waitFor();
        await page.keyboard.press("Escape");
        assert.equal(await service.evaluate(el => el === document.activeElement),true);
      }
      await service.dblclick();
      assert.equal(await page.locator(".state-name").count(),0);
      await page.keyboard.press("F2");
      const field = page.getByRole("textbox",{name:"New name for the state Service"});
      await field.press("Escape");
      await service.click();
      await menu.waitFor();
      await page.keyboard.press("F2");
      await field.fill("Service and recirculation through the filter skid");
      await field.press("Enter");
      const current = page.locator("#states").getByRole("tab",{selected:true});
      assert.ok(await current.locator("span").evaluate(el => el.scrollWidth > el.clientWidth));
      await current.press("ArrowRight");
      await outlines.first().waitFor();
      const old = await outlines.first().elementHandle();
      await flush.press("ArrowLeft");
      await page.waitForFunction(el => !el.isConnected,old);
      await page.emulateMedia({reducedMotion:"reduce"});
      await current.press("ArrowRight");
      const timing = await page.waitForFunction(() => {
        if (document.querySelector('#states [aria-selected="true"]').dataset.id !== "flush") return;
        const outline = document.querySelector("#state-outlines > g"), effect = outline?.getAnimations()[0]?.effect;
        return effect && [effect.getTiming().duration,Number(getComputedStyle(outline).opacity)];
      });
      assert.deepEqual(await timing.jsonValue(),[500,.55]);
      await page.waitForTimeout(520);
      assert.equal(await outlines.count(),0);
    });

    test("Place the four skid parts and switch the three-way valve in a state", async t => {
      const {page,click,side} = await sheet(t,[{...tank,at:[-180,-20]}],[
        {id:"air",from:{part:"tank",port:"right"},to:{point:[100,0]},fluid:"air"}],
        {states:[{id:"run",name:"Run",set:{}},{id:"vent",name:"Vent",set:{}}]});
      async function drop(query,label,at,type) {
        // The panel of the last part can cover the place for the next one.
        await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([-60,180])));
        await page.locator("#library-search").fill(query);
        const tile = page.getByRole("button",{name:label,exact:true});
        const box = await tile.boundingBox();
        assert.ok(box,query);
        await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
        await page.mouse.down();
        await page.mouse.move(...await page.evaluate(p => window.fluiddraw.toScreen(p),at),{steps:12});
        await page.mouse.up();
        const part = await page.evaluate(type => window.fluiddraw.document().parts.find(p => p.type === type),type);
        assert.ok(part,type);
        return part;
      }
      await drop("Wilden","Add an aodd pump",[-60,100],"aodd-pump");
      const restriction = await drop("flow restrictor","Add an orifice",[-60,0],"orifice");
      const vent = await drop("silencer","Add a muffler",[110,0],"muffler");
      const lines = await page.evaluate(() => window.fluiddraw.document().lines);
      assert.deepEqual(lines.map(l => [l.from,l.to,l.fluid]),[
        [{part:"tank",port:"right"},{part:restriction.id,port:"in"},"air"],
        [{part:restriction.id,port:"out"},{part:vent.id,port:"in"},"air"]]);
      const valve = await drop("three-way","Add an automated three-way ball valve",[20,-90],"three-way-ball-valve");
      await page.getByRole("tab",{name:"Vent",exact:true}).click();
      await click(valve.at);
      await side.getByRole("group",{name:"Position in Vent",exact:true}).getByRole("button",{name:"B open",exact:true}).click();
      await side.getByRole("group",{name:"Position without power"}).getByRole("button",{name:"A open"}).click();
      await page.waitForFunction(id => window.fluiddraw.document().parts.find(p=>p.id===id).normal === "a",valve.id);
      const states = await page.evaluate(() => window.fluiddraw.states());
      assert.deepEqual(states.map(s => s.set[valve.id]),["a","b"]);
    });

    test("Read the reverse osmosis ports at every turn and reflection", async t => {
      const units = [false,true].flatMap((mirrored,row) => [0,90,180,270].map((angle,col) => ({
        type:"reverse-osmosis-unit",id:"ro"+row+col,angle,mirrored,name:`RO ${1+4*row+col}`,
        at:[col*160,row*180]})));
      const {page} = await sheet(t,units,[
        {id:"feed",from:{point:[-120,0]},to:{part:"ro00",port:"RO in"},fluid:"water"},
        {id:"product",from:{part:"ro00",port:"RO out"},to:{point:[120,0]},fluid:"water"},
        {id:"reject",from:{part:"ro00",port:"Reject"},to:{point:[-10,80]},fluid:"water"},
        {id:"flush",from:{part:"ro00",port:"Flush"},to:{point:[50,80]},fluid:"water"}]);
      await page.waitForFunction(()=>document.querySelectorAll("#parts .symbol text").length===8);
      await page.evaluate(() => document.fonts.ready);
      const issues = await page.locator("#parts .symbol").evaluateAll(symbols => symbols.flatMap(symbol => {
        const body = symbol.querySelector("polygon").getBoundingClientRect();
        const boxes = [...symbol.querySelectorAll("polyline")].map(line => line.getBoundingClientRect());
        return [...symbol.querySelectorAll("text")].flatMap(node => {
          const {a,b,c,d} = node.getScreenCTM(), box = node.getBoundingClientRect();
          const clear = boxes.every(r => r.right < box.left || box.right < r.left || r.bottom < box.top || box.bottom < r.top);
          boxes.push(box);
          return node.textContent === "RO" && getComputedStyle(node).fontWeight === "600" &&
            clear && box.left>body.left && box.right<body.right && box.top>body.top && box.bottom<body.bottom
            && a>0 && d>0 && Math.abs(b)<1e-6 && Math.abs(c)<1e-6 ? [] : [node.textContent+" at "+symbol.parentElement.getAttribute("transform")];
        });
      }));
      assert.deepEqual(issues,[]);
      for (const [x,name] of [[-40,"Feed"],[80,"Product"]]) {
        await page.mouse.move(...await page.evaluate(x=>window.fluiddraw.toScreen([x,0]),x));
        assert.equal(await page.locator("#marks .hot title").textContent(),name);
      }
      const labels = page.locator("#marks .port-name");
      const first = page.locator("#parts .part").first();
      for (const theme of ["dark","light"]) {
        if (theme === "light") await lightTheme(page);
        await page.mouse.move(0,0);
        await labels.first().waitFor({state:"detached"});
        const box = await first.boundingBox();
        await detailShot(page,"reverse-osmosis-"+theme,box,52);
        await page.mouse.move(...await page.evaluate(()=>window.fluiddraw.toScreen([20,0])));
        await labels.first().waitFor();
        assert.deepEqual(await labels.allTextContents(),["Feed","Product","Reject","Flush"]);
        for (const label of await labels.all()) {
          const b = await label.boundingBox();
          assert.ok(b.x+b.width <= box.x || b.x >= box.x+box.width || b.y+b.height <= box.y || b.y >= box.y+box.height);
        }
        await detailShot(page,"reverse-osmosis-hover-"+theme,box,52);
      }
      // A connection that waits for its second click shows the names at the pointer, not at the first part.
      const others = await page.locator("#parts .part").nth(1).boundingBox();
      await page.mouse.click(...await page.evaluate(()=>window.fluiddraw.toScreen([20,0])));
      await page.keyboard.press("Escape");
      await page.mouse.click(...await page.evaluate(()=>window.fluiddraw.toScreen([-40,0])));
      await page.mouse.move(others.x+others.width/2,others.y+others.height/2);
      await page.waitForFunction(x=>document.querySelectorAll("#marks .port-name").length===4 &&
        [...document.querySelectorAll("#marks .port-name")].some(n=>n.getBoundingClientRect().left>x),others.x);
    });

    test("Size pressure gauges on both sides of a filter and reopen the drawing", async t => {
      const {page,click,side,shot} = await sheet(t,[
        {id:"filter",type:"filter",at:[0,0]},
        {id:"a",type:"pressure-gauge",name:"Inlet pressure",at:[-60,-50]},
        {id:"b",type:"pressure-gauge",name:"Outlet pressure",at:[60,-50],symbolSize:"small"}],
        [{id:"inlet",from:{point:[-150,0]},to:{junction:"left"}},
         {id:"feed",from:{junction:"left"},to:{part:"filter",port:"in"}},
         {id:"out",from:{part:"filter",port:"out"},to:{junction:"right"}},
         {id:"outlet",from:{junction:"right"},to:{point:[150,0]}},
         {id:"tapA",from:{junction:"left"},to:{part:"a",port:"process"}},
         {id:"tapB",from:{junction:"right"},to:{part:"b",port:"process"}}],
        {junctions:[{id:"left",at:[-60,0]},{id:"right",at:[60,0]}]});
      await click([-60,-50]);
      const size = side.getByLabel("Symbol size");
      await size.waitFor();
      assert.deepEqual(await size.locator("option").allTextContents(),["Normal","Small"]);
      await size.selectOption("small");
      await page.waitForFunction(()=>window.fluiddraw.document().parts.find(p=>p.id==="a").symbolSize==="small");
      await page.waitForFunction(()=>document.querySelectorAll('#parts .symbol circle[r="8.4"]').length===2);
      await shot("small-gauges-dark");
      await lightTheme(page);
      await shot("small-gauges-light");
      await page.reload();
      await page.waitForFunction(()=>window.fluiddraw?.document().parts.filter(p=>p.symbolSize==="small").length===2);
    });

    for (const [type,group,label,queries,inlet,outlet] of [
      ["pressure-reducing-valve","Valves","Add a pressure reducing valve",["PRV","pressure regulator","regulator","reducing"],"in","out"],
      ["automated-ball-valve","Valves","Add an automated ball valve",["ABV","actuated valve","automatic valve","motor valve","AV"],"a","b"],
      ["last-chance-filter","Treatment","Add a wye strainer",["STR","wye strainer","y strainer","Y-strainer","last chance"],"in","out"],
    ]) test("Find "+type+", drop it into a water pipe, slide it and heal the pipe", async t => {
      const pipe = {id:"main",from:{part:"left",port:"in"},to:{part:"right",port:"in"},fluid:"water"};
      const {page,drag} = await sheet(t,[
        {id:"left",type:"pipe-cap",at:[-180,0],angle:180},{id:"right",type:"pipe-cap",at:[180,0]}],[pipe]);
      const tile = page.getByRole("group",{name:group}).getByRole("button",{name:label});
      for (const query of queries) {
        await page.locator("#library-search").fill(query);
        await tile.waitFor();
      }
      if (type === "last-chance-filter") assert.equal(await tile.locator("svg polyline.dash").count(),1);
      if (type === "automated-ball-valve") {
        assert.equal(await tile.locator("svg polygon").count(),3);
        assert.equal(await tile.locator("svg polyline").count(),1);
        assert.equal(await tile.locator("svg circle").count(),1);
      }
      const start = await tile.boundingBox();
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
      await page.mouse.down();
      await page.mouse.move(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{steps:12});
      await page.mouse.up();
      const drawing = () => page.evaluate(() => window.fluiddraw.document());
      const placed = await drawing(), part = placed.parts.find(p => p.type === type);
      assert.deepEqual(placed.lines.map(l => [l.from,l.to]),[
        [pipe.from,{part:part.id,port:inlet}],[{part:part.id,port:outlet},pipe.to]]);
      await drag([0,0],[50,0]);
      assert.deepEqual((await drawing()).parts.find(p => p.id === part.id).at,[50,0]);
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
      assert.deepEqual(await tile.locator("svg text").allTextContents(),["RO"]);
      assert.equal(await tile.locator('polyline[stroke-dasharray="5 4.5"]').count(),2);
      const start = await tile.boundingBox();
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
      await page.mouse.down();
      await page.mouse.move(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{steps:12});
      await page.mouse.up();
      await side.getByText(/Liquid enters at Feed/).waitFor();
      const drawing = () => page.evaluate(() => window.fluiddraw.document());
      const unit = (await drawing()).parts.find(p => p.type === "reverse-osmosis-unit");
      assert.deepEqual((await drawing()).lines.map(l => [l.from,l.to]),[
        [pipe.from,{part:unit.id,port:"RO in"}],[{part:unit.id,port:"RO out"},pipe.to]]);
      await drag([0,0],[50,0]);
      assert.deepEqual((await drawing()).parts.find(p => p.id === unit.id).at,[unit.at[0]+50,unit.at[1]]);
      await page.keyboard.press("Delete");
      const healed = (await drawing()).lines;
      assert.equal(healed.length,1);
      assert.deepEqual([healed[0].id,healed[0].from,healed[0].to,healed[0].fluid],["main",pipe.from,pipe.to,"water"]);
      await page.keyboard.press("Control+z");
      await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([50,0])));
      await page.keyboard.press("]");
      await side.getByRole("button",{name:"Flip left to right"}).click();
      await page.waitForFunction(() => window.fluiddraw.document().parts.some(p => p.angle === 270 && p.mirrored));
      const letters = page.locator("#parts .selected text");
      const upright = await letters.evaluateAll(nodes => nodes.every(node => {
        const {a,b,c,d} = node.getScreenCTM();
        return a > 0 && d > 0 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6;
      }));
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
      await side.getByRole("button",{name:"Flip left to right"}).click();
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
    // Read the line in one step, because a redraw can replace it.
    const midpoint = await page.evaluate(() => {
      const node = document.querySelector("#lines polyline.line");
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
    await side.getByLabel("Holds liquid",{exact:true}).uncheck();
    await side.getByText("This vessel drains at once",{exact:false}).waitFor();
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
    await settledView(page);
    await drag([-45,-35],[-25,-15]);
    await page.waitForFunction(() => window.fluiddraw.document().notes[0].at[0] === -40);
    await settledView(page);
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

  if (width===1440) test("Mark both ends, move a supply and attach it to a port",async t=>{
    const {page,side,click,drag}=await sheet(t,[{id:"v",type:"ball-valve",at:[-120,0]}],
      [{id:"l1",fluid:"water",from:{point:[-40,0]},to:{point:[80,0]}}]);
    await click([20,0]);
    await side.getByLabel("From end",{exact:true}).selectOption("supply");
    await side.getByLabel("To end",{exact:true}).selectOption("drain");
    await page.waitForFunction(()=>document.querySelectorAll("#marks polygon").length===2);
    assert.equal(await page.locator("#marks circle.loose").count(),0);
    const marks=await page.locator("#marks polygon").evaluateAll(nodes=>nodes.map(n=>
      [n.getAttribute("points"),getComputedStyle(n).fill]));
    assert.deepEqual(marks.map(m=>m[0]),["-32,0 -40,4 -40,-4","80,0 72,-4 72,4"]);
    await click([20,40]);
    await page.waitForFunction(c=>getComputedStyle(document.querySelector("#lines polyline.line")).stroke===c,marks[0][1]);
    await drag([-40,0],[-60,20]);
    await page.waitForFunction(()=>window.fluiddraw.document().lines[0].from.point[0]===-60);
    assert.equal(await page.evaluate(()=>window.fluiddraw.document().lines[0].from.use),"supply");
    await drag([-60,20],[-100,0]);
    await page.waitForFunction(()=>window.fluiddraw.document().lines[0].from.part==="v");
    assert.deepEqual(await page.evaluate(()=>window.fluiddraw.document().lines[0].from),{part:"v",port:"b"});
    await page.locator("#undo").click();
    await page.waitForFunction(()=>window.fluiddraw.document().lines[0].from.use==="supply");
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
