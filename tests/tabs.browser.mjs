import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); await server?.close(); });

const plant = {format:"fluiddraw",version:1,title:"Plant",
  parts:[{id:"a",type:"ball-valve",at:[0,0]},{id:"b",type:"pump",at:[180,0]},{id:"c",type:"tank",at:[440,0]}],
  sections:[{id:"feed",name:"Feed",members:["a","b"],collapsed:false}]};
const ready = page => page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));

async function visit(t) {
  const page = await browser.newPage({viewport:{width:1440,height:900}}), errors = [];
  page.on("pageerror",error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  await ready(page);
  const list = page.getByRole("tablist",{name:"Drawing tabs"});
  const tab = name => list.getByRole("tab",{name,exact:true});
  const active = name => list.getByRole("tab",{name,selected:true,exact:true}).waitFor();
  const menu = name => page.getByRole("menuitem",{name}).click();
  const plus = async name => { await page.locator("#add-tab").click(); await menu(name); };
  const read = () => page.evaluate(() => JSON.parse(window.fluiddraw.text()));
  const view = () => page.evaluate(() => window.fluiddraw.view());
  const upload = async file => {
    await page.locator("#file-input").setInputFiles({name:"test.fluid.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify(file))});
    await active(file.title);
  };
  return {page,list,tab,active,menu,plus,read,view,upload};
}

test("edit in a tab, share undo, restore the two views and return to a section from another drawing",async t => {
  const {page,list,tab,active,menu,plus,read,view,upload} = await visit(t);
  await active("Untitled");
  assert.equal(await list.getByRole("button").count(),0);
  await upload(plant);
  const rightClick = async () => page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])),{button:"right"});
  const zoom = async delta => {
    const old = await view();
    await page.mouse.move(720,450); await page.mouse.wheel(0,delta);
    await page.waitForFunction(scale => window.fluiddraw.view().scale !== scale,old.scale);
    return view();
  };
  const main = await zoom(220);
  await page.locator("[data-section-toggle]").click({button:"right"});
  assert.equal(await page.getByRole("menuitem").first().innerText(),"Edit in new tab");
  await menu("Edit in new tab");
  await active("Feed");
  assert.equal(await tab("Feed").getAttribute("title"),"Feed, in Plant");
  const section = await zoom(-160);
  assert.notDeepEqual(section,main);
  await rightClick();
  assert.equal(await page.getByRole("menuitem",{name:"Edit in new tab"}).count(),0);
  await menu("Turn right");
  assert.equal((await read()).parts[0].angle,90);
  await tab("Plant").click();
  assert.deepEqual(await view(),main);
  await page.locator("#undo").click();
  assert.equal((await read()).parts[0].angle ?? 0,0);
  await rightClick();
  await menu("Edit in new tab");
  assert.equal(await list.getByRole("tab").count(),3);
  assert.deepEqual(await view(),section);
  await page.locator("#redo").click();
  await tab("Untitled").click();
  await active("Untitled");
  assert.equal((await read()).parts.length,0);
  await tab("Feed").click();
  await active("Feed");
  assert.deepEqual(await view(),section);
  await page.locator("#undo").click();
  assert.equal((await read()).parts[0].angle ?? 0,0);
  await page.locator("#title").fill("Pump room");
  await page.locator("#title").press("Enter");
  assert.equal(await tab("Feed").getAttribute("title"),"Feed, in Pump room");
  await page.waitForFunction(() => document.querySelector("#save-status").dataset.status === "saved");
  const latest = await zoom(120);
  await page.reload(); await ready(page); await active("Feed");
  assert.deepEqual(await list.getByRole("tab").allTextContents(),["Untitled","Pump room","Feed"]);
  assert.ok(await list.evaluate(node => node.scrollWidth === node.clientWidth &&
    [...node.querySelectorAll('[role="tab"]')].every(t => t.scrollWidth === t.clientWidth)));
  assert.deepEqual(await view(),latest);
  await page.locator("#drawings-button").click();
  await page.locator(".drawing .open").filter({hasText:"Pump room"}).click();
  await active("Pump room");
  assert.deepEqual(await view(),main);
  await tab("Pump room").press("ArrowRight"); await active("Feed");
  await page.keyboard.press("Delete"); await active("Pump room");
  await page.locator("[data-section-toggle]").click();
  const box = page.locator("[data-section-box]");
  await box.waitFor();
  await page.waitForFunction(() => !document.querySelector("#sheet").getAnimations().length);
  await box.click({button:"right",force:true});
  await menu("Edit in new tab"); await active("Feed");
  await tab("Feed").click({button:"middle"}); await active("Pump room");
  await box.click({force:true});
  await page.getByRole("button",{name:"Edit in new tab",exact:true}).click();
  await active("Feed");
  await plus("New drawing"); await active("Untitled (2)");
  await page.locator("#drawings-button").click();
  const row = page.locator(".drawing").filter({hasText:"Pump room"});
  await row.hover(); await row.getByRole("menuitem",{name:/^Delete/}).click();
  await tab("Feed").waitFor({state:"detached"});
  assert.deepEqual(await list.getByRole("tab").allTextContents(),["Untitled","Untitled (2)"]);
});

