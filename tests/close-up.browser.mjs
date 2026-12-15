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

const valve = (id,x) => ({id,type:"ball-valve",at:[x,0]});
const pipe = (id,a,b) => ({id,from:{part:a,port:"b"},to:{part:b,port:"a"}});
const file = {format:"fluiddraw",version:1,title:"Close up",
  parts:[valve("left",-480),valve("a",-220),valve("b",220),valve("right",480),valve("far",720)],
  lines:[pipe("in","left","a"),pipe("inside","a","b"),pipe("out","b","right"),pipe("next","right","far")],
  drawingNotes:[{id:"frame",kind:"rectangle",at:[-300,-200],width:600,height:400,text:"Bank"},
    {id:"note",kind:"text",text:"Outlet",at:[450,100],width:100,height:40}],
  sections:[{id:"bank",name:"Bank",members:["a","b"],collapsed:false,outline:"frame"}]};

async function open(t,reducedMotion = "no-preference",drawing = file,animation = "normal") {
  const page = await browser.newPage({viewport:{width:1280,height:800},reducedMotion}), errors = [];
  page.on("pageerror",e => errors.push(e.message));
  page.on("console",m => { if (m.type() === "error") errors.push(m.text()); });
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(7000);
  await page.route("**/favicon.ico",route => route.fulfill({status:204}));
  await page.addInitScript(animation => localStorage.setItem("fluiddraw-options",JSON.stringify({animation})),animation);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"bank.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(drawing))});
  await page.getByRole("button",{name:"Collapse Bank"}).waitFor();
  return page;
}

const positions = page => page.evaluate(() => [...document.querySelectorAll("#parts > .part")].map(p => [p.dataset.partId,p.getAttribute("transform")]));
const settled = page => page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
const moving = page => page.waitForFunction(() => document.querySelector("#sheet").getAnimations().length > 0);
const text = page => page.evaluate(() => window.fluiddraw.text());

test("collapse and open with the section button at the same zoom, undo and redo",async t => {
  const page = await open(t), original = await positions(page), initial = await text(page);
  const scale = () => page.evaluate(() => window.fluiddraw.view().scale);
  const middle = box => [box.x+box.width/2,box.y+box.height/2];
  const before = await scale(), frame = middle(await page.locator('[data-note-id="frame"] rect').first().boundingBox());
  await page.getByRole("button",{name:"Collapse Bank"}).click();
  await moving(page);
  const motion = await page.evaluate(() => {
    const key = (selector,property) => document.querySelector(selector)?.getAnimations()
      .some(a => a.effect.getKeyframes().some(f => property in f));
    const camera = document.querySelector("#sheet").getAnimations()[0].effect.getTiming();
    return {duration:camera.duration,easing:camera.easing,box:key("[data-section-box]","translate"),
      // Copies of these items move in a few groups. An own layer for each item makes the move slow.
      away:['[data-part-id="right"]','[data-label-id="name-right"]','[data-note-id="note"]','#lines [data-line-id="out"]']
        .map(s => getComputedStyle(document.querySelector(s)).visibility),
      layers:new Set(document.querySelector("#world").getAnimations({subtree:true}).filter(a => a.effect.getTiming().duration === 350
        && a.effect.getKeyframes().some(f => "translate" in f || "opacity" in f)).map(a => a.effect.target)).size};
  });
  assert.ok(motion.layers >= 2 && motion.layers <= 20,"Layers: "+motion.layers);
  delete motion.layers;
  assert.deepEqual(motion,{duration:350,easing:"ease-in-out",box:true,away:Array(4).fill("hidden")});
  await settled(page);
  assert.equal(await scale(),before);
  const box = middle(await page.locator("[data-section-box]").first().boundingBox());
  assert.ok(Math.hypot(box[0]-frame[0],box[1]-frame[1]) < 12,"The sub-schematic stays in its place: "+JSON.stringify([frame,box]));
  const closed = await positions(page);
  assert.equal(closed.length,4);
  assert.ok(JSON.parse(await text(page)).closeUp.at.right[0] <= -400);
  await page.getByRole("button",{name:"Open Bank"}).click();
  await moving(page);
  await settled(page);
  assert.deepEqual(await positions(page),original);
  assert.equal(await scale(),before);
  assert.equal(await text(page),initial);
  assert.equal(await page.locator("#marks .port-dot").count(),0);
  await page.keyboard.press("Control+z");
  await moving(page);
  await page.mouse.click(600,600);
  assert.equal(await page.evaluate(() => document.querySelector("#sheet").getAnimations().length),0);
  assert.deepEqual(await positions(page),closed);
  await page.keyboard.press("Control+y");
  await moving(page);
  await page.mouse.wheel(0,-100);
  await settled(page);
  assert.deepEqual(await positions(page),original);
});

