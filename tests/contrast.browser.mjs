import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {test} from "node:test";
import {chromium} from "playwright-core";
import {createServer} from "vite";
import {measure} from "./contrast-measure.mjs";
import {monochrome,renderedPairs} from "./contrast-pixels.mjs";
import {drawings} from "./contrast-drawings.mjs";

const dir = ".sbtmp", viewport = {width:1440,height:900};
function luminance(hex) {
  const linear = hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255)
    .map(v=>v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
  return linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
}
function ratio(a,b) {
  const [lo,hi] = [luminance(a),luminance(b)].sort((x,y)=>x-y);
  return (hi+0.05)/(lo+0.05);
}
async function importFile(page,file) {
  await page.locator("#file-input").setInputFiles({name:file.title+".fluid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
  await page.waitForFunction(title=>document.querySelector("#title").value===title,file.title);
  await page.locator("#zoom-fit").click();
}
const button = (scope,name)=>scope.getByRole("button",{name,exact:true});
async function settled(page) {
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
async function exportPage(browser,xml) {
  const page = await browser.newPage({viewport});
  await page.setContent('<style>body{margin:0;background:white}body>svg{display:block;width:100vw;height:100vh}</style>'+xml);
  return page;
}

test("rendered contrast, focus, targets and monochrome states",async t=>{
  await mkdir(dir,{recursive:true});
  await writeFile(dir+"/contrast.json",JSON.stringify({complete:false,status:"Running"}));
  await writeFile(dir+"/contrast.md","# FluidDraw contrast\n\nMeasurement in progress.\n");
  const server = await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  t.after(()=>server.close()); await server.listen();
  const data = await drawings(server), url = server.resolvedUrls.local[0];
  const browser = await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  t.after(()=>browser.close());
  let downloadedPdf;
  const pairs = new Map(), targets = new Map(), shapes = [], exempt = new Set(), issues = new Set(), views = new Set();
  async function scan(page,view,scope="body",focus=true) {
    await settled(page);
    const read = async selector=>{
      const m = await page.evaluate(measure,{scope:selector,focus});
      await settled(page);
      const pipes=view.endsWith("Fluid and note palettes") && selector===scope;
      const rendered=await renderedPairs(page,selector,{pipes});
      if (pipes) for (const kind of ["rendered pipe","rendered idle pipe"]) {
        assert.equal(new Set(rendered.filter(r=>r.kind===kind).map(r=>r.item)).size,data.palette.fluids.length,view+" "+kind);
      }
      for (const row of [...m.rows,...rendered]) {
        const key = [view,row.fg,row.bg,row.needed].join("|");
        const pair = pairs.get(key) ?? {view,foreground:row.fg,background:row.bg,ratio:ratio(row.fg,row.bg),
          needed:row.needed,items:new Set()};
        pair.pass = pair.ratio>=pair.needed;
        pair.items.add(row.kind+" "+row.item);
        pairs.set(key,pair);
      }
      for (const control of m.targetsChecked) targets.set(JSON.stringify([view,control]),{view,...control});
      m.exemptions.forEach(s=>exempt.add(view+" / "+s));
      m.issues.forEach(s=>issues.add(view+" / "+s));
      return m.rows.length;
    };
    assert.ok(await read(scope),"No measurements in "+view);
    views.add(view);
    // Visit the rest of long lists (including shortcuts and the symbol inspector).
    const scrolls = await page.locator(scope).evaluate(root=>[root,...root.querySelectorAll("*")].filter(el=>
      el.clientHeight>0 && el.scrollHeight>el.clientHeight+4 && /auto|scroll/.test(getComputedStyle(el).overflowY)
    ).map((el,i)=>{el.dataset.contrastScroll=String(i);return {i,top:el.scrollTop,height:el.clientHeight,max:el.scrollHeight-el.clientHeight};}));
    for (const {i,top,height,max} of scrolls) {
      const sel='[data-contrast-scroll="'+i+'"]', box=page.locator(sel);
      try {
        for (let y=0;y<max+Math.max(height-30,height/2);y+=Math.max(height-30,height/2)) {
          const next=Math.min(y,max);
          if (next!==top) {
            await box.evaluate((el,y)=>{el.scrollTop=y;},next);
            await read(sel);
          }
        }
      } finally {if (await box.count()) await box.evaluate((el,y)=>{el.scrollTop=y;delete el.dataset.contrastScroll;},top);}
    }
  }
  async function report(error) {
    const rows = [...pairs.values()].map(p=>({...p,items:[...p.items].sort()}));
    const failures = rows.filter(p=>!p.pass).length+issues.size+Number(!!error);
    const result = {complete:!error,views:[...views],failures,targets:[...targets.values()],shapes,issues:[...issues],exemptions:[...exempt],pairs:rows};
    if (error) result.interrupted=error.message;
    await writeFile(dir+"/contrast.json",JSON.stringify(result,null,2));
    const cell = s=>String(s).replaceAll("|","\\|").replaceAll("\n"," ");
    await writeFile(dir+"/contrast.md",["# FluidDraw contrast", "",
      (error ? "Incomplete run. " : "")+failures+" failures in "+views.size+" views. "+rows.length+" distinct measured pairs.",
      "","This report measures the requested visual criteria in the [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/). The level AA checks cover text, non-text contrast, use of color, visible focus, unobscured focus, and minimum target size.",
      "",targets.size+" control measurements cover target size or spacing. "+shapes.length+" pairs of part positions differ after state colors are removed.",
      "","Run `npm run contrast` with Chrome and Python with PyMuPDF installed. The test opens the editor at 1440 by 900 CSS pixels. It reads computed paint and opacity groups, samples adjacent surfaces at Scalable Vector Graphics (SVG) edges, and checks screenshot pixels behind text, along each fluid color, and inside native controls. MuPDF reads the exported Portable Document Format (PDF) pages.",
      "","Tinted note boxes and paper-colored interiors are backgrounds for their borders and contents. Joined strokes share an outer edge. Compare, Find, and pipes without flow are included in the contrast checks.",
      "","Form fields and color swatches need a visible boundary. Buttons identified by a visible action label or pictogram are checked by that label or pictogram. The test focuses visible controls and checks that each indicator remains within view.",
      "","The two editing grids accept spatial input. Their target is the editable area. The report covers the built-in palettes and part library. Authors can also supply their own colors, symbols and layouts. [Target size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)",
      "","[Dark, before](main-before-dark.png) / [Dark, after](main-after-dark.png) / [Light, before](main-before-light.png) / [Light, after](main-after-light.png)",
      "","Grayscale drawings: [Custom](gray-custom.png), [ISO 1219](gray-iso1219.png), [ISA](gray-isa.png).",
      "","Export samples: [SVG palette](contrast.svg) and [PDF drawing](contrast.pdf).",
      "","Normal text requires 4.5:1. Large text, symbols, lines and focus indicators require 3:1. Ratios are tested before rounding.",
      "","| View | Foreground | Background | Ratio | Required | Result | Measured items |","|---|---|---|---:|---:|---|---|",
      ...rows.map(p=>"| "+[p.view,p.foreground,p.background,p.ratio.toFixed(3),p.needed,p.pass?"Pass":"Fail",p.items.join(", ")].map(cell).join(" | ")+" |"),
      "","## Focus and target issues","",...[...issues].map(s=>"- "+s),"","## Exemptions","",...[...exempt].map(s=>"- "+s),
      ...(error?["","Interrupted: "+error.message]:[]),""].join("\n"));
    return failures;
  }
  try {
    const calibration=await browser.newPage({viewport});
    await calibration.setContent(`<style>body{margin:0;background:#fff}button{padding:0}
      .tiny{width:12px;height:12px}.tiny:focus-visible{outline:none}
      #under,#over{position:absolute;left:0;top:110px;width:200px;height:40px}
      #under{background:#400}#over{background:rgb(0 0 0 / 50%);color:#fff}</style>
      <button class="tiny" id="first"></button><button class="tiny"></button><button disabled>Inactive</button>
      <svg width="280" height="85"><rect width="280" height="85" fill="white"/>
      <line class="line" id="invisible-pipe" x1="5" x2="270" y1="8" y2="8" stroke="white" stroke-width="2"/>
      <g opacity=".5"><rect x="5" y="20" width="220" height="52" fill="black"/>
      <text x="12" y="48" fill="white" fill-opacity=".5">Translucent label</text></g></svg>
      <div id="under"></div><div id="over">Overlapping panel</div>
      <div style="overflow:hidden;width:50px;height:32px;margin:80px">
        <button id="clipped" style="width:50px;height:32px;outline:2px solid black;outline-offset:2px">Clip</button>
      </div>`);
    const check=await calibration.evaluate(measure,{scope:"body",focus:true});
    assert.ok(check.rows.some(r=>r.item==="invisible-pipe" && r.fg===r.bg));
    assert.ok(check.rows.some(r=>r.kind==="drawing text" && r.fg==="#bfbfbf" && r.bg==="#808080"));
    assert.ok(check.issues.includes("Missing focus ring: first") && check.issues.includes("Target spacing: first"));
    assert.ok(check.exemptions.some(s=>s.includes("Inactive")));
    assert.ok(check.issues.includes("Clipped focus ring: clipped"));
    const pixels=await renderedPairs(calibration,"body",{pipes:true});
    assert.ok(pixels.some(r=>r.kind==="rendered pipe" && r.fg==="#ffffff" && r.bg===r.fg));
    assert.ok(pixels.some(r=>r.item==="Overlapping panel" && r.bg==="#220000" && r.fg==="#ffffff"));
    await calibration.close();
    for (const theme of ["dark","light"]) {
      const page = await browser.newPage({viewport,reducedMotion:"reduce"});
      page.setDefaultTimeout(8000);
      const errors=[]; page.on("pageerror",e=>errors.push(e.message));
      await page.goto(url);
      await page.getByRole("button",{name:"Open the sample drawing"}).click();
      await page.waitForFunction(()=>window.fluiddraw?.document().parts.length);
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox",{name:"Theme",exact:true}).selectOption(theme);
      await page.keyboard.press("Escape");
      await page.mouse.move(500,46);
      await page.locator("#toast").waitFor({state:"hidden"});
      await page.screenshot({path:dir+"/main-after-"+theme+".png"});
      const audit = (view,scope,focus)=>scan(page,theme+" / "+view,scope,focus);
      const escape=()=>page.keyboard.press("Escape");
      await audit("Main");
      await page.locator("#library .tile").filter({hasText:"Automated three-way ball valve"}).hover();
      await audit("Library hover","#library");
      for (const {id} of data.styles) {
        await importFile(page,data.gallery(id));
        await page.keyboard.press("Control+Backslash");
        await page.waitForFunction(()=>document.body.classList.contains("bare"));
        await page.locator("#canvas").focus(); await page.keyboard.press("f");
        await audit("Part positions "+id,"#stage",false);
        const signatures = await page.locator("#parts .part>.symbol").evaluateAll(monochrome);
        assert.equal(signatures.length,data.entries.length);
        for (const [i,e] of data.entries.entries()) {
          for (let j=i-1;j>=0 && data.entries[j].type===e.type;j--) {
            assert.notEqual(signatures[i],signatures[j],id+" "+e.type.name+" "+e.pos.id+" and "+data.entries[j].pos.id);
            shapes.push({theme,style:id,part:e.type.type,positions:[data.entries[j].pos.id,e.pos.id]});
          }
        }
        if (theme==="light") {
          await page.locator("#toast").waitFor({state:"hidden"});
          const mono=await page.addStyleTag({content:"html{filter:grayscale(1)}"});
          await page.screenshot({path:dir+"/gray-"+id+".png"});
          await mono.evaluate(n=>n.remove());
        }
        await page.keyboard.press("Control+a");
        await page.locator("#parts .part.selected").first().waitFor();
        await audit("Selected positions "+id,"#stage",false);
        if (id==="custom") {
          await page.keyboard.press("Control+c");
          await page.locator("#toast").filter({hasText:"Copied"}).waitFor();
          await audit("Copy toast","#toast",false);
        }
        await page.keyboard.press("Escape"); await page.keyboard.press("Control+Backslash");
      }
      await importFile(page,data.palette);
      assert.equal(await page.locator("[data-note-id]").count(),data.palette.drawingNotes.length);
      await page.locator("#flow-button").click();
      await page.locator(".flow-arrow").first().waitFor({state:"attached"});
      assert.equal(await page.locator('#lines .line[stroke="var(--control)"]').count(),data.palette.fluids.length);
      const endFills=await page.locator("#marks>polygon").evaluateAll(nodes=>nodes.map(el=>{
        const s=getComputedStyle(el);return s.fill===s.stroke ? "solid" : "hollow";
      }));
      for (const shape of ["solid","hollow"]) assert.equal(endFills.filter(f=>f===shape).length,data.palette.fluids.length);
      await audit("Fluid and note palettes");
      const xy = p=>page.evaluate(x=>window.fluiddraw.toScreen(x),p);
      await page.mouse.click(...await xy([268,144]));
      const fill = page.getByRole("button",{name:/choose .*fill/i}).first();
      await fill.click();
      await audit("Fill choices",".color-pop:popover-open");
      await escape();
      await button(page,"Choose line color").click(); await audit("Outline choices",".color-pop:popover-open"); await escape();
      await page.mouse.click(...await xy([268,144]),{button:"right"}); await audit("Note menu",".menu"); await escape();
      await importFile(page,data.plant);
      await page.locator(".false-ring").first().waitFor({state:"attached"});
      await page.emulateMedia({reducedMotion:"no-preference"});
      await page.locator(".flow-beads").first().waitFor({state:"attached"});
      await audit("Flow, level, junction and loose ends");
      await page.emulateMedia({reducedMotion:"reduce"});
      for (const [name,selector] of [["Main menu","#brand"],["Drawings","#drawings-button"],["State menu","#states .tab.on"],["Export menu","#export-button"]]) {
        await page.locator(selector).click();
        await audit(name,".menu"); await escape();
      }
      await page.locator("#brand").click();
      await page.getByRole("menuitem",{name:"Drawing settings"}).click();
      for (const tab of ["Names","Numbers","Fluids","Units and values","Symbols"]) {
        await button(page.locator(".settings nav"),tab).click();
        await audit("Drawing settings "+tab,".settings");
      }
      await escape();
      await button(page,"Compare").click();
      await page.locator(".differ-label").first().waitFor(); await audit("Compare"); await escape();
      await page.locator("#find-button").click();
      await page.getByPlaceholder("Search this schematic").fill("tank");
      await page.locator(".found-mark").first().waitFor(); await audit("Find"); await escape();
      await page.locator("#zoom-fit").click();
      await page.mouse.move(...await xy([40,0]));
      await page.locator("#parts .part.hover").waitFor(); await audit("Hover","#stage",false);
      await page.mouse.click(...await xy([40,0]),{button:"right"});
      await audit("Part menu",".menu"); await escape();
      const context = async (point,name)=>{
        await page.mouse.click(...await xy(point),{button:"right"});
        await audit(name+" menu",".menu");
      };
      await context([-70,0],"Junction"); await escape();
      await context([40,80],"Drawing"); await page.locator('.menu [data-key="add-part"]').click();
      await audit("Add part submenu",".menu"); await escape();
      await context([0,0],"Line"); await escape();
      await page.locator("#line-fluid").click(); await audit("Fluid menu",".menu"); await escape();
      await button(page.locator("#side"),"Copy line data").click();
      await page.locator("#copy-message").waitFor();
      await page.locator("#copy-target").focus(); await page.locator("#copy-target").click();
      await audit("Copy destination menu",".menu"); await escape(); await page.locator("#copy-done").click();
      await page.locator("#find-button").click();
      await page.getByPlaceholder("Search this schematic").fill("Feed tank"); await page.locator(".find-result").first().click();
      const level=page.getByLabel("Level in Normal",{exact:true});
      await level.fill("101"); await level.press("Enter");
      await page.locator(".level-error:not(:empty)").waitFor(); await audit("Properties error","#side");
      await page.getByRole("textbox",{name:"Capacity",exact:true}).focus();
      await page.locator(".unit-pair").first().waitFor(); await audit("Units","#side");
      await page.getByRole("tab",{name:"Stopped",exact:true}).click();
      assert.ok(await button(page.locator("#side"),"Same as Normal").isDisabled());
      await audit("Inherited level and disabled control","#side");
      await page.getByRole("tab",{name:"Normal",exact:true}).click();
      await page.locator("#options-button").click();
      await audit("Options",".window");
      const grid=page.getByLabel("Show the grid",{exact:true});
      await grid.uncheck(); await audit("Unchecked option",".options-general"); await grid.check();
      await button(page.locator(".window"),"Shortcuts").click(); await audit("Shortcut editor",".window"); await escape();
      await page.locator("#brand").click(); await page.getByRole("menuitem",{name:"Shortcuts"}).click();
      await audit("Shortcut list",".shortcut-window"); await escape();
      await page.locator("#revisions-button").click();
      await button(page.locator("#side"),"Save revision 2").click();
      await page.locator(".notice").filter({hasText:"Saved revision 2."}).waitFor();
      await audit("Saved revision notice","#toasts");
      const first=page.locator("#side section").filter({has:page.getByRole("heading",{name:"Revision 1",exact:true})});
      await button(first,"Compare").click();
      await page.locator(".revision-badge.added").first().waitFor();
      const badges=[];
      for (const kind of ["added","removed","changed"]) {
        badges.push(await page.locator(".revision-badge."+kind+" path").first().getAttribute("d"));
      }
      assert.equal(new Set(badges).size,3,"Revision marks must differ in geometry");
      await audit("Revision comparison"); await button(page.locator("#side"),"File text").click();
      await audit("Revision text differences","#side"); await escape();
      for (const format of ["PDF","DEXPI","DEXPI, older Proteus XML form","EPANET simulation (.inp)"]) {
        await page.locator("#export-button").click(); await page.getByRole("menuitem",{name:format,exact:true}).click();
        await audit(format+" options",".window");
        if (format==="PDF") {
          const pending = page.waitForEvent("download"); await button(page.locator(".window"),"Download").click();
          const downloaded=await pending, bytes=await readFile(await downloaded.path());
          assert.ok(bytes.subarray(0,5).equals(Buffer.from("%PDF-")));
          if (theme==="light") {downloadedPdf=bytes;await writeFile(dir+"/contrast.pdf",bytes);}
          await audit("Export result",".window");
        }
        await escape();
      }
      await importFile(page,data.assembly);
      const module = page.locator("#parts>.part").first(), r = await module.boundingBox();
      await page.mouse.click(r.x+r.width/2,r.y+r.height/2,{button:"right"});
      await page.getByRole("menuitem",{name:"Open schematic"}).waitFor();
      await audit("Child schematic menu",".menu"); await escape();
      await page.evaluate(async type=>{
        const {keepSymbol,mySymbolsStore}=await import("/src/editor/my-symbols-actions.ts");
        await keepSymbol(mySymbolsStore,type); document.dispatchEvent(new Event("my-symbols-changed"));
      },JSON.parse(await readFile("examples/heat-exchanger.fluid.json","utf8")).library.types[0]);
      await page.locator(".my-symbols summary").click();
      await page.locator(".my-symbols .tile").first().click({button:"right"}); await audit("Saved symbol menu",".menu"); await escape();
      // Exercise the warning through the failed save path in this isolated browser.
      await page.evaluate(()=>{
        const transact=IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction=function(stores,mode,...rest) {
          if (mode==="readwrite") throw new DOMException("Test quota reached","QuotaExceededError");
          return transact.call(this,stores,mode,...rest);
        };
      });
      await page.locator("#title").fill("Unsaved module");
      await page.locator("#title").press("Enter");
      await page.locator(".notice.warn").waitFor();
      await audit("Storage warning",".notice.warn");
      await page.locator("#new-symbol").click();
      await page.getByRole("application",{name:"Symbol editing grid"}).waitFor(); await audit("Symbol editor",".symbol-editor");
      assert.deepEqual(errors,[]); await page.close();
    }
    const {renderSvg}=await server.ssrLoadModule("/src/core/svg.ts");
    const {pdfExport}=await server.ssrLoadModule("/src/core/export/pdf.ts");
    const {flowOf}=await server.ssrLoadModule("/src/core/flow.ts");
    for (const source of [data.plant,data.palette,...data.styles.map(s=>data.gallery(s.id))]) {
      const file=data.parsed(source), state=file.states[0].id;
      const xml=renderSvg(file,state,"light",undefined,undefined,flowOf(file,state));
      if (source===data.palette) await writeFile(dir+"/contrast.svg",xml);
      const sheet=await exportPage(browser,xml);
      await scan(sheet,"SVG / "+file.title,"body",false); await sheet.close();
      // Read the emitted PDF with the independent reader used by the PDF suite.
      const bytes=source===data.plant ? downloadedPdf : pdfExport(file,{date:new Date(2026,0,1),states:[state],flow:true}).bytes;
      assert.ok(bytes,"The light-theme PDF download is missing");
      const script='import sys,json,pymupdf as m; d=m.open(stream=sys.stdin.buffer.read(),filetype="pdf"); print(json.dumps([p.get_svg_image(text_as_path=False) for p in d]))';
      const pages=JSON.parse(execFileSync(process.env.PYTHON ?? "python",["-c",script],{input:bytes,maxBuffer:32*1024*1024}));
      for (const [i,svg] of pages.entries()) {
        const sheet=await exportPage(browser,svg);
        await scan(sheet,"PDF / "+file.title+" / "+(i+1),"body",false); await sheet.close();
      }
    }
  } catch (error) {await report(error);throw error;}
  assert.equal(await report(),0,"See .sbtmp/contrast.md");
});