test("restore the main tab when undo removes the section",async t => {
  const {page,list,active,upload} = await visit(t);
  await upload({...plant,sections:[]});
  await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])));
  await page.keyboard.press("Control+g");
  const name = page.getByLabel("Name",{exact:true});
  await name.fill("Inlet"); await name.press("Enter");
  await page.getByRole("button",{name:"Edit in new tab",exact:true}).click();
  await active("Inlet");
  await list.getByRole("tab",{name:"Plant"}).hover();
  await list.getByRole("button",{name:"Close tab for Plant"}).click();
  await page.locator("#undo").click();
  await active("Sub-schematic 1");
  await page.locator("#undo").click();
  await active("Plant");
  await page.getByText('The sub-schematic "Sub-schematic 1" is gone, so its tab closed.',{exact:true}).waitFor();
  assert.equal(await list.getByRole("tab").count(),2);
});

test("the plus menu, sample, file drop and close commands keep the other drawings",async t => {
  const {page,list,tab,active,plus} = await visit(t);
  await page.locator("#empty-sample").click();
  const sample = "Cooling loop with a drain";
  await active(sample);
  await plus("Untitled"); await active("Untitled");
  assert.equal(await list.getByRole("tab").count(),2);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"),plus("Open file")]);
  await chooser.setFiles({name:"test.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(plant))});
  await active("Plant");
  await page.evaluate(file => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([JSON.stringify(file)],"drop.fluid.json",{type:"application/json"}));
    document.body.dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer}));
  },{...plant,title:"Dropped"});
  await active("Dropped");
  await tab(sample).click(); await active(sample);
  await list.getByRole("button",{name:"Close tab for "+sample}).click();
  await active("Plant");
  await tab("Dropped").click({button:"middle"});
  await tab("Plant").press("Delete");
  await active("Untitled");
  await tab("Untitled").press("Delete");
  assert.equal(await list.getByRole("button").count(),0);
  await plus(sample); await active(sample);
  assert.equal(await list.getByRole("tab").count(),2);
  await page.keyboard.press("Control+\\"); await list.waitFor({state:"hidden"});
  await page.keyboard.press("Control+\\"); await active(sample);
});

test("leave a state comparison or a child and return to the parent view",async t => {
  const {page,tab,active,view,read} = await visit(t);
  const title = "Water system with filter skids";
  await page.locator("#file-input").setInputFiles("examples/water-system-with-skid.fluid.json");
  await active(title);
  const original = await view();
  const back = async () => {
    await tab("Untitled").click(); await active("Untitled");
    await tab(title).click(); await active(title);
    await page.getByRole("tablist",{name:"System state",exact:true}).waitFor();
    assert.equal((await read()).title,title);
    assert.deepEqual(await view(),original);
  };
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.locator("#states").getByRole("button",{name:"Done"}).waitFor();
  await back();
  await page.getByRole("tab",{name:"Normal service",selected:true}).waitFor();
  const block = (await read()).parts.find(p => p.id === "p6");
  await page.mouse.dblclick(...await page.evaluate(at => window.fluiddraw.toScreen(at),block.at));
  await page.getByRole("tablist",{name:"State of the child"}).waitFor();
  await back();
});

test("a failed save leaves the active tab and the document in place",async t => {
  const {page,list,tab,active,upload,read} = await visit(t);
  await upload(plant);
  await page.waitForFunction(() => document.querySelector("#save-status").dataset.status === "saved");
  await page.evaluate(() => {
    const transact = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(stores,mode,...rest) {
      if (mode === "readwrite") throw new DOMException("Storage full","QuotaExceededError");
      return transact.call(this,stores,mode,...rest);
    };
  });
  await page.locator("#title").fill("Unsaved plant");
  await page.locator("#title").press("Enter");
  await tab("Untitled").click();
  await page.getByText(/Download it first, so that its changes are not lost/).waitFor();
  await active("Unsaved plant");
  assert.ok(await tab("Unsaved plant").evaluate(node => node === document.activeElement));
  await list.getByRole("button",{name:"Close tab for Unsaved plant"}).click();
  assert.equal(await list.getByRole("tab").count(),2);
  assert.equal((await read()).title,"Unsaved plant");
});

