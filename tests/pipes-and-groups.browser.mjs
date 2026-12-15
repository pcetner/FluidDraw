import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { settledView } from "./settled.mjs";

let browser, server, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); await server?.close(); });

const p = (part,port) => ({part,port}), j = junction => ({junction});
async function open(t,drawing) {
  const page = await browser.newPage({viewport:{width:1280,height:800}}), errors = [];
  page.on("pageerror",e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(7000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"pipes.fluid.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,title:"Pipes",...drawing}))});
  await page.locator(`[data-part-id="${drawing.parts[0].id}"]`).waitFor();
  await page.keyboard.press("f"); await settledView(page);
  const at = point => page.evaluate(q => window.fluiddraw.toScreen(q),point);
  const drag = async (from,to,keys = []) => {
    const a = await at(from), b = await at(to);
    for (const key of keys) await page.keyboard.down(key);
    await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b,{steps:12}); await page.mouse.up();
    for (const key of keys) await page.keyboard.up(key);
    await settledView(page);
  };
  return {page,at,drag,doc:() => page.evaluate(() => window.fluiddraw.document()),selection:() => page.evaluate(() => window.fluiddraw.selection().sort())};
}

const doubled = {parts:[{id:"f",type:"ball-valve",at:[0,0]},{id:"c1",type:"check-valve",at:[500,0],angle:180},{id:"c2",type:"check-valve",at:[400,60],angle:270}],
  junctions:[{id:"j",at:[200,0]}],
  lines:[{id:"main",from:p("c1","out"),to:j("j")},{id:"rest",from:j("j"),to:p("f","b")},{id:"branch",from:p("c2","out"),to:j("j"),bends:[[400,-20],[200,-20]]}]};

test("merge two pipes that run along each other with a drag, and undo",async t => {
  const {page,drag,doc} = await open(t,doubled);
  await drag([300,-20],[300,0]);
  assert.deepEqual((await doc()).junctions,[{id:"j",at:[400,0]}]);
  assert.match(await page.locator("body").innerText(),/The two pipes are one pipe/);
  await page.keyboard.press("Control+z");
  assert.deepEqual((await doc()).junctions,[{id:"j",at:[200,0]}]);
});

test("merge two pipes with the right-click menu",async t => {
  const {page,at,doc} = await open(t,doubled);
  await page.mouse.click(...await at([300,-20]),{button:"right"});
  await page.getByText("Merge with the pipe beside it").click();
  assert.deepEqual((await doc()).junctions,[{id:"j",at:[400,0]}]);
  assert.equal((await doc()).lines.length,3);
});

const row = {parts:[{id:"top",type:"ball-valve",at:[0,-200],angle:90},{id:"bottom",type:"ball-valve",at:[0,200],angle:90},
    {id:"gauge",type:"pressure-gauge",at:[40,-40]},{id:"valve",type:"ball-valve",at:[100,0]},{id:"last",type:"ball-valve",at:[180,0]},
    {id:"tank",type:"tank",at:[260,0],tank:{width:8,height:20,shape:"box",ports:[{name:"inlet",side:"left",place:0},{name:"drain",side:"bottom",place:0}]}}],
  junctions:[{id:"main",at:[0,0]},{id:"tee",at:[40,0]}],
  lines:[{id:"up",from:p("top","b"),to:j("main")},{id:"down",from:j("main"),to:p("bottom","a")},{id:"in",from:j("main"),to:j("tee")},
    {id:"tap",from:p("gauge","process"),to:j("tee")},{id:"to",from:j("tee"),to:p("valve","a")},{id:"mid",from:p("valve","b"),to:p("last","a")},
    {id:"out",from:p("last","b"),to:p("tank","inlet")}]};

for (const [name,grab] of [["part",[100,0]],["port",[120,0]],["pipe",[140,0]],["junction",[40,0]]])
  test(`select a row with a box and drag it by a ${name}`,async t => {
    const {page,drag,doc,selection} = await open(t,row);
    // The box touches the tank, but not its middle.
    await drag([20,-80],[235,40],["Shift"]);
    const chosen = await selection();
    for (const id of ["gauge","valve","last"]) assert.ok(chosen.includes(id),id);
    assert.ok(!chosen.includes("tank"));
    await drag(grab,[grab[0],grab[1]+30]);
    const moved = await doc(), place = id => [...moved.parts,...moved.junctions].find(x => x.id === id).at;
    assert.deepEqual(["gauge","valve","last","tank","main","tee"].map(place),[[40,-10],[100,30],[180,30],[260,0],[0,30],[40,30]]);
    assert.equal(moved.lines.length,7);
    const corners = await page.locator("#lines [data-line-id]").evaluateAll(lines => lines.map(l => l.getAttribute("points").trim().split(/\s+/).length));
    assert.deepEqual(corners,corners.map(() => 2));
  });

test("draw a selection box that starts on a part, and do not move the part",async t => {
  const {page,drag,doc,selection} = await open(t,row), first = await doc();
  await drag([100,0],[230,30],["Shift"]);
  assert.ok((await selection()).includes("last"));
  assert.deepEqual((await doc()).parts,first.parts);
  await page.keyboard.press("Escape");
});

test("show each pipe once while a sub-schematic opens and collapses with flow on",async t => {
  const valve = (id,x) => ({id,type:"ball-valve",at:[x,0],normal:"open"});
  const {page} = await open(t,{parts:[valve("left",-400),valve("a",-100),valve("b",100),valve("right",400)],
    lines:[{id:"supply",from:{point:[-500,0],use:"supply"},to:p("left","a"),fluid:"water"},{id:"in",from:p("left","b"),to:p("a","a"),fluid:"water"},
      {id:"inside",from:p("a","b"),to:p("b","a"),fluid:"water"},{id:"out",from:p("b","b"),to:p("right","a"),fluid:"water"},
      {id:"drain",from:p("right","b"),to:{point:[500,0],use:"drain"},fluid:"water"}],
    sections:[{id:"bank",name:"Bank",members:["a","b"],collapsed:false}]});
  for (const name of ["Collapse Bank","Open Bank"]) {
    await page.getByRole("button",{name}).click();
    await page.waitForFunction(() => document.querySelector("#sheet").getAnimations().length > 0);
    const seen = await page.evaluate(() => {
      const moves = document.querySelector("#sheet").getAnimations({subtree:true}).filter(a => a.effect.getTiming().duration === 350);
      const out = [], shown = n => {
        if (getComputedStyle(n).visibility === "hidden") return false;
        let opacity = 1;
        for (let e = n; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
        return opacity > 0.01;
      };
      for (const time of [0,70,175,280,349]) {
        for (const a of moves) { a.pause(); a.currentTime = time; }
        // The pipe from the left valve, and the pipe to the right valve. Each is one line at each moment.
        const visible = [...document.querySelectorAll("#sheet .line")].filter(n => shown(n) && !n.closest("[data-part-id]"));
        const words = [...document.querySelectorAll("#sheet [data-section-box] text")].some(shown);
        const inner = [...document.querySelectorAll('#sheet [data-glide]')].some(shown);
        out.push({pipes:visible.length,both:words && inner});
      }
      for (const a of moves) a.finish();
      return out;
    });
    for (const {pipes,both} of seen) { assert.ok(pipes >= 4 && pipes <= 5,JSON.stringify(seen)); assert.equal(both,false); }
    await page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
  }
});

const names = {parts:[{id:"a",type:"ball-valve",at:[0,0],name:"WRV-401"},{id:"b",type:"ball-valve",at:[200,0],name:"PG-407"}],
  lines:[{id:"l",from:p("a","b"),to:p("b","a")}]};
const nameAt = (page,text) => page.evaluate(text => {
  const node = [...document.querySelectorAll("#canvas text")].find(n => n.textContent === text), r = node.getBoundingClientRect();
  return [r.x+r.width/2,r.y+r.height/2];
},text);

test("choose the side of a name in the panel for one part and for several parts",async t => {
  const {page,at,doc} = await open(t,names);
  await page.mouse.click(...await at([0,0]));
  const row = page.getByRole("group",{name:"Name position"});
  assert.equal(await row.getByRole("button",{name:"Auto"}).getAttribute("aria-pressed"),"true");
  await row.getByRole("button",{name:"Above"}).click();
  await page.waitForTimeout(300);
  assert.equal((await doc()).parts[0].namePosition,"above");
  assert((await nameAt(page,"WRV-401"))[1] < (await at([0,0]))[1]);
  assert.equal(await row.getByRole("button",{name:"Above"}).getAttribute("aria-pressed"),"true");
  await page.keyboard.press("Control+a");
  await page.getByText("The selected parts have different name positions.").waitFor();
  await row.getByRole("button",{name:"Below"}).click();
  assert.deepEqual((await doc()).parts.map(x => x.namePosition),["below","below"]);
  await page.keyboard.press("Control+z");
  assert.deepEqual((await doc()).parts.map(x => x.namePosition),["above",undefined]);
  await row.getByRole("button",{name:"Auto"}).click();
  assert.deepEqual((await doc()).parts.map(x => x.namePosition),[undefined,undefined]);
});

test("drag a name to a side of its part, and choose a side in the menu",async t => {
  const {page,at,doc} = await open(t,names);
  await page.mouse.move(...await nameAt(page,"WRV-401")); await page.mouse.down();
  await page.mouse.move(...await at([-60,0]),{steps:8});
  await page.waitForTimeout(200);
  assert((await nameAt(page,"WRV-401"))[0] < (await at([-20,0]))[0],"the name shows its new side during the drag");
  await page.mouse.up();
  assert.deepEqual((await doc()).parts.map(x => [x.at,x.namePosition]),[[[0,0],"left"],[[200,0],undefined]]);
  // A drop on the part itself changes nothing.
  await page.mouse.move(...await nameAt(page,"PG-407")); await page.mouse.down();
  await page.mouse.move(...await at([200,0]),{steps:8}); await page.mouse.up();
  assert.equal((await doc()).parts[1].namePosition,undefined);
  await page.mouse.click(...await at([200,0]),{button:"right"});
  await page.getByText("Name position",{exact:true}).last().click();
  await page.getByText("Above",{exact:true}).last().click();
  assert.equal((await doc()).parts[1].namePosition,"above");
});
