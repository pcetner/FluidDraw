import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => {await browser?.close(); await server?.close();});

async function open(t, data, reducedMotion="no-preference") {
  const page = await browser.newPage({viewport:{width:1360,height:860},reducedMotion}), errors = [];
  page.on("pageerror",e => errors.push(e.message));
  t.after(async () => {await page.close(); assert.deepEqual(errors,[]);});
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"levels.fluid.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,...data}))});
  await page.waitForFunction(n => window.fluiddraw.document().parts.length === n,data.parts.length);
  return page;
}
const states = [{id:"base",name:"Nominal",set:{}},{id:"drain",name:"Drain Reject",set:{}}];
const parts = [{id:"reject",name:"Reject",type:"tank",at:[0,0]}];
const screen = (page,point) => page.evaluate(p => window.fluiddraw.toScreen(p),point);
const water = '[data-level-path="reject"]';
const readLevel = page => page.locator(water).evaluate(n => {
  const y = n.transform.baseVal.getItem(0).matrix.f;
  return Math.round(10000*(Number(n.dataset.levelBottom)-y)/Number(n.dataset.levelHeight))/100;
});
const waitLevel = (page,n) => page.waitForFunction(n => Number(document.querySelector('[data-level-path="reject"]')?.dataset.levelPercent) === n,n);
async function enter(field,value) {await field.fill(String(value)); await field.press("Enter");}

test("set, validate, play, compare and undo tank levels in the properties panel",async t => {
  const page = await open(t,{parts,states}), side = page.locator("#side");
  await page.mouse.click(...await screen(page,[0,0]));
  const base = side.getByLabel("Level in Nominal",{exact:true});
  await enter(base,101);
  await side.getByText("Use a percentage from 0 to 100.").waitFor();
  await base.fill("");
  await base.pressSequentially("35",{delay:90});
  await waitLevel(page,35);
  await page.locator("#undo").click();
  assert.equal(await page.evaluate(() => window.fluiddraw.states()[0].levels?.reject),undefined);
  await enter(base,0);
  await waitLevel(page,0);
  const tab = name => page.getByRole("tab",{name,exact:true});
  await tab("Drain Reject").click();
  await side.getByLabel("Change over time").check();
  for (const [key,v] of [["From",90],["To",10],["Seconds",1]]) await enter(side.getByLabel(key,{exact:true}),v);
  await tab("Nominal").click();
  await waitLevel(page,0);
  await tab("Drain Reject").click();
  await page.waitForFunction(() => {
    const n = Number(document.querySelector('[data-level-path="reject"]')?.dataset.levelPercent);
    return n > 75 && n < 90;
  });
  // A hover that redraws the symbols during the steady drain must not start a new transition.
  await page.waitForTimeout(420);
  const before = await readLevel(page);
  await page.mouse.move(...await screen(page,[0,0]));
  await page.waitForTimeout(140);
  const after = await readLevel(page);
  assert.ok(after < before && after > 10,JSON.stringify({before,after}));
  await waitLevel(page,10);
  await page.waitForTimeout(120);
  assert.equal(await readLevel(page),10);
  await page.getByRole("tab",{name:"Drain Reject",exact:true}).click();
  await page.getByRole("menuitem",{name:"Play the tank levels again"}).click();
  await page.waitForFunction(() => Number(document.querySelector('[data-level-path="reject"]')?.dataset.levelPercent) > 50);
  await side.getByRole("button",{name:"Same as Nominal",exact:true}).click();
  await waitLevel(page,0);
  await page.locator("#undo").click();
  await side.getByLabel("Seconds",{exact:true}).waitFor();
  assert.equal(await side.getByLabel("Seconds",{exact:true}).inputValue(),"1");
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.locator(".differ-label").filter({hasText:"90% to 10%"}).waitFor();
});

test("reduced motion, copied parts and undo keep the final level",async t => {
  const data = {parts,states:[{...states[0],levels:{reject:100}},{...states[1],levels:{reject:{from:90,to:10,seconds:1}}}]};
  const page = await open(t,data,"reduce");
  await page.getByRole("tab",{name:"Drain Reject",exact:true}).click();
  await page.locator(water+'[data-level-value^="{"]').waitFor({state:"attached"});
  assert.equal(await readLevel(page),10);
  await page.mouse.click(...await screen(page,[0,0]));
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 2);
  const copy = await page.evaluate(() => window.fluiddraw.document().parts[1].id);
  assert.deepEqual(await page.evaluate(id => window.fluiddraw.states().map(s => s.levels[id]),copy),[100,{from:90,to:10,seconds:1}]);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 1);
  await page.keyboard.press("Control+z");
  await page.locator('[data-level-path="'+copy+'"][data-level-percent="10"]').waitFor({state:"attached"});
});

