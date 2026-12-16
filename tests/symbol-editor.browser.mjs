import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { settledView } from "./settled.mjs";

let server, browser, url;
async function openDrawing(page) {
  await page.goto(url);
  await page.waitForFunction(()=>window.fluiddraw && !document.body.classList.contains("loading"));
}

before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const warmup = await browser.newPage();
  try {
    await openDrawing(warmup);
    await warmup.locator("#new-symbol").click();
    await warmup.getByRole("application",{name:"Symbol editing grid"}).waitFor();
  } finally { await warmup.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

test("Vite has prepared the drawing and symbol editor before the first scenario",async ()=>{
  for (const path of ["/src/editor/main.ts","/src/editor/symbol-editor-ui.ts"]) {
    const module = await server.environments.client.moduleGraph.getModuleByUrl(path);
    assert.ok(module?.transformResult,`The development server has not prepared ${path}.`);
  }
});

const pipe = {format:"fluiddraw",version:1,title:"Insertion test",
  parts:[{id:"p1",type:"pump",at:[-180,0]}, {id:"p2",type:"ball-valve",at:[180,0]}],
  junctions:[],lines:[{id:"l1",from:{part:"p1",port:"out"},to:{part:"p2",port:"a"},bends:[]}]};

async function screenshot(page, name) {
  const dir = process.env.FLUIDDRAW_REVIEW_DIR;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  await page.screenshot({path:join(dir,name+".png")});
}

async function drawingPage(t) {
  const context = await browser.newContext();
  t.after(()=>context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await openDrawing(page);
  return page;
}

const heatFile = new URL("../examples/heat-exchanger.fluid.json",import.meta.url);
async function installedEditor(t,letters) {
  const page = await drawingPage(t);
  const file = JSON.parse(await readFile(heatFile,"utf8"));
  if (letters) file.library.naming.letters = {"heat-exchanger":letters};
  await page.locator("#file-input").setInputFiles({name:"exchanger.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===4);
  const xy = await page.evaluate(()=>window.fluiddraw.toScreen([0,0]));
  await page.mouse.click(...xy,{button:"right"});
  await page.getByRole("menuitem",{name:"Edit symbol"}).click();
  const root = page.getByRole("dialog",{name:"Symbol editor",exact:true});
  await root.getByRole("application").waitFor();
  return {page,root};
}

test("Checks blocks a mixed path before Save",async t=>{
  const {root} = await installedEditor(t);
  await root.getByRole("button",{name:"water-in · Left"}).click();
  await root.getByLabel("glycol-in",{exact:true}).check();
  assert.equal(await root.getByRole("button",{name:"Save symbol",exact:true}).isDisabled(),true);
  assert.match(await root.locator("#symbol-checks").innerText(),/WHX-001 has Water and Glycol mix on ports that the change connects/);
});

test("renaming, swapping, and undoing edits keep pipe ends with their ports",async t=>{
  const {page,root} = await installedEditor(t);
  const select = name=>root.getByRole("button",{name:name+" · Left",exact:true}).click();
  const rename = async(name,next)=>{
    await select(name);
    await root.getByLabel("Port name",{exact:true}).fill(next);
    await root.getByLabel("Port name",{exact:true}).press("Tab");
  };
  await rename("water-in","temp");
  await rename("water-out","water-in");
  await rename("temp","water-out");
  await rename("water-out","discarded");
  await root.getByRole("button",{name:"Undo (Ctrl+Z)",exact:true}).click();
  await select("water-out");
  await root.getByRole("button",{name:"Delete selection",exact:true}).click();
  assert.match(await root.locator("#symbol-checks").innerText(),/Saving disconnects 1 line from port water-in\./);
  await root.getByRole("button",{name:"Undo (Ctrl+Z)",exact:true}).click();
  await root.getByRole("button",{name:"Save symbol",exact:true}).click();
  await root.waitFor({state:"detached"});
  const ends = await page.evaluate(()=>window.fluiddraw.document().lines.map(l=>[l.from,l.to]));
  assert.deepEqual(ends[0][1],{part:"p1",port:"water-out"});
  assert.deepEqual(ends[1][0],{part:"p1",port:"water-in"});
});

test("the letters field and the drawing use the edited letters when a drawing has an override",async t=>{
  const {page,root} = await installedEditor(t,"EX");
  const letters = root.getByLabel("Letters for names",{exact:true});
  assert.equal(await letters.inputValue(),"EX");
  await letters.fill("HX");
  await root.getByRole("button",{name:"Save symbol",exact:true}).click();
  await root.waitFor({state:"detached"});
  assert.equal(await page.evaluate(()=>window.fluiddraw.names().p1),"WHX-001");
});

test("a dirty symbol asks before reloading or closing the tab, and undo clears the request",async t=>{
  const page = await drawingPage(t);
  await page.locator("#new-symbol").click();
  const root = page.getByRole("dialog",{name:"Symbol editor",exact:true});
  const field = root.getByLabel("Name",{exact:true});
  await field.fill("Reload test");
  const prevented = ()=>page.evaluate(()=>!window.dispatchEvent(new Event("beforeunload",{cancelable:true})));
  assert.equal(await prevented(),true);
  const asking = page.waitForEvent("dialog");
  await page.evaluate(()=>{setTimeout(()=>location.reload(),0);});
  const dialog = await asking;
  assert.equal(dialog.type(),"beforeunload");
  await dialog.dismiss();
  assert.equal(await field.inputValue(),"Reload test");
  await field.click();
  const [closeDialog] = await Promise.all([page.waitForEvent("dialog"),page.close({runBeforeUnload:true})]);
  assert.equal(closeDialog.type(),"beforeunload");
  await closeDialog.dismiss();
  await root.getByRole("button",{name:"Undo (Ctrl+Z)",exact:true}).click();
  assert.equal(await prevented(),false);
});

test("symbol canvas input stays inside the editor",async t=>{
  const page = await drawingPage(t);
  await page.locator("#new-symbol").click();
  const grid = page.getByRole("application",{name:"Symbol editing grid"});
  const view = ()=>page.evaluate(()=>window.fluiddraw.view());
  const before = await view(), box = await grid.boundingBox();
  const gridBefore = await grid.getAttribute("viewBox");
  const events = await grid.evaluate((node,box)=>{
    const reached = [];
    const listen = e=>reached.push(e.type);
    for (const type of ["wheel","pointerover","pointermove","gesturestart","gesturechange","gestureend"]) {
      window.addEventListener(type,listen);
      const init = {bubbles:true,cancelable:true,ctrlKey:true,deltaY:-80,clientX:box.x+20,clientY:box.y+20};
      node.dispatchEvent(type==="wheel" ? new WheelEvent(type,init) : new PointerEvent(type,init));
      window.removeEventListener(type,listen);
    }
    return reached;
  },box);
  assert.deepEqual(await view(),before);
  assert.notEqual(await grid.getAttribute("viewBox"),gridBefore);
  assert.deepEqual(events,[]);
});

async function keptTile(t) {
  const page = await drawingPage(t), sample = JSON.parse(await readFile(heatFile,"utf8"));
  await page.evaluate(async type=>{
    const {keepSymbol,mySymbolsStore} = await import("/src/editor/my-symbols-actions.ts");
    await keepSymbol(mySymbolsStore,type);
    document.dispatchEvent(new Event("my-symbols-changed"));
  },sample.library.types[0]);
  await page.locator(".my-symbols summary").click();
  const tile = page.locator(".my-symbols").getByRole("button",{name:"Add a heat exchanger"});
  await tile.waitFor();
  return {page,tile};
}

test("click, cancel, place, and undo a kept symbol in a fresh drawing",async t=>{
  const {page,tile} = await keptTile(t);
  const doc = ()=>page.evaluate(()=>window.fluiddraw.document());
  const before = await doc();
  await tile.click();
  await page.mouse.move(...await page.evaluate(()=>window.fluiddraw.toScreen([0,0])));
  await page.locator("#parts .part").waitFor({state:"attached"});
  await page.keyboard.press("Escape");
  assert.deepEqual(await doc(),before);
  assert.equal(await page.locator("#undo").isDisabled(),true);
  await tile.focus(); await page.keyboard.press("Enter");
  await page.mouse.click(...await page.evaluate(()=>window.fluiddraw.toScreen([0,0])));
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===1);
  assert.equal((await doc()).library.types.length,1);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await doc(),before);
});

test("remove a kept tile from its mouse or keyboard menu and undo the removal",async t=>{
  const {page,tile} = await keptTile(t);
  for (const keyboard of [false,true]) {
    if (keyboard) { await tile.focus(); await page.keyboard.press("Shift+F10"); }
    else await tile.click({button:"right"});
    const remove = page.getByRole("menuitem",{name:"Remove from my symbols"});
    if (keyboard) { assert.equal(await remove.evaluate(n=>n===document.activeElement),true); await remove.press("Enter"); }
    else await remove.click();
    await tile.waitFor({state:"hidden"});
    await page.getByRole("status").getByRole("button",{name:"Undo",exact:true}).click();
    await tile.waitFor();
  }
});

test("Keep repairs a damaged record, reports an update, and protects a different symbol",async t=>{
  const {page,root} = await installedEditor(t);
  const records = ()=>page.evaluate(async ()=>{
    const {mySymbolsStore} = await import("/src/editor/my-symbols-actions.ts");
    return mySymbolsStore.all();
  });
  await page.evaluate(async ()=>{
    const {mySymbolsStore} = await import("/src/editor/my-symbols-actions.ts");
    const type = window.fluiddraw.document().library.types[0];
    await mySymbolsStore.put({id:type.id,count:"broken",type},null);
  });
  const keep = async ()=>{
    await root.getByLabel("Keep in my symbols").check();
    await root.getByRole("button",{name:"Save symbol",exact:true}).click();
    await root.waitFor({state:"detached"});
  };
  await keep();
  assert.match(await page.locator("#toast").innerText(),/Replaced "Heat exchanger" in My symbols/);
  assert.equal((await records())[0].count,1);
  const other = JSON.parse(await readFile(heatFile,"utf8"));
  other.library.types[0].name = "Chiller";
  await page.locator("#file-input").setInputFiles({name:"chiller.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(other))});
  await page.waitForFunction(()=>window.fluiddraw.document().library?.types[0].name==="Chiller");
  await page.mouse.click(...await page.evaluate(()=>window.fluiddraw.toScreen([0,0])),{button:"right"});
  await page.getByRole("menuitem",{name:"Edit symbol"}).click();
  await keep();
  const saved = await records();
  assert.deepEqual(saved.map(r=>r.type.name).sort(),["Chiller","Heat exchanger"]);
  assert.equal(new Set(saved.map(r=>r.id)).size,2);
});

for (const [width,height] of [[800,600],[1440,900]]) test(`Draw, save, and insert a three-way valve at ${width} by ${height}`,async t=>{
  const page = await browser.newPage({viewport:{width,height}});
  t.after(()=>page.close());
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror",e=>errors.push(e.message));
  await openDrawing(page);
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
  await settledView(page);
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

test("A diverter drawn by the user sends the flow to another outlet in each position",async t=>{
  const page = await drawingPage(t);
  const library = {symbols:[],types:[{id:"diverter",name:"Diverter",group:"valves",letters:"DV",bounds:{x0:-30,y0:-20,x1:30,y1:20},
    ports:[{name:"in",at:[-30,0],direction:[-1,0]},{name:"upper",at:[30,-10],direction:[1,0]},{name:"lower",at:[30,10],direction:[1,0]}],
    positions:[{id:"up",name:"Up",role:"go"},{id:"down",name:"Down",role:"go"}],
    shapes:[{kind:"polygon",points:[[-30,-20],[30,-20],[30,20],[-30,20]],fill:"body"}]}]};
  const file = {format:"fluiddraw",version:1,title:"Diverter",library,parts:[{id:"d",type:"diverter",at:[0,0]}],lines:[
    {id:"feed",from:{point:[-200,0],use:"supply"},to:{part:"d",port:"in"},fluid:"water"},
    {id:"top",from:{part:"d",port:"upper"},to:{point:[200,-100],use:"drain"},fluid:"water"},
    {id:"bottom",from:{part:"d",port:"lower"},to:{point:[200,100],use:"drain"},fluid:"water"}]};
  await page.locator("#file-input").setInputFiles({name:"diverter.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===1 && window.fluiddraw.document().lines.length===3);
  await page.locator('[data-part-id="d"]').click({force:true});
  await page.locator('#side [data-key="edit-symbol"]').click();
  const editor = page.getByRole("region",{name:"Symbol properties"}).or(page.locator('[aria-label="Symbol properties"]')).first();
  for (const [position,closed] of [["Up","in to lower"],["Down","in to upper"]]) {
    await editor.locator('[data-key="position-'+position.toLowerCase()+'"]').click();
    await editor.getByLabel("Set the flow paths of this position").check();
    await editor.getByLabel(closed,{exact:true}).uncheck();
  }
  await screenshot(page,"position-flow-paths");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(()=>window.fluiddraw.document().library.types[0].positions[1].paths);
  const paths = await page.evaluate(()=>window.fluiddraw.document().library.types[0].positions.map(p=>p.paths.find(x=>x.length>1)));
  assert.deepEqual(paths,[["in","upper"],["in","lower"]]);
});
