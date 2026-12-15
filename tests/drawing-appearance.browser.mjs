import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, url;
const dir = ".sbtmp/tank-pictures";
async function open(page) {
  await page.goto(url);
  await page.waitForFunction(() => window.fluiddraw && !document.body.classList.contains("loading"));
}
before(async () => {
  server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();
  url = server.resolvedUrls.local[0];
  browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const warm = await browser.newPage();
  try { await open(warm); } finally { await warm.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

test("Type, choose, convert and undo a tank capacity and a pressure rating", async t => {
  const page = await browser.newPage({viewport:{width:1200,height:900}});
  page.setDefaultTimeout(7000);
  t.after(() => page.close());
  await open(page);
  await page.locator("#file-input").setInputFiles({name:"units.fluid.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,parts:[{id:"tank",type:"tank",at:[0,0]}],lines:[]}))});
  await page.waitForFunction(() => window.fluiddraw.document().parts[0]?.id === "tank");
  await page.mouse.click(...await page.evaluate(() => window.fluiddraw.toScreen([0,0])));
  const side = page.locator("#side"), cap = side.getByRole("textbox",{name:"Capacity",exact:true});
  const unit = side.getByRole("combobox",{name:"Unit for capacity"}), marks = page.locator("#marks text");
  await side.getByLabel("Show the capacity on the drawing").check();
  await cap.fill("5000 in^3");
  assert.equal(await page.evaluate(() => window.fluiddraw.document().parts[0].tank.capacity),undefined);
  await cap.press("Enter");
  await marks.filter({hasText:/^5000 in³$/}).waitFor();
  assert.equal(await cap.inputValue(),"5000");
  assert.equal(await unit.inputValue(),"in³");
  assert.deepEqual(await unit.locator("option").allTextContents(),["gal","L","m³","ft³","in³"]);
  await unit.selectOption("L");
  const convert = side.getByRole("button",{name:"Convert 5000 in³ to 81.935 L"});
  await marks.filter({hasText:/^5000 L$/}).waitFor();
  await mkdir(".sbtmp",{recursive:true});
  for (const [theme,width] of [["Dark",212],["Light",320]]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme.toLowerCase()) {
      await page.locator("#brand").click();
      await page.getByRole("menuitem",{name:theme+" theme"}).click();
    }
    await side.evaluate((node,px) => node.style.width = px+"px",width);
    const property = cap.locator("xpath=ancestor::div[contains(@class,'property-field')]");
    await convert.scrollIntoViewIfNeeded();
    assert.equal(await property.evaluate(el => el.scrollWidth <= el.clientWidth),true);
    await property.screenshot({path:`.sbtmp/unit-control-${theme.toLowerCase()}.png`});
  }
  await convert.click();
  await marks.filter({hasText:/^81\.935 L$/}).waitFor();
  await page.locator("#undo").click();
  await marks.filter({hasText:/^5000 L$/}).waitFor();
  await page.locator("#undo").click();
  await marks.filter({hasText:/^5000 in³$/}).waitFor();
  await cap.fill("6 psi");
  await cap.press("Enter");
  await side.getByRole("status").filter({hasText:"“psi” is not a unit for capacity"}).waitFor();
  assert.equal(await cap.getAttribute("aria-invalid"),"true");
  assert.equal(await cap.inputValue(),"6 psi");
  await marks.filter({hasText:/^5000 in³$/}).waitFor();
  await cap.press("Escape");
  assert.equal(await cap.inputValue(),"5000");
  assert.equal(await unit.inputValue(),"in³");
  await side.locator('[data-key="value pressureRating"]').click();
  const rating = side.getByRole("textbox",{name:"Pressure rating, value 1"});
  await rating.fill("-20 psig");
  await rating.press("Enter");
  await side.getByRole("status").filter({hasText:"vacuum"}).waitFor();
  assert.equal(await page.evaluate(() => window.fluiddraw.document().parts[0].pressureRating),undefined);
  await rating.fill("-14.7 psig");
  await rating.press("Tab");
  assert.equal(await rating.inputValue(),"-14.7");
  const pressureUnit = side.getByRole("combobox",{name:"Unit for pressure rating, value 1"});
  await pressureUnit.selectOption("psia");
  assert.equal(await page.evaluate(() => window.fluiddraw.document().parts[0].pressureRating[0].value),"-14.7 psig");
  await side.getByRole("button",{name:"Convert -14.7 psig to 0 psia"}).click();
  await page.waitForFunction(() => window.fluiddraw.document().parts[0].pressureRating[0].value === "0 psia");
  assert.equal(await rating.inputValue(),"0");
  await rating.fill("");
  await rating.press("Enter");
  await page.waitForFunction(() => !window.fluiddraw.document().parts[0].pressureRating);
  await rating.fill("003.0 psi");
  await rating.press("Enter");
  assert.equal(await pressureUnit.inputValue(),"psi");
  assert.deepEqual(await pressureUnit.locator("option").allTextContents(),["psig","bar g","kPa g","psia","bar a","psi"]);
  await side.locator('[data-key="value pressureRating"]').getByText("reference not stated").waitFor();
  await pressureUnit.selectOption("barg");
  assert.equal(await side.getByRole("button",{name:/^Convert /}).count(),0);
  await side.getByRole("checkbox",{name:"Measured"}).check();
  await side.getByRole("button",{name:"Add second value"}).click();
  const second = side.getByRole("textbox",{name:"Pressure rating, value 2"});
  await second.fill("2 kgf/cm2 absolute");
  await second.press("Tab");
  assert.deepEqual(await page.evaluate(() => window.fluiddraw.document().parts[0].pressureRating),
    [{value:"003.0 bar g",marks:["measured"]},{value:"2 kgf/cm² a",marks:[]}]);
});

for (const [width,height] of [[800,600],[1440,900]]) test("Edit a tank and text box at "+width+" by "+height,async t => {
  const context = await browser.newContext({viewport:{width,height}});
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  t.after(() => assert.deepEqual(errors,[]));
  page.on("pageerror",e => errors.push(e.message));
  page.setDefaultTimeout(7000);
  await open(page);
  const parts = [{id:"tank",type:"tank",at:[0,0],name:"WT-001"}];
  const lines = [{id:"feed",fluid:"water",from:{part:"tank",port:"right"},to:{point:[120,20]}}];
  await page.locator("#file-input").setInputFiles({name:"appearance.fluid.json",mimeType:"application/json",
    buffer:Buffer.from(JSON.stringify({format:"fluiddraw",version:1,parts,lines}))});
  await page.waitForFunction(() => window.fluiddraw.document().parts[0]?.name === "WT-001");
  const click = async point => page.mouse.click(...await page.evaluate(p => window.fluiddraw.toScreen(p),point));
  await click([0,0]);
  const side = page.locator("#side");
  await side.getByRole("radio",{name:"Closed box",exact:true}).click();
  await side.getByRole("radio",{name:"Closed box",checked:true}).waitFor();
  await side.getByRole("radiogroup",{name:"Shape"}).press("ArrowRight");
  await page.waitForFunction(() => window.fluiddraw.document().parts[0].tank.shape === "vertical");
  await side.getByRole("radio",{name:"Cone bottom"}).click();
  await side.getByLabel("Double wall",{exact:true}).check();
  await page.locator("#undo").click();
  await page.waitForFunction(() => !window.fluiddraw.document().parts[0].tank.doubleWall &&
    window.fluiddraw.document().parts[0].tank.shape === "cone");
  await page.locator("#redo").click();
  const cap = side.getByLabel("Capacity",{exact:true});
  await cap.fill("5000 gal");
  await cap.press("Enter");
  await side.getByLabel("Show the capacity on the drawing").check();
  const capacity = page.locator("#marks text").filter({hasText:"5000 gal"});
  await capacity.waitFor();
  await page.locator("#undo").click();
  await capacity.waitFor({state:"detached"});
  assert.equal(await page.evaluate(() => window.fluiddraw.document().parts[0].tank.capacity),"5000 gal");
  await page.locator("#undo").click();
  await page.waitForFunction(() => !window.fluiddraw.document().parts[0].tank.capacity);
  await page.locator("#redo").click();
  await page.locator("#redo").click();
  await capacity.waitFor();
  const actual = await page.evaluate(() => window.fluiddraw.document());
  assert.equal(actual.parts[0].tank.doubleWall,true);
  assert.deepEqual(actual.lines[0].from,{part:"tank",port:"right"});
  assert.deepEqual(actual.parts[0].tank.ports.find(p => p.name === "right").place,2);
  // A browser can still hold the removed units choice. The drawing keeps the typed unit.
  await page.evaluate(() => localStorage.setItem("fluiddraw-units","metric"));
  await page.reload();
  await page.locator("#marks text").filter({hasText:"5000 gal"}).waitFor();
  await page.getByRole("button",{name:"Text box",exact:true}).click();
  await click([-70,-60]);
  await side.getByLabel("Text",{exact:true}).fill("Skid A");
  await side.getByLabel("Text",{exact:true}).press("Tab");
  await side.getByRole("button",{name:"Bottom right"}).click();
  await side.getByLabel("Line style").selectOption("none");
  const note = page.locator("[data-note-id] > rect"), label = page.locator("[data-note-id] > text");
  await page.locator('[data-note-id] > rect[stroke="none"]').waitFor({state:"attached"});
  await page.locator("#undo").click();
  await page.waitForFunction(() => {
    const n = window.fluiddraw.document().notes[0];
    return !n.noOutline && n.textPosition === "bottom-right";
  });
  await page.locator("#undo").click();
  await page.waitForFunction(() => window.fluiddraw.document().notes[0].textPosition === "top-left");
  await page.locator("#redo").click();
  await page.locator("#redo").click();
  await page.locator('[data-note-id] > rect[stroke="none"]').waitFor({state:"attached"});
  const trigger = side.getByRole("button",{name:"Choose fill color",exact:true});
  const pop = page.getByRole("dialog",{name:"Fill color choices"});
  const fill = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    return note.evaluate(el => getComputedStyle(el).fill);
  };
  await trigger.click();
  await pop.getByRole("button",{name:"Blue",exact:true}).hover();
  const preview = await fill();
  assert.notEqual(preview,"none");
  assert.equal(await page.evaluate(() => window.fluiddraw.document().notes[0].fill),"none");
  await pop.getByRole("button",{name:"Blue",exact:true}).focus();
  await page.keyboard.press("Escape");
  assert.equal(await fill(),"none");
  await trigger.click();
  await pop.getByRole("button",{name:"Blue",exact:true}).click();
  assert.equal(await fill(),preview);
  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"Light theme"}).click();
  assert.notEqual(await fill(),preview);
  await trigger.click();
  const picker = pop.locator('input[type="color"]');
  await picker.fill("#9465a2");
  assert.equal(await fill(),"rgb(148, 101, 162)");
  await pop.getByRole("button",{name:"Use custom color"}).click();
  assert.equal(await page.evaluate(() => window.fluiddraw.document().notes[0].fill),"#9465a2");
  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"Dark theme"}).click();
  assert.equal(await fill(),"rgb(148, 101, 162)");
  await page.locator("#undo").click();
  assert.equal(await fill(),preview);
  await page.locator("#redo").click();
  await trigger.click();
  await pop.getByRole("button",{name:"Use #9465a2"}).waitFor();
  await pop.getByRole("button",{name:"No fill"}).click();
  await side.getByRole("button",{name:"Close (Esc)"}).click();
  await side.waitFor({state:"hidden"});
  const center = await label.evaluate(el => {
    const b = el.getBBox();
    return [b.x+b.width/2,b.y+b.height/2];
  });
  await click(center);
  await side.getByRole("button",{name:"Bottom right",pressed:true}).waitFor();
  await page.locator("#brand").click();
  await page.getByRole("menuitem",{name:"Drawing settings"}).click();
  await page.getByRole("button",{name:"Fluids",exact:true}).click();
  await page.getByRole("button",{name:"Choose line color for water",exact:true}).click();
  const fluids = page.getByRole("dialog",{name:"Line color for Water choices"});
  await fluids.getByRole("button",{name:"Purple",exact:true}).hover();
  const wire = page.locator("#lines .line").first();
  const purple = await wire.evaluate(el => getComputedStyle(el).stroke);
  await fluids.getByRole("button",{name:"Purple",exact:true}).click();
  await page.waitForFunction(color => getComputedStyle(document.querySelector("#lines .line")).stroke === color,purple);
});