test("a tab switch ends a revision comparison and restores the original view",async t => {
  const {page,tab,active,upload,view} = await visit(t);
  await upload(plant);
  const original = await view();
  await page.locator("#revisions-button").click();
  const side = page.locator("#side");
  await side.getByRole("button",{name:"Save revision 1",exact:true}).click();
  await side.getByRole("button",{name:"Compare",exact:true}).click();
  await page.locator("body.reviewing-revision").waitFor();
  await page.mouse.move(720,450); await page.mouse.wheel(0,200);
  await page.waitForFunction(scale => window.fluiddraw.view().scale !== scale,original.scale);
  await tab("Untitled").click(); await active("Untitled");
  await page.locator("body.reviewing-revision").waitFor({state:"detached"});
  await tab("Plant").click(); await active("Plant");
  assert.deepEqual(await view(),original);
  await side.waitFor({state:"hidden"});
});

async function openBank(t, valve = false) {
  const editor = await visit(t), {page,menu,active,upload} = editor;
  const file = JSON.parse(await readFile("examples/filter-skid.fluid.json","utf8"));
  file.drawingNotes = [{id:"frame",kind:"rectangle",at:[340,-80],width:380,height:150,text:"Filter bank"}];
  const bank = {id:"bank",name:"Filter bank",outline:"frame",members:["p4","p5","p6","p7","p8"],
    collapsed:false,portNames:{l11:"Feed",l6:"Return"}};
  file.sections = [bank];
  if (valve) {
    file.parts.push({id:"p10",type:"ball-valve",at:[250,20]});
    bank.members.push("p10");
  } else {
    file.lines = file.lines.filter(l => l.id !== "l12");
  }
  await upload(file);
  const whole = await editor.view();
  await page.locator("[data-section-toggle]").click({button:"right"});
  await menu("Edit in new tab"); await active(bank.name);
  await page.locator('[data-exit-id="l11"]').waitFor();
  return {...editor,whole,screen:at => page.evaluate(at => window.fluiddraw.toScreen(at),at)};
}

test("a note placed outside the outline stays in the section tab after reload",async t => {
  const {page,screen,read,active} = await openBank(t);
  await page.getByRole("button",{name:"Text box",exact:true}).click();
  await page.mouse.click(...await screen([420,130]));
  const text = page.locator("#note-text");
  await text.fill("Check after startup"); await text.press("Tab");
  await page.waitForFunction(() => window.fluiddraw.document().notes.at(-1).text === "Check after startup"
    && document.querySelector("#save-status").dataset.status === "saved");
  const note = (await read()).drawingNotes.at(-1);
  assert.ok(note.at[1] > 70);
  await page.reload(); await ready(page); await active("Filter bank");
  await page.locator('[data-exit-id="l11"]').waitFor();
  assert.deepEqual((await read()).drawingNotes.at(-1),note);
  const rows = await page.locator('[data-note-id="'+note.id+'"] text').allTextContents();
  assert.equal(rows.join(" "),note.text);
});

test("a valve under the old exit caption can be selected outside the frame",async t => {
  const {page,screen} = await openBank(t,true);
  await page.mouse.click(...await screen([250,20]));
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["p10"]);
  const body = await page.locator('[data-part-id="p10"]').boundingBox();
  const caption = await page.locator('[data-exit-label="l11"]').boundingBox();
  assert.ok(caption.x+caption.width < body.x);
});

test("double-click an exit arrow or caption to show the far part or the whole drawing",async t => {
  const {page,tab,active,whole,view,read} = await openBank(t);
  const before = await read();
  const arrow = page.locator('[data-exit-id="l11"]');
  assert.equal(await arrow.evaluate(n => n.closest("g").querySelector("title")?.textContent),
    "Double-click to go to Check in the drawing");
  await arrow.dblclick();
  await active("Filter skid");
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),["p3"]);
  assert.notDeepEqual(await view(),whole);
  await tab("Filter bank").click(); await active("Filter bank");
  await tab("Filter skid").hover();
  await page.getByRole("button",{name:"Close tab for Filter skid",exact:true}).click();
  await page.locator('[data-exit-label="l6"]').dblclick();
  await active("Filter skid");
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.selection()),[]);
  assert.deepEqual(await view(),whole);
  assert.deepEqual(await read(),before);
});

