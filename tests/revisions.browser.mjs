import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let browser, server, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0}, logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL});
  const warmup = await browser.newPage();
  try {
    await warmup.goto(url);
    await warmup.waitForFunction(()=>window.fluiddraw && !document.body.classList.contains("loading"));
    await warmup.getByRole("button",{name:"Revisions",exact:true}).click();
    await warmup.getByLabel("Changes (one per line)").waitFor();
  } finally { await warmup.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

test("Vite has prepared the revisions panel before the first drawing opens", async () => {
  const module = await server.environments.client.moduleGraph.getModuleByUrl("/src/editor/revisions-ui.ts");
  assert.ok(module?.transformResult);
});

const drawing = {format:"fluiddraw",version:1,title:"Revision check",parts:[
  {id:"p1",type:"ball-valve",name:"Return valve",at:[-100,0]},
  {id:"p2",type:"tank",name:"Tank",at:[100,0]}
], lines:[{id:"l1",from:{part:"p1",port:"b"},to:{part:"p2",port:"left"},bends:[]}],
states:[{id:"s1",name:"Default State",set:{p1:"open"}},{id:"s2",name:"Drain mode",set:{p1:"closed"}}]};

async function shot(page, name) {
  const dir = process.env.FLUIDDRAW_REVIEW_DIR;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  await page.screenshot({path:join(dir,name + ".png")});
}
for (const [width,height] of [[800,600],[1440,900]]) {
  test(`save, compare, inspect and reopen a revision at ${width} by ${height}`, async t => {
    const context = await browser.newContext({viewport:{width,height}});
    t.after(() => context.close());
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.goto(url);
    await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
    await page.locator("#file-input").setInputFiles({name:"revision.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(drawing))});
    await page.waitForFunction(() => window.fluiddraw.document().parts.length === 2);
    if (width === 1440) {
      await page.locator("#brand").click();
      await page.getByRole("menuitem",{name:"Light theme"}).click();
    }
    const top = page.getByRole("button",{name:"Revisions",exact:true}), side = page.locator("#side");
    const clickWorld = async xy => page.mouse.click(...await page.evaluate(p => window.fluiddraw.toScreen(p),xy));
    await top.click();
    const notes = side.getByLabel("Changes (one per line)");
    assert.equal(await notes.inputValue(),"First revision.");
    await side.getByLabel("Author (optional)").fill("Sam");
    await side.getByRole("button",{name:"Save revision 1",exact:true}).click();
    await side.getByRole("button",{name:"No changes since revision 1"}).waitFor();
    assert.ok(await side.getByRole("button",{name:"No changes since revision 1"}).isDisabled());
    const undo = page.locator(".notice").filter({hasText:"Saved revision 1."}).getByRole("button",{name:"Undo",exact:true});
    await undo.click();
    await side.getByRole("button",{name:"Save revision 1",exact:true}).click();
    await top.click();
    await side.waitFor({state:"hidden"});
    await clickWorld([0,0]);
    await page.keyboard.press("Delete");
    await page.waitForFunction(()=>window.fluiddraw.document().lines.length===0);
    await clickWorld([100,0]);
    await page.keyboard.press("Delete");
    await page.waitForFunction(()=>window.fluiddraw.document().parts.length===1);
    // Opening the tank panel at narrow widths can pan the other valve behind the library.
    await side.waitFor({state:"hidden"});
    await page.locator("#zoom-fit").click();
    await clickWorld([-100,0]);
    await page.keyboard.press("]");
    await page.waitForFunction(()=>window.fluiddraw.document().parts[0].angle===90);
    await page.keyboard.press("Escape");
    const [start,end] = await page.evaluate(()=>[window.fluiddraw.toScreen([-100,0]),window.fluiddraw.toScreen([-80,40])]);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end,{steps:6});
    await page.mouse.up();
    await page.waitForFunction(()=>window.fluiddraw.document().parts[0].at[1]!==0);
    await page.getByRole("tab",{name:"Drain mode",exact:true}).click();
    await page.keyboard.press("o");
    await page.waitForFunction(()=>window.fluiddraw.states()[1].set.p1==="open");
    await page.keyboard.press("Escape");
    await side.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"Add a pump",exact:true}).click();
    await clickWorld([0,40]);
    await page.waitForFunction(()=>window.fluiddraw.document().parts.length===2);
    await top.click();
    const draftText = await notes.inputValue();
    assert.match(draftText,/Removed the tank\./);
    assert.match(draftText,/Removed the line from Return valve to Tank\./);
    const heightOfNotes = () => notes.evaluate(n => n.clientHeight);
    const draftHeight = await heightOfNotes();
    await notes.fill("One line");
    const oneLine = await heightOfNotes();
    assert.ok(draftHeight > oneLine * 4);
    await notes.fill("Wrapped words ".repeat(25));
    assert.ok(await heightOfNotes() > oneLine * 2);
    await notes.fill(Array(12).fill("Review line").join("\n"));
    const twelveLines = await heightOfNotes();
    assert.ok(Math.abs(twelveLines - 12 * oneLine) <= 7);
    await notes.fill(Array(20).fill("Review line").join("\n"));
    assert.equal(await heightOfNotes(), twelveLines);
    assert.ok(await notes.evaluate(n => n.scrollHeight > n.clientHeight));
    await notes.fill(draftText);
    await page.locator("#toast").waitFor({state:"hidden"});
    await shot(page,"revision-draft-"+width);
    await notes.fill("Replaced the tank with a pump.\nChecked the return valve.");
    await side.getByLabel("Revision label").fill("A");
    await side.getByRole("button",{name:"Save revision A",exact:true}).focus();
    await page.keyboard.press("Control+Alt+s");
    await side.getByText("Replaced the tank with a pump.",{exact:true}).waitFor();
    if (width === 1440) {
      await page.waitForFunction(()=>document.querySelector("#save-status").dataset.status==="saved");
      await page.reload();
      await page.waitForFunction(()=>document.querySelector("#revisions-button").textContent==="Revision A");
      await top.click();
      assert.equal(await side.getByLabel("Author (optional)").inputValue(),"Sam");
    }
    const original = side.locator("section").filter({has:page.getByRole("heading",{name:"Revision 1",exact:true})});
    await original.getByRole("button",{name:"Compare",exact:true}).click();
    await page.getByLabel("To revision").selectOption("A");
    await page.getByLabel("Compare positions in").selectOption("s2");
    await page.waitForFunction(()=>document.querySelector('[aria-label="To revision"]').value==="A" && document.querySelector('[aria-label="Compare positions in"]').value==="s2");
    await side.getByText("Changed the position of Return valve in Drain mode from Closed to Open.",{exact:true}).waitFor();
    assert.equal(await side.getByText(/^Moved Return valve/).count(),0);
    const removed = side.getByRole("button",{name:"Removed the tank.",exact:true});
    await removed.click();
    assert.deepEqual(await page.evaluate(()=>window.fluiddraw.selection()),["p2"]);
    const before = await page.evaluate(()=>window.fluiddraw.text());
    await page.keyboard.press("Delete");
    const message = page.getByText(/drawing is read-only/);
    await message.waitFor();
    for (const w of [width, 650, 390, width]) {
      await page.setViewportSize({width:w,height});
      const [box,left,right] = await Promise.all([message,page.locator("#library"),side].map(n=>n.boundingBox()));
      assert.ok(box && box.x >= left.x + left.width && box.x + box.width <= w);
      assert.ok(box.x + box.width <= right.x || box.y + box.height <= right.y);
    }
    assert.equal(await page.evaluate(()=>window.fluiddraw.text()),before);
    assert.equal(await page.locator("#world .part.removed").count(),1);
    assert.equal(await page.locator("#world .line.removed").count(),1);
    assert.equal(await page.locator("#world .part.added").count(),1);
    assert.equal(await page.locator("#world .part.changed").count(),1);
    assert.equal(await page.locator("#world .role-go,#world .role-stop").count(),0);
    await side.getByLabel("Show moved parts").check();
    await side.getByText(/^Moved Return valve/).waitFor();
    await page.locator("#zoom-fit").click();
    await page.locator("#toast").waitFor({state:"hidden"});
    await shot(page,"revision-colors-"+width);
    await side.getByRole("button",{name:"File text",exact:true}).click();
    assert.match(await side.locator("pre").innerText(),/- .*"type": "tank"/);
    assert.match(await side.locator("pre").innerText(),/\+ .*"type": "pump"/);
    await shot(page,"revision-text-"+width);
    await page.locator("#states").getByRole("button",{name:"Done"}).click();
    await original.getByRole("button",{name:"Compare",exact:true}).click();
    await page.keyboard.press("Escape");
    await original.getByRole("button",{name:"Open as a copy"}).click();
    await page.waitForFunction(()=>window.fluiddraw.document().parts.some(p=>p.name==="Tank") && JSON.parse(window.fluiddraw.text()).revisions.length===0);
    assert.equal(await page.evaluate(()=>window.fluiddraw.document().lines.length),1);
    await top.click();
    assert.equal(await side.getByLabel("Author (optional)").inputValue(),"Sam");
    await page.getByRole("button",{name:"Your drawings"}).click();
    assert.equal(await page.getByRole("menu").getByText("Revision check",{exact:true}).count(),1);
    assert.deepEqual(errors,[]);
  });
}