test("Every connection touches its wall or its open-basin inlet",async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await open(page);
  const problems = await page.evaluate(async () => {
    const {symbol,svg} = await import("/src/editor/symbol.ts");
    const {tankLooks} = await import("/src/core/tank-looks.ts");
    const {partType} = await import("/src/core/parts.ts");
    const {defaultTank,tankBounds} = await import("/src/core/part-geometry.ts");
    const probe = svg("svg",{width:100,height:100});
    document.body.append(probe);
    const faults = [];
    for (const [width,height] of [[2,2],[5,7],[12,4],[4,12],[40,3],[3,40]]) {
      const {x0,y0,x1,y1} = tankBounds({width,height});
      const ports = defaultTank.ports.flatMap(({side}) => {
        const vertical = side === "left" || side === "right", result = [];
        for (let at = vertical ? y0 : x0; at <= (vertical ? y1 : x1); at+=10)
          result.push({side,place:at/10,name:side+at});
        return result;
      });
      for (const shape of Object.keys(tankLooks)) for (const doubleWall of [false,true]) {
        const type = partType({type:"tank",tank:{...defaultTank,width,height,shape,doubleWall,ports}});
        const drawing = symbol(type,"custom");
        probe.replaceChildren(drawing);
        const shell = drawing.querySelector("path"), leads = [...drawing.querySelectorAll("polyline")];
        for (const p of type.ports) {
          const at = new DOMPoint(...p.at);
          if (shell.isPointInStroke(at)) continue;
          const attached = leads.filter(l => l.points[0].x === at.x && l.points[0].y === at.y);
          const open = shape === "basin" && p.direction[1] === -1;
          if (!attached.some(l => {
            const end = l.points[l.points.length-1];
            return shell.isPointInStroke(end) || (open && end.x === at.x && end.y > at.y && end.y < y1);
          })) faults.push({width,height,shape,doubleWall,port:p.name});
        }
        const level = leads.at(-1), liquidWall = doubleWall ? drawing.querySelectorAll("path")[1] : shell;
        for (const end of level.points) if (!liquidWall.isPointInStroke(end))
          faults.push({width,height,shape,doubleWall,level:[end.x,end.y]});
      }
    }
    probe.remove();
    return faults;
  });
  assert.deepEqual(problems,[]);
});