test("keep a moving background rectangle below the pipes",async t => {
  const page = await open(t,"no-preference",{...file,drawingNotes:[...file.drawingNotes,{id:"pad",kind:"rectangle",at:[520,-40],width:160,height:80,fill:"#335577"}]});
  await page.getByRole("button",{name:"Collapse Bank"}).click();
  await moving(page);
  assert.deepEqual(await page.evaluate(() => {
    const shown = [...document.querySelectorAll('[data-note-id="pad"]')].filter(n => getComputedStyle(n).visibility === "visible");
    const pipe = [...document.querySelectorAll('[data-line-id="next"]')].filter(n => getComputedStyle(n).visibility === "visible");
    return [shown.length,pipe.length > 0 && pipe.every(p => shown[0].compareDocumentPosition(p) === Node.DOCUMENT_POSITION_FOLLOWING)];
  }),[1,true]);
});

test("keep the button of an opened sub-schematic clear of the top bar",async t => {
  const page = await open(t), scale = () => page.evaluate(() => window.fluiddraw.view().scale);
  await page.getByRole("button",{name:"Collapse Bank"}).click(); await settled(page);
  const box = await page.locator("[data-section-box]").first().boundingBox(), before = await scale();
  // Move the drawing up until the box is just below the top bar.
  await page.mouse.move(640,600); await page.mouse.down({button:"middle"});
  await page.mouse.move(640,600-(box.y-80),{steps:8}); await page.mouse.up({button:"middle"});
  await page.getByRole("button",{name:"Open Bank"}).click(); await settled(page);
  assert.ok((await page.getByRole("button",{name:"Collapse Bank"}).boundingBox()).y >= 44);
  await page.getByRole("button",{name:"Collapse Bank"}).click(); await page.getByRole("button",{name:"Open Bank"}).waitFor(); await settled(page);
  assert.equal(await page.locator("[data-section-box]").count(),1);
  assert.equal(await scale(),before);
});

test("reduced motion applies the new view without an animation",async t => {
  const page = await open(t,"reduce");
  await page.getByRole("button",{name:"Collapse Bank"}).click();
  await page.getByRole("button",{name:"Open Bank"}).waitFor();
  assert.equal(await page.evaluate(() => document.querySelector("#sheet").getAnimations({subtree:true})
    .filter(a => a.effect.getTiming().duration === 350).length),0);
  assert.equal((await positions(page)).length,4);
});

test("keep the zoom of a very wide drawing with animation off and paste at the visible position",async t => {
  const wide = {...file,parts:[...file.parts,valve("first",-1700),valve("last",1700)]};
  const page = await open(t,"no-preference",wide,"off");
  await page.getByRole("button",{name:"Collapse Bank"}).click();
  await page.getByRole("button",{name:"Open Bank"}).waitFor();
  assert.equal(await page.evaluate(() => document.querySelector("#sheet").getAnimations().length),0);
  await page.keyboard.press("f"); await settledView(page);
  const last = await page.locator('[data-part-id="last"]').boundingBox();
  await page.mouse.click(last.x+last.width/2,last.y+last.height/2);
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 8);
  const saved = JSON.parse(await text(page)), added = saved.parts.at(-1);
  assert.deepEqual(added.at,[1730,30]);
  assert.deepEqual(saved.closeUp.at[added.id],saved.closeUp.at.last);
});