test("opens 200 revisions of 300 parts through the file control", {timeout:30000}, async t => {
  const {newSchematic,write} = await server.ssrLoadModule("/src/core/file.ts");
  const {saveRevision} = await server.ssrLoadModule("/src/core/revision.ts");
  const parts = Array.from({length:300}, (_,i) => ({id:"p"+(i+1),type:"tank",number:i+1,angle:0,at:[i%20*100,Math.floor(i/20)*100]}));
  let file = {...newSchematic("Long history"), lastId:{part:300,line:0,junction:0,state:1}, doc:{parts,lines:[],junctions:[]}};
  for (let i=0;i<200;i++) file = saveRevision({...file,doc:{...file.doc,parts:file.doc.parts.map((p,j)=>j===i ? {...p,angle:90} : p)}});
  const bytes = Buffer.from(write(file));
  // Other browser tests run at the same time, so one of three attempts must meet the limit.
  let ms = Infinity;
  for (let attempt=0;attempt<3 && ms>=1000;attempt++) ms = Math.min(ms,await openLong(t,bytes));
  assert.ok(ms < 1000,`${ms} ms`);
});

async function openLong(t,bytes) {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  t.after(()=>page.close());
  await page.goto(url);
  await page.waitForFunction(()=>window.fluiddraw && !document.body.classList.contains("loading"));
  const elapsed = page.evaluate(() => new Promise(resolve => {
    document.querySelector("#file-input").addEventListener("change", () => {
      const start = performance.now();
      const check = () => {
        if (document.querySelectorAll("#parts .part").length === 300 && document.querySelector("#revisions-button").textContent === "Revision 200")
          resolve(performance.now()-start);
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, {once:true, capture:true});
  }));
  await page.locator("#file-input").setInputFiles({name:"long.fluid.json",mimeType:"application/json",buffer:bytes});
  const ms = await elapsed;
  console.log(`Chrome opened and displayed 300 parts with 200 revisions in ${ms.toFixed(1)} ms (${bytes.length} bytes).`);
  await page.close();
  return ms;
}

test("the name question lists both issued names and applies checkbox choices in one undo step", async t => {
  const page = await browser.newPage();
  t.after(()=>page.close());
  await page.goto(url);
  await page.waitForFunction(()=>window.fluiddraw && !document.body.classList.contains("loading"));
  const file = {...drawing, parts:drawing.parts.map(({name,...part}) => part),
    lines:drawing.lines.map(line=>({...line,fluid:"water"}))};
  await page.locator("#file-input").setInputFiles({name:"names.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(()=>window.fluiddraw.names().p1==="WBV-001");
  await page.keyboard.press("Control+Alt+s");
  await page.waitForFunction(()=>document.querySelector("#revisions-button").textContent==="Revision 1");
  await page.mouse.click(...await page.evaluate(()=>window.fluiddraw.toScreen([0,0])));
  const fluid = page.locator('#side [data-key="fluid"]');
  async function change() {
    await fluid.click();
    await page.getByRole("menuitemradio",{name:"Compressed air"}).click();
    const win = page.getByRole("dialog",{name:"Rename parts?"});
    await win.getByRole("checkbox",{name:"WBV-001 → ABV-001"}).waitFor();
    assert.equal(await win.getByRole("checkbox",{name:"WTK-001 → ATK-001"}).count(),1);
    assert.equal(await page.evaluate(()=>window.fluiddraw.document().lines[0].fluid),"water");
    await shot(page,"revision-name-question");
    return win;
  }
  await (await change()).getByRole("button",{name:"Keep all old names"}).click();
  await page.waitForFunction(()=>window.fluiddraw.document().lines[0].fluid==="air");
  assert.equal(await page.evaluate(()=>window.fluiddraw.names().p1),"WBV-001");
  await page.locator("#undo").click();
  const win = await change();
  assert.equal(await win.getByRole("button",{name:"Rename all",exact:true}).count(),1);
  await win.getByRole("checkbox",{name:"WTK-001 → ATK-001"}).uncheck();
  await win.getByRole("button",{name:"Rename selected parts"}).click();
  await page.waitForFunction(()=>window.fluiddraw.names().p1==="ABV-001");
  assert.equal(await page.evaluate(()=>window.fluiddraw.names().p2),"WTK-001");
  await page.locator("#undo").click();
  await page.waitForFunction(()=>window.fluiddraw.names().p1==="WBV-001" && window.fluiddraw.document().lines[0].fluid==="water");
  await (await change()).getByRole("button",{name:"Rename all",exact:true}).click();
  await page.waitForFunction(()=>window.fluiddraw.names().p1==="ABV-001" && window.fluiddraw.names().p2==="ATK-001");
});

async function openDrawing(t, text) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
  await page.locator("#file-input").setInputFiles({name:"review.fluid.json",mimeType:"application/json",buffer:Buffer.from(text)});
  await page.waitForFunction(() => window.fluiddraw.document().parts.length > 0);
  return page;
}

test("the revision shortcut leaves AltGraph and text controls alone", async t => {
  const page = await openDrawing(t, JSON.stringify(drawing));
  const results = await page.evaluate(() => {
    function press(target, altGraph = false) {
      target.focus();
      return target.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyS",key:"s",ctrlKey:true,altKey:true,
        modifierAltGraph:altGraph,bubbles:true,cancelable:true}));
    }
    const results = [press(document.querySelector("#revisions-button"), true), press(document.querySelector("#title"))];
    for (const tag of ["textarea", "select", "div"]) {
      const node = document.createElement(tag);
      if (tag === "div") node.contentEditable = "true";
      document.body.append(node);
      results.push(press(node));
      node.remove();
    }
    return results;
  });
  assert.deepEqual(results, [true,true,true,true,true]);
  assert.equal(await page.evaluate(() => JSON.parse(window.fluiddraw.text()).revisions.length),0);
  await page.locator("#revisions-button").focus();
  await page.keyboard.press("Control+Alt+s");
  await page.waitForFunction(() => document.querySelector("#revisions-button").textContent === "Revision 1");
});