test("Save every tank look at three proportions with both walls and themes",async t => {
  const {renderSvg} = await server.ssrLoadModule("/src/core/svg.ts");
  const {read} = await server.ssrLoadModule("/src/core/file.ts");
  const {tankLooks} = await server.ssrLoadModule("/src/core/tank-looks.ts");
  const page = await browser.newPage({viewport:{width:1400,height:960},deviceScaleFactor:1.5});
  t.after(() => page.close());
  await mkdir(dir,{recursive:true});
  for (const theme of ["light","dark"]) {
    const tiles = [];
    for (const [width,height] of [[6,8],[4,12],[14,4]]) for (const doubleWall of [false,true]) {
      for (const [shape,title] of Object.entries(tankLooks)) {
        const tank = {width,height,shape,doubleWall,use:"holds-water",ports:[
          {name:"feed",side:"top",place:1},{name:"out",side:"right",place:1}]};
        const file = read(JSON.stringify({format:"fluiddraw",version:1,title,parts:[{id:"t",type:"tank",at:[0,0],name:"WT-001",tank}],
          lines:[{id:"feed",fluid:"water",from:{part:"t",port:"feed"},to:{point:[10,-height*5-20]}},
            {id:"out",fluid:"water",from:{part:"t",port:"out"},to:{point:[width*5+20,10]}}]}));
        assert.ok(file.ok,JSON.stringify(file.problems));
        tiles.push({id:[theme,shape,width+"x"+height,doubleWall ? "double" : "single"].join("-"),title,
          svg:renderSvg(file.file,undefined,theme),caption:width+" × "+height+" · "+(doubleWall ? "Double wall" : "Single wall")});
      }
    }
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:repeat(7,1fr);font:13px Arial;background:'+
      (theme === "dark" ? '#131312;color:#eceae6' : '#fafaf9;color:#1b1a18')+
      '}figure{margin:0;height:160px;text-align:center;padding:3px}svg{width:100%;height:121px;display:block}small{display:block}</style>'+
      tiles.map(tile => '<figure id="'+tile.id+'">'+tile.svg+'<figcaption>'+tile.title+'<small>'+tile.caption+'</small></figcaption></figure>').join(""));
    await page.screenshot({path:join(dir,theme+"-overview.png"),fullPage:true});
    for (const tile of tiles) await page.locator("#"+tile.id).screenshot({path:join(dir,tile.id+".png")});
  }
});

