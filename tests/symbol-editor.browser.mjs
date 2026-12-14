import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL});
});
after(async () => { await browser?.close(); await server?.close(); });

const pipe = {format:"fluiddraw",version:1,title:"Insertion test",
  parts:[{id:"p1",type:"pump",at:[-180,0]}, {id:"p2",type:"ball-valve",at:[180,0]}],
  junctions:[],lines:[{id:"l1",from:{part:"p1",port:"out"},to:{part:"p2",port:"a"},bends:[]}]};

async function screenshot(page, name) {
  const dir = process.env.FLUIDDRAW_REVIEW_DIR;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  await page.screenshot({path:join(dir,name+".png")});
}

for (const [width,height] of [[800,600],[1440,900]]) test(`Draw, save, and insert a three-way valve at ${width} by ${height}`,async t=>{
  const page = await browser.newPage({viewport:{width,height}});
  t.after(()=>page.close());
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(url);
  await page.locator("#file-input").setInputFiles({name:"pipe.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(pipe))});
  await page.waitForFunction(()=>window.fluiddraw?.document().parts.length===2);
  assert.equal(await page.locator(".my-symbols").isVisible(),false);
  await page.locator("#new-symbol").click();
  const root=page.getByRole("dialog",{name:"Symbol editor",exact:true}), panel=root.locator(".symbol-panel");
  const field=name=>panel.getByLabel(name,{exact:true}).or(panel.getByRole("combobox",{name,exact:true}));
  const action=name=>panel.getByRole("button",{name,exact:true});
  const tool=name=>root.locator(".symbol-tools").getByRole("button",{name,exact:true});
  const grid=root.getByRole("application",{name:"Symbol editing grid"});
  const onGrid=(x,y)=>grid.evaluate((node,[x,y])=>{
    const p=new DOMPoint(x,y).matrixTransform(node.getScreenCTM()); return [p.x,p.y];
  },[x,y]);
  const clickGrid=async(x,y)=>page.mouse.click(...await onGrid(x,y));
  const active=()=>page.evaluate(()=>document.activeElement?.dataset.key);
  const tab=async(expected,back=false)=>{ await page.keyboard.press(back?"Shift+Tab":"Tab"); assert.equal(await active(),expected); };
  const pressed=async name=>assert.equal(await tool(name).getAttribute("aria-pressed"),"true");
  const windowBoxes=()=>Promise.all([grid,panel,panel.locator(":scope > section")].map(n=>n.boundingBox()));

  await field("Name").fill("Three-way valve"); await tab("Group"); await tab("Name",true);
  await field("Letters for names").fill("TW"); await tab("Width");
  await field("Width").fill("7"); await tab("Height");
  await field("Height").fill("5"); await tab("Width",true);
  await field("Width").fill("6"); await field("Height").click(); assert.equal(await active(),"Height");
  await field("Height").fill("4"); await field("Keep in my symbols").click();
  assert.ok(await field("Keep in my symbols").isChecked());
  const bodySection=panel.locator("section").filter({has:page.getByRole("heading",{name:"Part type",exact:true})});
  assert.equal(await bodySection.getByText("Import a picture (SVG)",{exact:true}).count(),1);
  assert.equal(await panel.getByRole("heading",{name:"Edit",exact:true}).count(),0);

  await tool("Polygon (G)").click();
  for (const p of [[-30,-10],[0,0],[-30,10],[-30,-10]]) await clickGrid(...p);
  await pressed("Select (V)");
  assert.equal(await grid.locator("polygon.picked").count(),1);
  await page.mouse.move(...await onGrid(-24,-8)); await page.mouse.down();
  await page.mouse.move(...await onGrid(-23,-7),{steps:3}); await page.mouse.up();
  assert.equal(await grid.locator("polygon.picked").getAttribute("points"),"-29,-9 1,1 -29,11");
  await page.keyboard.press("Control+z");
  await clickGrid(-24,-8);
  await action("Mirrored copy to the right or left").click();
  assert.equal(await grid.locator("polygon.picked").getAttribute("points"),"30,-10 0,0 30,10");
  await action("Copy").click();
  await action("Part type properties").click();
  assert.equal(await action("Paste").count(),1);
  assert.equal(await action("Duplicate").count(),0);
  await action("Open and closed").click();
  assert.match(await panel.getByRole("status").textContent(),/Closed shapes with no fill/);
  await field("Position name").fill("To right"); await tab("Meaning");
  await page.keyboard.press("g"); await tab("Position name",true);
  assert.equal(await field("Position name").inputValue(),"To right");
  await field("Position name").fill("To left"); await action("Closed").click();
  assert.equal(await field("Position name").inputValue(),"Closed");
  await field("Meaning").selectOption("none");
  assert.ok(await action('The position "Closed" has no color, so the fill does not show there. Set its meaning to green or red.').isVisible());
  await field("Meaning").selectOption("stop");
  await clickGrid(15,0);
  await field("Fill").selectOption("different");
  await field("Fill for Closed").selectOption("ink");
  assert.equal(await field("Fill for To left").inputValue(),"body");
  assert.equal(await field("Fill for Closed").inputValue(),"ink");
  const selected=await windowBoxes();
  const scroll=panel.locator(".symbol-inspector-scroll");
  await scroll.evaluate(n=>{n.scrollTop=60;});
  const previousTop=await scroll.evaluate(n=>n.scrollTop);
  await clickGrid(10,-16);
  assert.deepEqual(await windowBoxes(),selected);
  assert.equal(await scroll.evaluate(n=>n.scrollTop),previousTop);
  assert.equal(await scroll.evaluate(n=>n.scrollWidth<=n.clientWidth),true);

  await tool("Line (L)").click({modifiers:["Shift"]});
  await clickGrid(0,0); await clickGrid(0,20); await page.keyboard.press("Enter");
  await pressed("Line (L)");
  await tool("Circle (C)").dblclick();
  await clickGrid(0,0); await clickGrid(2,0); await pressed("Circle (C)");
  await tool("Text (T)").click(); await clickGrid(10,12);
  await pressed("Select (V)");
  await field("Text").fill("T"); await tab("Text size"); await field("Text size").fill("4"); await tab("Text",true);
  await tool("Port (P)").click();
  for (const p of [[-30,0],[30,0],[0,20]]) await clickGrid(...p);
  await pressed("Port (P)");
  assert.equal(await field("Port name").inputValue(),"C");
  await field("Port name").fill("W".repeat(64));
  assert.equal(await grid.locator(".port-label").count(),3);
  assert.equal(await grid.locator(".connection-mark title").last().textContent(),"W".repeat(64));
  await field("Port name").fill("Return to the reservoir");
  await tab("Side"); await tab("Place along the side (units)");
  await field("Place along the side (units)").fill("1"); await tab("Side",true);
  assert.equal(await field("Place along the side (units)").inputValue(),"0");
  // An invalid rename rolls back while the first click still activates another control.
  await field("Port name").fill("A"); await field("A").click();
  assert.equal(await field("A").isChecked(),false);
  assert.equal(await field("Port name").inputValue(),"Return to the reservoir");
  await field("A").click();
  assert.equal(await grid.locator(".port-label").count(),3);
  const clearLabels=await grid.evaluate(n=>{
    const canvas=n.getBoundingClientRect(),body=n.querySelector(".body-border").getBoundingClientRect();
    return [...n.querySelectorAll(".port-label")].every(label=>{
      const r=label.getBoundingClientRect();
      return r.left>=canvas.left && r.right<=canvas.right && r.top>=canvas.top && r.bottom<=canvas.bottom
        && (r.right<=body.left || r.left>=body.right || r.bottom<=body.top || r.top>=body.bottom);
    });
  });
  assert.ok(clearLabels);
  await tool("Select (V)").click(); await clickGrid(15,0);
  await action("Mirrored copy to the right or left").scrollIntoViewIfNeeded();
  await screenshot(page,`symbol-editor-${width}`);
  await root.getByRole("button",{name:"Save symbol",exact:true}).click();
  await root.waitFor({state:"detached"});
  assert.match(await page.locator("#toast").textContent(),/Drag "Three-way valve" from the library onto the drawing\./);
  await page.locator(".my-symbols").waitFor({state:"visible"});
  const tile=page.locator("#tiles").getByRole("button",{name:"Add a three-way valve",exact:true});
  await tile.scrollIntoViewIfNeeded();
  const box=await tile.boundingBox();
  const screen=p=>page.evaluate(p=>window.fluiddraw.toScreen(p),p);
  const dragPart=async(from,to)=>{
    await page.mouse.move(...await screen(from));
    await page.mouse.down();
    await page.mouse.move(...await screen(to),{steps:8});
    await page.mouse.up();
  };
  const drop=await screen([0,0]);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down(); await page.mouse.move(...drop,{steps:10});
  await page.locator("#lines .target").first().waitFor({state:"attached"});
  assert.equal(await page.locator("#lines .target").count(),2);
  await page.mouse.up();
  await page.waitForFunction(()=>window.fluiddraw.document().lines.length===2);
  const inserted=await page.evaluate(()=>window.fluiddraw.document());
  assert.deepEqual(inserted.lines.map(l=>[l.from,l.to]),[
    [pipe.lines[0].from,{part:"p3",port:"A"}],[{part:"p3",port:"B"},pipe.lines[0].to]]);
  await dragPart([0,0],[40,2]);
  await page.waitForFunction(()=>window.fluiddraw.document().parts[2].at[0]===40);
  assert.equal(await page.evaluate(()=>window.fluiddraw.document().parts[2].at[1]),0);
  await page.keyboard.press("Delete");
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===2);
  assert.equal(await page.evaluate(()=>window.fluiddraw.document().lines.length),1);
  await tile.click();
  await page.mouse.click(...await screen([0,70]));
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===3);
  const placed=await page.evaluate(()=>window.fluiddraw.document().parts[2].at);
  await dragPart(placed,[0,0]);
  await page.waitForFunction(()=>window.fluiddraw.document().lines.length===2);
  await page.keyboard.press("Delete");
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===2);

  await page.mouse.click(...await screen([-180,0]),{button:"right"});
  await page.getByRole("menuitem",{name:"Edit symbol"}).click();
  const choice=root.getByRole("dialog",{name:"Edit Pump",exact:true});
  await choice.waitFor();
  assert.equal(await root.evaluate(n=>getComputedStyle(n).backgroundColor),"rgba(0, 0, 0, 0)");
  assert.equal(await page.locator("#parts .part").count(),2);
  await screenshot(page,`symbol-choice-${width}`);
  const locked=width===800;
  await choice.getByRole("button",{name:locked ? /Change this symbol in this drawing/ : /Make a new part type from it/}).click();
  await grid.waitFor();
  if (locked) assert.match(await panel.textContent(),/locked for this built-in type/);
  else assert.match(await field("Name").inputValue(),/Pump copy/);
  assert.deepEqual(errors,[]);
});