test("give short tab names their full width and shorten the longest names first",async t => {
  const {page,list,tab,upload} = await visit(t);
  const dir = process.env.FLUIDDRAW_REVIEW_DIR ?? ".sbtmp/tabs";
  await mkdir(dir,{recursive:true});
  for (const title of ["Pump skid","Cooling water distribution and return loop","Water treatment and distribution system"])
    await upload({...plant,title});
  const pump = tab("Pump skid");
  for (const width of [1440,1024,700]) {
    await page.setViewportSize({width,height:800});
    await page.mouse.move(100,400);
    await page.evaluate(async () => {await document.fonts.ready; await new Promise(requestAnimationFrame);});
    const bar = await page.locator("#tab-bar").boundingBox();
    const left = await page.locator(".drawing-info").boundingBox(), right = await page.locator(".drawing-actions").boundingBox();
    assert.equal(bar.x+bar.width/2,width/2);
    assert.ok(left.x+left.width <= bar.x && bar.x+bar.width <= right.x);
    assert.ok(await pump.evaluate(n => n.scrollWidth <= n.clientWidth),"Pump skid was cut off at "+width);
    if (width === 1440) {
      const sizes = await list.getByRole("tab").evaluateAll(tabs => tabs.map(n => n.clientWidth));
      assert.ok(sizes[1] < sizes[2] && Math.abs(sizes[2]-sizes[3]) <= 1);
      assert.ok(await list.evaluate(n => n.scrollWidth <= n.clientWidth));
    }
    await page.locator("#top").screenshot({path:dir+"/mixed-"+width+".png"});
    const before = await pump.boundingBox();
    await pump.hover();
    const close = await page.getByRole("button",{name:"Close tab for Pump skid"}).boundingBox();
    const after = await pump.boundingBox();
    assert.equal(after.width,before.width);
    assert.ok(close.x < after.x+after.width && close.x+close.width <= after.x+after.width);
  }
});

test("center the tabs, keep the sides clear and scroll the active tab into view",async t => {
  const {page,tab,active,upload} = await visit(t);
  const dir = process.env.FLUIDDRAW_REVIEW_DIR ?? ".sbtmp/tabs";
  await mkdir(dir,{recursive:true});
  for (let i=1; i<=8; i++) await upload({...plant,title:"Cooling water distribution and return loop "+i});
  await page.mouse.move(100,400);
  for (const width of [1440,1024,700]) {
    await page.setViewportSize({width,height:800});
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
    const layout = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const bar = rect("#tab-bar"), left = rect(".drawing-info"), right = rect(".drawing-actions");
      const list = document.querySelector("#drawing-tabs"), current = list.querySelector("[aria-selected=true]");
      const item = current.parentElement.getBoundingClientRect();
      return {
        center:bar.x + bar.width/2, clear:left.right <= bar.left && bar.right <= right.left,
        visible:item.left >= bar.left-1 && item.right <= rect("#add-tab").left+1,
        status:!!rect("#save-status").width, scroll:list.scrollWidth > list.clientWidth,
        ellipsis:current.scrollWidth > current.clientWidth && getComputedStyle(current).textOverflow === "ellipsis",
        raised:getComputedStyle(current).backgroundColor === getComputedStyle(document.querySelector("#empty-open")).backgroundColor,
        revisions:document.querySelector("#revisions-button").scrollWidth <= document.querySelector("#revisions-button").clientWidth,
        underline:getComputedStyle(current).boxShadow,
        fits:[...document.querySelectorAll(".drawing-info > *, .drawing-actions > *")].every(n => {
          const r = n.getBoundingClientRect();
          return r.x >= 0 && r.right <= innerWidth && (r.right <= bar.left || r.left >= bar.right);
        }),
      };
    });
    await page.locator("#top").screenshot({path:dir+"/header-"+width+".png"});
    assert.deepEqual(layout,{center:width/2,clear:true,visible:true,status:width === 1440,scroll:true,
      ellipsis:true,raised:true,revisions:true,underline:"none",fits:true});
  }
  await tab("Cooling water distribution and return loop 8").press("ArrowRight");
  await active("Untitled");
  assert.equal(await page.locator("#drawing-tabs").evaluate(n => n.scrollLeft),0);
});