async function revisionFixture() {
  const {edited, add} = await server.ssrLoadModule("/tests/access-fixtures.ts");
  const {saveRevision} = await server.ssrLoadModule("/src/core/revision.ts");
  const {write} = await server.ssrLoadModule("/src/core/file.ts");
  const changes = Array.from({length:7}, (_,i) => "Change " + (i+1));
  const first = saveRevision(edited([add("pump",0),add("tank",120),add("pump",240)]), {changes});
  const moved = edited(first.doc.parts.map(p => ({op:"move_part",part:p.id,at:[p.at[0],40]})), first);
  return {write, moved, saveRevision};
}

test("shows the hidden moves in a move-only comparison", async t => {
  const {write,moved} = await revisionFixture();
  const page = await openDrawing(t,write(moved));
  await page.locator("#revisions-button").click();
  await page.locator("#side").getByRole("button",{name:"Compare",exact:true}).click();
  const side = page.locator("#side");
  await side.getByText("3 parts moved. Turn on Show moved parts to see them.").waitFor();
  for (const tab of ["File text","List"]) {
    await side.getByRole("button",{name:tab,exact:true}).click();
    assert.equal(await side.getByText("No changes.",{exact:true}).count(),0);
  }
  await side.getByLabel("Show moved parts").check();
  await side.getByRole("button",{name:/^Moved /}).nth(2).waitFor();
  assert.equal(await side.getByRole("button",{name:/^Moved /}).count(),3);
});