test("Compare makes text boxes and outlines gray, and only the changed part keeps its color", async t => {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  t.after(() => page.close());
  await open(page);
  const file = {format:"fluiddraw",version:1,
    parts:[{id:"a",type:"ball-valve",at:[0,0]},{id:"b",type:"ball-valve",at:[200,0]}],
    lines:[{id:"l",from:{part:"a",port:"b"},to:{part:"b",port:"a"}}],
    states:[{id:"s1",name:"Default State",set:{}},{id:"s2",name:"Drain",set:{b:"closed"}}],
    drawingNotes:[{id:"n1",kind:"rectangle",at:[-60,-80],width:340,height:160,text:"Skid"},{id:"n2",kind:"text",at:[0,120],width:80,height:30,text:"Bypass"}]};
  await page.locator("#file-input").setInputFiles({name:"compare.fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(() => window.fluiddraw.document().parts.length === 2);
  await page.getByRole("button",{name:"Compare",exact:true}).click();
  await page.locator(".differ-label").first().waitFor();
  const gray = (selector,name) => page.locator(selector).evaluateAll((list,name) => {
    const probe = document.createElement("i"); probe.style.color = "var(--control)"; document.body.append(probe);
    const color = getComputedStyle(probe).color; probe.remove();
    return list.map(n => getComputedStyle(n)[name] === color);
  },name);
  assert.deepEqual(await gray(".drawing-note rect","stroke"),[true,true]);
  assert.deepEqual(await gray("#parts > .part","color"),[true,false]);
});