test("two expanded uses show their selected child states and can replay from the parent menu",async t => {
  const {read,write} = await server.ssrLoadModule("/src/core/file.ts");
  const {saveRevision} = await server.ssrLoadModule("/src/core/revision.ts");
  const {makeUse,uses,displayChild,setChildState} = await server.ssrLoadModule("/src/core/child.ts");
  function load(data) {
    const result = read(JSON.stringify({format:"fluiddraw",version:1,...data}));
    assert.ok(result.ok,result.problems?.join(" "));
    return result.file;
  }
  let parent = load({title:"Parent",parts:[],states});
  const source = saveRevision(load({title:"Child",parts,states:[{...states[0],levels:{reject:100}},
    {...states[1],levels:{reject:{from:90,to:10,seconds:1}}}]}),{label:"1"});
  for (const [i,id] of ["A","B"].entries()) {
    const use = makeUse(parent,source,"1",id,[i*350,0],id);
    parent = {...parent,doc:displayChild({...parent.doc,parts:[...parent.doc.parts,use]},use,"in-place")};
  }
  parent = {...parent,doc:setChildState(parent.doc,uses(parent)[1],"drain","drain")};
  const page = await open(t,JSON.parse(write(parent)),"reduce");
  await page.getByRole("tab",{name:"Drain Reject",exact:true}).click();
  await page.locator('[data-level-path="B/reject"][data-level-percent="10"]').waitFor({state:"attached"});
  assert.equal(await page.locator('[data-level-path="A/reject"]').getAttribute("data-level-percent"),"100");
  await page.getByRole("tab",{name:"Drain Reject",exact:true}).click();
  await page.getByRole("menuitem",{name:"Play the tank levels again"}).waitFor();
});

test("edit several tanks together and return to their inherited levels in one undo step",async t => {
  const tanks = [...parts,{...parts[0],id:"product",name:"Product",at:[180,0]}];
  const page = await open(t,{parts:tanks,states:[{...states[0],levels:{reject:0,product:100}},states[1]]},"reduce");
  await page.getByRole("tab",{name:"Drain Reject",exact:true}).click();
  await page.mouse.click(...await screen(page,[0,0]));
  await page.keyboard.down("Shift");
  await page.mouse.click(...await screen(page,[180,0]));
  await page.keyboard.up("Shift");
  await page.locator("#side").getByText("2 selected",{exact:true}).waitFor({timeout:4000});
  const field = page.locator("#side").getByLabel("Level in Drain Reject",{exact:true});
  assert.equal(await field.getAttribute("placeholder"),"Mixed");
  await enter(field,35);
  await page.waitForFunction(() => document.querySelectorAll('[data-level-percent="35"]').length === 2);
  await page.locator("#undo").click();
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.states()[1].levels),undefined);
});

test("each tank look keeps its liquid horizontal in the dark and light themes",async t => {
  const looks = [["box","Closed box"],["vertical","Low dome"],["dished","Domed ends"],["cone","Cone bottom"],
    ["basin","Open basin"],["horizontal","Round ends"],["flat-ends","Flat ends"],["dished","Double wall"],["cone","Turned and mirrored"]];
  const gallery = looks.map(([shape,name],i) => ({id:"t"+i,type:"tank",name,at:[(i%3-1)*230,(Math.floor(i/3)-1)*160],
    angle:i === 8 ? 90 : 0,mirrored:i === 8,tank:{width:i === 5 || i === 6 ? 13 : 8,height:i === 5 || i === 6 ? 6 : 10,
      shape,use:i === 7 ? "washed" : "holds-water",doubleWall:i === 7,
      ...(i === 7 && {capacity:"500 gal",showCapacity:true}),ports:i === 5 ? [{name:"out",side:"left",place:-1}] : []}}));
  const levels = Object.fromEntries(gallery.map(p => [p.id,35]));
  const page = await open(t,{parts:gallery,states:[{...states[0],levels}],fluids:[{id:"oil",name:"Oil",letter:"O",color:"#bd8246"}],
    lines:[{id:"pipe",fluid:"oil",from:{part:"t5",port:"out"},to:{point:[130,-10]}}]},"reduce");
  await mkdir(".sbtmp/tank-levels",{recursive:true});
  for (const theme of ["dark","light"]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) {
      await page.locator("#brand").click();
      await page.getByRole("menuitem",{name:theme === "light" ? "Light theme" : "Dark theme"}).click();
    }
    await page.mouse.move(5,5);
    await page.waitForFunction(() => document.querySelectorAll('[data-level-percent="35"]').length === 9);
    for (const n of await page.locator("[data-level-path] line").all()) {
      const dy = await n.evaluate(line => {
        const matrix=line.getScreenCTM();
        return new DOMPoint(line.x2.baseVal.value,0).matrixTransform(matrix).y-new DOMPoint(line.x1.baseVal.value,0).matrixTransform(matrix).y;
      });
      assert.ok(Math.abs(dy) < 0.001);
    }
    const [x,y] = await screen(page,[-315,-232]), [right,bottom] = await screen(page,[315,245]);
    await page.screenshot({path:".sbtmp/tank-levels/"+theme+".png",clip:{x,y,width:right-x,height:bottom-y}});
  }
});