test("expands the remaining revision notes", async t => {
  const {write,moved} = await revisionFixture();
  const page = await openDrawing(t,write(moved));
  await page.locator("#revisions-button").click();
  const side = page.locator("#side");
  assert.equal(await side.getByText("Change 7",{exact:true}).count(),0);
  await side.getByRole("button",{name:"and 4 more changes"}).click();
  assert.deepEqual(await side.locator(".revision-notes li").allTextContents(),Array.from({length:7},(_,i)=>"Change "+(i+1)));
});

test("lists a damaged revision and permits saving after it", async t => {
  const {write,moved,saveRevision} = await revisionFixture();
  const raw = JSON.parse(write(saveRevision(moved,{label:"3"})));
  raw.revisions[1].content.find(v => v?.id === "p1").at = "bad";
  const page = await openDrawing(t,JSON.stringify(raw));
  await page.locator("#revisions-button").click();
  const side = page.locator("#side");
  await side.getByText("Revision 3 is damaged and cannot be opened or compared.").waitFor();
  await side.getByRole("button",{name:"Compare",exact:true}).click();
  assert.equal(await page.getByLabel("From revision").locator('option[value="3"]').count(),0);
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await side.getByRole("button",{name:"Save revision 4"}).click();
  await page.waitForFunction(() => JSON.parse(window.fluiddraw.text()).revisions.length === 3);
  assert.deepEqual(await page.evaluate(() => JSON.parse(window.fluiddraw.text()).revisions[1]),raw.revisions[1]);
});
