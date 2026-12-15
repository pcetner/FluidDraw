import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, url;
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen(); url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
});
after(async () => { await browser?.close(); await server?.close(); });
const ready = page => page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
async function open(t,viewport = {width:1440,height:900}) {
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(8000);
  const errors = []; page.on("pageerror",e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors,[]); });
  await page.goto(url); await ready(page); return page;
}
const dialog = (page,name) => page.getByRole("dialog",{name,exact:true});
const button = (scope,name) => scope.getByRole("button",{name,exact:true});
async function tabTo(page,target) {
  for (let i=0;i<180;i++) {
    if (await target.evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  assert.fail("Tab did not reach "+target);
}
async function activate(page,target) { await tabTo(page,target); await page.keyboard.press("Enter"); }
async function choose(page,win,name,letter) {
  await tabTo(page,win.getByRole("combobox",{name,exact:true}));
  await page.keyboard.press(letter);
}
async function openOptions(page) {
  await page.keyboard.press("Control+,");
  const win = dialog(page,"Options"); await win.waitFor(); return win;
}

test("General options work from the keyboard and survive a reload",async t => {
  const page = await open(t), kb = page.keyboard;
  await activate(page,button(page,"Open the sample drawing"));
  await page.waitForFunction(() => window.fluiddraw.document().parts.length > 0);
  const font = () => page.locator(".name-label").first().getAttribute("font-size");
  const before = Number(await font()), original = await page.evaluate(() => window.fluiddraw.text());
  await activate(page,button(page,"Options"));
  let win = dialog(page,"Options");
  await choose(page,win,"Theme","l");
  await choose(page,win,"Label size","l");
  await choose(page,win,"Animation speed","f");
  for (const name of ["Show the grid","Snap to the grid","Show flow","Show part names"]) {
    await tabTo(page,win.getByRole("checkbox",{name,exact:true})); await kb.press("Space");
  }
  await choose(page,win,"Units for new values","m");
  await kb.press("Escape"); await page.reload(); await ready(page);
  assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
  assert.equal(await page.locator("#grid circle").evaluate(e => getComputedStyle(e).visibility),"hidden");
  assert.equal(await page.locator("#flow-button").getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator(".name-label").count(),0);
  assert.equal(await page.locator("html").evaluate(e=>e.style.getPropertyValue("--animation-factor")),"0.5");
  win = await openOptions(page);
  for (const [name,value] of [["Theme","light"],["Label size","large"],["Animation speed","fast"],["Units for new values","metric"]])
    assert.equal(await win.getByRole("combobox",{name,exact:true}).inputValue(),value);
  for (const name of ["Show the grid","Snap to the grid","Show part names"]) assert.equal(await win.getByLabel(name,{exact:true}).isChecked(),false);
  await tabTo(page,win.getByLabel("Show part names")); await kb.press("Space"); await kb.press("Escape");
  assert.ok(Number(await font()) > before);
  assert.equal(await page.evaluate(() => window.fluiddraw.text()),original);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForFunction(() => document.documentElement.dataset.motion === "off");
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.waitForFunction(() => document.documentElement.dataset.motion === "on");
  win = await openOptions(page);
  await choose(page,win,"Animation speed","o");
  assert.equal(await page.locator("html").getAttribute("data-motion"),"off");
});

test("The system and clock can each change the active theme without a reload",async t => {
  const page = await open(t);
  await page.clock.install({time:new Date(2026,5,1,6,59,55)});
  const win = await openOptions(page), theme = win.getByLabel("Theme",{exact:true});
  await theme.selectOption("system");
  for (const colorScheme of ["dark","light"]) {
    await page.emulateMedia({colorScheme});
    await page.waitForFunction(v => document.documentElement.dataset.theme===v,colorScheme);
  }
  await theme.selectOption("time");
  await win.getByLabel("Light starts at").fill("07:01"); await win.getByLabel("Dark starts at").fill("07:02");
  await page.reload(); await ready(page); await openOptions(page);
  assert.equal(await win.getByLabel("Light starts at").inputValue(),"07:01");
  assert.equal(await win.getByLabel("Dark starts at").inputValue(),"07:02");
  await page.clock.fastForward(66000);
  assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
  await page.clock.fastForward(60000);
  assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
});

test("The keyboard changes, transfers, cancels and resets shortcuts in the live drawing",async t => {
  const page = await open(t), kb = page.keyboard;
  let win = await openOptions(page);
  const edit = async () => {
    await activate(page,button(win,"Shortcuts"));
    await kb.type("Fit the drawing");
    await activate(page,button(win,"Change shortcut for Fit the drawing"));
  };
  await edit(); await kb.press("Control+w");
  await win.getByRole("status").getByText(/browser uses this shortcut/).waitFor();
  await kb.press("p");
  await win.getByText("Show or hide the parts library already uses this shortcut.").waitFor();
  await kb.press("Escape");
  assert.equal(await button(win,"Change shortcut for Fit the drawing").textContent(),"F");
  await kb.press("Enter"); await kb.press("p"); await activate(page,button(win,"Use it here"));
  assert.equal(await button(win,"Change shortcut for Fit the drawing").textContent(),"P");
  await kb.press("Escape");
  await page.reload(); await ready(page);
  assert.equal(await page.locator("#zoom-fit").getAttribute("title"),"Fit the drawing (P)");
  const fitted = await page.locator("#zoom-fit").textContent();
  await activate(page,button(page,"Zoom in"));
  await page.waitForFunction(zoom => document.querySelector("#zoom-fit").textContent !== zoom,fitted);
  await kb.press("p"); await page.waitForFunction(zoom => document.querySelector("#zoom-fit").textContent === zoom,fitted);
  assert.equal(await page.locator("#library").isVisible(),true);
  await kb.press("ContextMenu");
  assert.equal(await page.locator('[role=menu] [data-key=fit] kbd').textContent(),"P"); await kb.press("Escape");
  await kb.press("?"); const help = dialog(page,"Shortcuts");
  const listed = await help.locator("[data-command]").evaluateAll(rows => rows.map(r => [r.dataset.command,r.querySelector("kbd").textContent]));
  const bound = await page.evaluate(async () => {
    const {commands} = await import("/src/editor/commands.ts"), {keyText} = await import("/src/editor/options.ts");
    return commands.map(c => [c.id,keyText(c.id) || "None"]);
  });
  assert.deepEqual(Object.fromEntries(listed),Object.fromEntries(bound));
  await kb.press("Tab"); await kb.press("PageDown");
  await page.waitForFunction(() => document.querySelector(".shortcut-results").scrollTop > 0);
  await kb.press("Shift+Tab"); await kb.type("fit the drawing"); assert.equal(await help.locator("[data-command]").count(),1);
  assert.equal(await help.locator("kbd").textContent(),"P");
  await kb.press("Control+a"); await kb.type("pan sideways");
  await help.getByRole("heading",{name:"Mouse"}).waitFor(); await kb.press("Escape");
  win = await openOptions(page); await edit(); await kb.press("Escape");
  await activate(page,button(win,"Reset shortcut for Fit the drawing"));
  assert.equal(await button(win,"Change shortcut for Fit the drawing").textContent(),"F");
  await activate(page,button(win,"Reset all shortcuts")); await activate(page,button(win,"Undo"));
  await kb.press("Escape"); await kb.press("?"); await kb.type("parts library");
  assert.equal(await help.locator("kbd").textContent(),"None"); await kb.press("Escape");
  win = await openOptions(page); await activate(page,button(win,"Shortcuts")); await activate(page,button(win,"Reset all shortcuts"));
  await kb.press("Escape"); await kb.press("p"); assert.equal(await page.locator("#library").isVisible(),false);
});

test("Grid visibility, drag snapping and default units affect the drawing independently",async t => {
  const page = await open(t);
  const file = {format:"fluiddraw",version:1,parts:[{id:"tank",type:"tank",at:[0,0]}],
    lines:[{id:"pipe",from:{point:[-81,90]},to:{point:[121,154]},bends:[[-31,90],[-31,154]]}]};
  await page.locator("#file-input").setInputFiles({name:"snap.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts[0]?.id === "tank");
  const screen = point => page.evaluate(p => window.fluiddraw.toScreen(p),point);
  async function drag(from,to,alt=false) {
    await page.mouse.move(...await screen(from)); await page.mouse.down();
    await page.mouse.move(...await screen(to),{steps:6});
    if (alt) await page.keyboard.down("Alt");
    await page.mouse.up();
    if (alt) await page.keyboard.up("Alt");
  }
  const at = () => page.evaluate(() => window.fluiddraw.document().parts[0].at);
  let win = await openOptions(page);
  await win.getByLabel("Show the grid",{exact:true}).uncheck();
  await win.getByLabel("Units for new values",{exact:true}).selectOption("metric");
  await page.keyboard.press("Escape");
  await drag([0,0],[26,16]); assert.deepEqual(await at(),[30,20]);
  assert.equal(await page.getByRole("combobox",{name:"Unit for capacity"}).inputValue(),"L");
  win = await openOptions(page);
  await win.getByLabel("Units for new values").selectOption("US");
  await win.getByLabel("Snap to the grid").uncheck(); await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("combobox",{name:"Unit for capacity"}).inputValue(),"gal");
  await page.reload(); await ready(page);
  await drag([30,20],[53,27]); assert.deepEqual(await at(),[53,27]);
  await drag([53,27],[37,16],true); assert.deepEqual(await at(),[40,20]);
  await drag([-31,122],[-48,122]);
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().lines[0].bends),[[-48,90],[-48,154]]);
  assert.equal(await page.locator("#status").isVisible(),false);
});

test("Animation speed controls the state outline, flow dots and zoom",async t => {
  const page = await open(t), port = (part,port) => ({part,port});
  const file = {format:"fluiddraw",version:1,parts:[{id:"t",type:"tank",at:[0,0]},{id:"v",type:"ball-valve",at:[160,0]}],
    lines:[{id:"a",from:port("t","right"),to:port("v","a"),fluid:"water"},
      {id:"b",from:port("v","b"),to:{point:[300,0],use:"drain"},fluid:"water"}],
    states:[{id:"s1",name:"Idle",set:{v:"closed"}},{id:"s2",name:"Drain",set:{v:"open"}}]};
  await page.locator("#file-input").setInputFiles({name:"motion.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts.length===2);
  await page.keyboard.press("w");
  for (const [speed,outline,flow] of [["normal","0.75s","1.2s"],["fast","0.375s","0.6s"],["off","",""]]) {
    const win = await openOptions(page);
    await choose(page,win,"Animation speed",speed[0]); await page.keyboard.press("Escape");
    await page.keyboard.press("2");
    await page.waitForFunction(() => window.fluiddraw.stateId()==="s2" && document.querySelector(".flow-beads"));
    const beads = page.locator(".flow-beads").first(), mark = page.locator("#state-outlines .symbol").first();
    if (speed === "off") {
      assert.equal(await beads.isVisible(),false); assert.equal(await mark.count(),0);
      const zoom = await page.evaluate(() => {
        const before = window.fluiddraw.view().scale; document.querySelector("#zoom-in").click();
        return [before,window.fluiddraw.view().scale];
      });
      assert.ok(zoom[1]>zoom[0]);
    } else {
      assert.equal(await mark.evaluate(el => getComputedStyle(el).animationDuration),outline);
      assert.equal(await beads.evaluate(el => getComputedStyle(el).animationDuration),flow);
    }
    await page.keyboard.press("1");
  }
});

test("Command-comma opens Options with Mac key labels",async t => {
  const page = await open(t);
  await page.addInitScript(() => Object.defineProperty(navigator,"platform",{value:"MacIntel"}));
  await page.reload(); await ready(page);
  await page.keyboard.press("Meta+,");
  await dialog(page,"Options").waitFor();
  assert.equal(await page.locator("#options-button").getAttribute("title"),"Options (Cmd+,)");
});

test("Both windows fit the large and small screen in both themes",async t => {
  const page = await open(t), dir = ".sbtmp/options";
  await mkdir(dir,{recursive:true});
  for (const [width,height] of [[1440,900],[800,600]]) {
    await page.setViewportSize({width,height});
    for (const theme of ["dark","light"]) {
      const win = await openOptions(page); await win.getByLabel("Theme",{exact:true}).selectOption(theme);
      for (const name of ["Options","Shortcuts"]) {
        const box = dialog(page,name);
        assert.equal(await box.evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && el.clientWidth>=el.scrollWidth;
        }),true);
        await page.screenshot({path:dir+"/"+name.toLowerCase()+"-"+theme+"-"+width+"x"+height+".png"});
        await page.keyboard.press("Escape");
        if (name === "Options") await page.keyboard.press("?");
      }
    }
  }
});
