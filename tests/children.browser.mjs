import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { settledView } from "./settled.mjs";

let server,browser,url,source,parent,large;
before(async()=>{
  server=await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
  await server.listen();url=server.resolvedUrls.local[0];
  const {read,write}=await server.ssrLoadModule("/src/core/file.ts");
  const {saveRevision}=await server.ssrLoadModule("/src/core/revision.ts");
  const {makeUse}=await server.ssrLoadModule("/src/core/child.ts");
  const load=data=>{
    const result=read(JSON.stringify({format:"fluiddraw",version:1,...data}));
    assert.ok(result.ok,JSON.stringify(result.problems));return result.file;
  };
  const skid=saveRevision(load({title:"Filter skid",parts:[{id:"v",type:"ball-valve",name:"Skid valve",at:[0,0]}],
    lines:[{id:"in",from:{point:[-70,0],parentPort:{id:"entry",name:"Inlet"}},to:{part:"v",port:"a"},fluid:"water"}],
    states:[{id:"s1",name:"Filtering",set:{v:"open"}},{id:"s2",name:"Isolated",set:{v:"closed"}},
      ...Array.from({length:9},(_,i)=>({id:"cycle"+i,name:"Cleaning cycle "+(i+1),set:{}}))]}),{label:"3"});
  source=write(skid);
  const root=load({title:"Water system",parts:[{id:"pump",type:"pump",name:"Feed pump",at:[-240,0]},
    {id:"near",type:"pressure-gauge",name:"Test gauge",at:[0,70]}]});
  const block=makeUse(root,skid,"3","A",[0,0],"Filter skid A");
  parent=write({...root,doc:{...root.doc,parts:[...root.doc.parts,block],lines:[{id:"feed",from:{part:"pump",port:"out"},
    to:{part:"A",port:"entry"},bends:[],fluid:"water"}]}});
  const base=load({title:"Find performance"});
  const parts=Array.from({length:300},(_,i)=>({id:"v"+i,type:"ball-valve",name:"Valve "+i,at:[100*(i%20),100*Math.floor(i/20)]}));
  const uses=Array.from({length:30},(_,i)=>{
    const child=saveRevision(load({title:"Module "+i,parts}),{label:"1"});
    return makeUse(base,child,"1","u"+i,[240*(i%6),160*Math.floor(i/6)],"Module "+i);
  });
  large=write({...base,doc:{...base.doc,parts:uses}});
  browser=await chromium.launch({channel:process.env.FLUIDDRAW_BROWSER_CHANNEL ?? "chrome"});
  const warmup=await browser.newPage();
  try {await open(warmup);await warmup.getByRole("button",{name:"Find",exact:true}).click();await warmup.getByLabel("Find parts").waitFor();}
  finally {await warmup.close();}
});
after(async()=>{await browser?.close();await server?.close();});
async function open(page) {
  await page.goto(url);await page.waitForFunction(()=>window.fluiddraw && !document.body.classList.contains("loading"));
}
const upload=async(page,input,body,title)=>{
  await page.locator(input).setInputFiles({name:"drawing.fluid.json",mimeType:"application/json",buffer:Buffer.from(body)});
  if (title) await page.waitForFunction(title=>JSON.parse(window.fluiddraw.text()).title===title,title);
};
async function find(page,text) {
  await page.keyboard.press("Control+f");
  const field=page.getByRole("searchbox",{name:"Find parts"});await field.fill(text);
  await field.press("Enter");
}
async function shot(page,name) {
  const dir=process.env.FLUIDDRAW_REVIEW_DIR;
  if (dir) {await mkdir(dir,{recursive:true});await page.screenshot({path:join(dir,name+".png"),animations:"disabled"});}
}
test("Check a drawing without children and select a loose pipe",async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  await open(page);
  const check=async()=>{await page.locator("#brand").click();await page.getByRole("menuitem",{name:"Check drawing"}).click();};
  const dialog=page.getByRole("dialog",{name:"Drawing check"});
  await check();
  await dialog.getByText("No problems found.",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  await upload(page,"#file-input",JSON.stringify({format:"fluiddraw",version:1,title:"Loose pipe",
    lines:[{id:"pipe",from:{point:[0,0]},to:{point:[100,0]}}]}),"Loose pipe");
  assert.equal(await page.locator(".child-problems").isVisible(),false);
  await check();
  await dialog.getByRole("button",{name:/from end/}).click();
  assert.equal(await dialog.isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>window.fluiddraw.selection()),["pipe"]);
});
for (const [width,height] of [[800,600],[1440,900]]) test("Insert, expand, navigate and overwrite a child at "+width+" by "+height,async t=>{
  const context=await browser.newContext({viewport:{width,height}});t.after(()=>context.close());
  const page=await context.newPage(), errors=[];page.on("pageerror",e=>errors.push(e.message));page.setDefaultTimeout(7000);
  await open(page);await upload(page,"#file-input",source,"Filter skid");await upload(page,"#file-input",parent,"Water system");
  const side=page.locator("#side"), canvas=page.locator("#canvas");
  const issues=page.locator(".child-problems");
  await issues.waitFor();
  for (const libraryOpen of [true,false]) {
    if (!libraryOpen) await page.keyboard.press("p");
    await page.waitForFunction(open=>document.body.classList.contains("no-library")!==open,libraryOpen);
    const overlap=await issues.evaluate(node=>{
      const a=node.getBoundingClientRect();
      return ["#new-symbol","#library-show","#states","#view"].some(id=>{
        const b=document.querySelector(id).getBoundingClientRect();
        return b.width && b.height && a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom;
      });
    });
    assert.equal(overlap,false);
    await issues.click();
    await page.getByRole("dialog",{name:"Drawing check"}).getByRole("button",{name:"Close (Esc)"}).click();
  }
  await canvas.focus(); await page.keyboard.press("p");
  const tile=page.locator(".child-library").getByRole("button",{name:"Filter skid",exact:true});
  await tile.dragTo(page.locator("#stage"),{targetPosition:{x:width*0.65,y:height*0.65}});
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===4);
  await side.getByLabel("Use name").fill("Filter skid B");await side.getByLabel("Use name").press("Enter");
  // Commit a state and click Show as before the next animation frame.
  await page.waitForFunction(()=>document.querySelector('#side input[aria-label="Use name"]')?.value==="Filter skid B");
  await side.evaluate(panel=>{
    const pick=panel.querySelector('select[aria-label="Default State"]');
    pick.value="s2";pick.dispatchEvent(new Event("change",{bubbles:true}));
    panel.querySelector('[data-key="Show as in-place"]').click();
  });
  await page.waitForFunction(()=>{
    const file=JSON.parse(window.fluiddraw.text()), id=file.parts.find(p=>p.name==="Filter skid B")?.id;
    return file.children.some(r=>r.id===id && r.states.s1==="s2" && r.display==="in-place");
  });
  await side.locator('[data-key="Show as in-place"][aria-pressed=true]').waitFor();
  await side.getByRole("button",{name:"Block",exact:true}).click();
  await page.keyboard.press("Control+f");
  const childQuery=page.getByLabel("Find parts");
  await childQuery.fill("Filter skid B / Skid valve");
  assert.match(await page.locator(".find-result small").first().textContent(),/Ball valve, closed/);
  // A result inside a block is marked at the block, and the drawing does not move to it before an arrow key.
  await page.locator(".found-mark").first().waitFor();
  await settledView(page);
  const blockView=await page.evaluate(()=>window.fluiddraw.view());
  assert.equal(await page.locator(".found-mark").count(),1);
  assert.deepEqual(await page.evaluate(()=>window.fluiddraw.view()),blockView);
  await childQuery.press("Escape");
  await find(page,"Filter skid A");
  const position=()=>page.evaluate(()=>window.fluiddraw.document().parts.find(p=>p.id==="near").at);
  const before=await position();
  await page.waitForFunction(()=>{
    const row=document.querySelector("#side .child-port-row");
    return row && row.lastElementChild.getBoundingClientRect().left-row.firstElementChild.getBoundingClientRect().right>=10;
  });
  await side.getByRole("button",{name:"In place",exact:true}).click();
  await page.waitForFunction(()=>!!document.querySelector('[data-child="A"]'));
  assert.notDeepEqual(await position(),before);
  await side.getByRole("button",{name:"Block",exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-child="A"]'));
  assert.deepEqual(await position(),before);
  await side.getByRole("button",{name:"In place",exact:true}).click();
  await find(page,"Feed pump");await page.keyboard.press("Control+ArrowRight");
  await side.getByText("Filter skid A / Skid valve",{exact:true}).waitFor();
  await side.getByText("Ball valve, open. Read-only.",{exact:true}).waitFor();
  await shot(page,"child-in-place-"+width);
  // A pipe inside the child opens the child, and the pipe is in the window.
  await page.keyboard.press("Control+f");
  await childQuery.fill("pipe");
  await page.waitForFunction(()=>document.querySelector(".find-result"));
  const inside=page.locator(".find-result").filter({hasText:"Filter skid A /"}).first();
  assert.ok(await inside.count());
  await inside.click();
  await page.getByRole("navigation",{name:"Schematic path"}).waitFor();
  await page.waitForTimeout(1000);
  const pipe=await page.locator("#lines>.line.selected").boundingBox();
  assert.ok(pipe && pipe.x+pipe.width>0 && pipe.x<width && pipe.y+pipe.height>0 && pipe.y<height);
  await page.getByRole("navigation",{name:"Schematic path"}).getByRole("button").first().click();
  await find(page,"Feed pump");await page.keyboard.press("Control+ArrowRight");
  await side.getByText("Filter skid A / Skid valve",{exact:true}).waitFor();
  await page.keyboard.press("Control+ArrowLeft");
  assert.deepEqual(await page.evaluate(()=>window.fluiddraw.selection()),["pump"]);
  await find(page,"Filter skid A");await side.getByRole("button",{name:"Open schematic",exact:true}).click();
  const path=page.getByRole("navigation",{name:"Schematic path"});
  await path.getByRole("button",{name:"Water system"}).waitFor();
  const childTabs=page.getByRole("tablist",{name:"State of the child",exact:true});
  await childTabs.waitFor();
  const openState=childTabs.getByRole("tab",{selected:true});
  await openState.click();
  assert.equal(await openState.getAttribute("aria-haspopup"),null);
  assert.equal(await page.getByRole("menu").count(),0);
  const label=page.locator("#system-state-label"), beforeScroll=await label.boundingBox();
  await childTabs.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
  assert.ok(await childTabs.evaluate(el=>el.scrollLeft>0));
  assert.deepEqual(await label.boundingBox(),beforeScroll);
  await shot(page,"child-inside-"+width);
  const inlet=page.getByRole("button",{name:"Inlet, Feed pump",exact:true});
  assert.ok(await inlet.evaluate(node=>{
    const a=node.getBoundingClientRect();
    return [...document.querySelectorAll("#parts>.part>.symbol,#marks>.name-label")].every(p=>{
      const b=p.getBoundingClientRect();
      return a.right+2<b.left || a.left>b.right+2 || a.bottom+2<b.top || a.top>b.bottom+2;
    });
  }));
  await inlet.click();
  await page.getByRole("tablist",{name:"System state",exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fluiddraw.selection()),["pump"]);
  await find(page,"Filter skid A");await side.getByRole("button",{name:"Block",exact:true}).click();
  await shot(page,"child-block-"+width);
  await canvas.focus();await page.keyboard.press("Enter");
  await path.getByRole("button",{name:"Water system"}).click();
  await page.mouse.dblclick(...await page.evaluate(()=>window.fluiddraw.toScreen([0,0])));
  await side.getByRole("button",{name:"Edit this schematic"}).click();
  await page.waitForFunction(()=>JSON.parse(window.fluiddraw.text()).title==="Filter skid" && !document.body.classList.contains("inside-child"));
  const title=page.getByLabel("The title of the drawing");
  await title.fill("Filter skid revised");await title.press("Enter");
  const linePoint=await page.evaluate(()=>window.fluiddraw.toScreen([-48,0]));
  await page.mouse.click(...linePoint);
  await side.getByRole("checkbox",{name:"Connection to the parent (from end)"}).uncheck();
  await page.getByRole("button",{name:"Revisions",exact:true}).click();
  await side.getByLabel("Revision label").fill("3");await side.getByRole("button",{name:"Save revision 3",exact:true}).click();
  const warning=page.getByRole("dialog",{name:"Revision 3 is in use"});
  await warning.getByText("Water system (2 copies)",{exact:true}).waitFor();
  await warning.getByText("Files sent to other people cannot be checked.").waitFor();
  await shot(page,"child-overwrite-"+width);
  await warning.getByRole("button",{name:"Cancel"}).click();
  await side.getByRole("button",{name:"Save revision 3",exact:true}).click();
  await warning.getByRole("button",{name:"Save as a new revision"}).click();
  await side.getByRole("heading",{name:"Revision 4",exact:true}).waitFor();
  await side.getByLabel("Revision label").fill("3");
  await side.getByRole("button",{name:"Save revision 3",exact:true}).click();
  await warning.getByText("Removed port Inlet.",{exact:true}).waitFor();
  await warning.getByRole("button",{name:"Save over revision 3"}).click();
  await page.getByRole("button",{name:"Your drawings",exact:true}).click();
  await page.locator(".drawing .open").filter({hasText:"Water system"}).click();
  await page.waitForFunction(()=>JSON.parse(window.fluiddraw.text()).title==="Water system");
  await find(page,"Filter skid A");
  await side.getByText(/changed without a new label/).waitFor();
  await side.getByRole("button",{name:"Use revision 4"}).click();
  const update=page.getByRole("dialog",{name:"Use revision 4"});
  await update.getByText("Removed port Inlet.",{exact:true}).waitFor();
  await update.getByRole("button",{name:"Use revision 4"}).click();
  await page.waitForFunction(()=>!!window.fluiddraw.document().lines[0].to.point);
  await page.waitForFunction(() => document.querySelector('#side select[aria-label="Choose revision"]')?.value === "4");
  await side.getByLabel("Choose revision").selectOption("3");
  const older=page.getByRole("dialog",{name:"Use revision 3"});
  await older.getByRole("button",{name:"Cancel"}).click();
  assert.equal(await side.getByLabel("Choose revision").inputValue(),"4");
  await canvas.focus();await page.keyboard.press("Control+z");
  await page.waitForFunction(()=>window.fluiddraw.document().lines[0].to.port==="entry");
  await upload(page,"#child-file",source);
  await page.getByRole("dialog",{name:"Insert Filter skid"}).getByRole("button",{name:"Place on drawing"}).click();
  await page.mouse.click(Math.floor(width*0.46),Math.floor(height*0.69));
  await page.waitForFunction(()=>window.fluiddraw.document().parts.length===5);
  assert.deepEqual(errors,[]);
});

for (const [width,height] of [[800,600],[1440,900]]) test("Open the shipped two-skid system at "+width+" by "+height,async t=>{
  const context=await browser.newContext({viewport:{width,height}});t.after(()=>context.close());
  const page=await context.newPage();
  await open(page);
  const sample=await readFile("examples/water-system-with-skid.fluid.json","utf8");
  await upload(page,"#file-input",sample,"Water system with filter skids");
  const pump=page.locator('[data-part-path="p5/p2"]');
  const running=await pump.innerHTML();
  assert.equal(await page.locator('[data-child="p6"]').count(),0);
  const frame=page.locator('[data-child-caption="p5"]'), block=page.locator('[data-child-caption="p6"]');
  assert.equal(await frame.locator(":scope > text").textContent(),"Filter skid A");
  assert.ok(!(await frame.textContent()).includes("Filter skid A / Pump"));
  await frame.getByText("Pump",{exact:true}).waitFor();
  const strokes=await frame.locator(":scope > polyline").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).stroke));
  assert.deepEqual(strokes,Array(2).fill(await page.locator("#lines>.line").first().evaluate(n=>getComputedStyle(n).stroke)));
  const captions=await block.locator(":scope > text").evaluateAll(nodes=>nodes.map(n=>{
    const s=getComputedStyle(n); return {text:n.textContent,size:s.fontSize,weight:s.fontWeight,color:s.fill};
  }));
  assert.deepEqual(captions.map(r=>r.text),["Filter skid B","Filter skid","Revision 3"]);
  assert.deepEqual(captions.map(r=>r.weight),["600","400","400"]);
  const font=await page.locator(".name-label").first().evaluate(n=>getComputedStyle(n).fontSize);
  assert.ok(captions.every(r=>r.size===font));
  assert.notEqual(captions[0].color,captions[1].color);
  assert.equal(captions[1].color,captions[2].color);
  await shot(page,"water-system-with-skid-"+width);
  await page.getByRole("tab",{name:"Maintenance",exact:true}).click();
  await page.waitForFunction(html=>document.querySelector('[data-part-path="p5/p2"]').innerHTML!==html,running);
  await find(page,"Filter skid A / Filter");
  await page.locator("#zoom-in").click();
  await shot(page,"water-system-skid-detail-"+width);
});

function findFixture() {
  const file=JSON.parse(parent);
  file.title="Valve search";
  file.parts.push(
    {id:"v22",type:"ball-valve",name:"WV-022",at:[600,0],makerModel:"Apex MX500",size:"2 in",length:7},
    {id:"v7",type:"ball-valve",name:"WBV-007",at:[700,0]},
    {id:"q",type:"qd-coupling",name:"Fill coupling",at:[800,0]},
    {id:"jump",type:"off-page-connector",name:"Return link",connectorName:"North header",at:[900,0]},
    {id:"start",type:"tank",name:"Filter room",at:[1000,0]},
    {id:"contains",type:"pump",name:"Pre-filter station",at:[1100,0]},
    {id:"typed",type:"filter",name:"Strainer",at:[1200,0]},
    {id:"exact",type:"tank",name:"Filter",at:[1300,0]},
    {id:"other",type:"pipe-cap",name:"Plug",makerModel:"Filter supply",at:[1400,0]});
  file.states=[{id:"s1",name:"Service",set:{v22:"closed"}},{id:"s2",name:"Washdown",set:{v22:"open"}}];
  file.drawingNotes=[{id:"note",kind:"text",at:[0,180],width:160,height:50,fill:"none",stroke:"ink",weight:1.8,
    dashed:false,textSize:14,text:"Check before draining",layer:"front"}];
  file.lines[0].pressure="150 psig";
  return JSON.stringify(file);
}

for (const [width,height] of [[800,600],[1440,900]]) {
  test("Search, preview and restore the current schematic at "+width+" by "+height,async t=>{
    const page=await browser.newPage({viewport:{width,height}});t.after(()=>page.close());
    await open(page);await upload(page,"#file-input",findFixture(),"Valve search");
    await find(page,"Feed pump");
    const snapshot=()=>page.evaluate(()=>({selection:window.fluiddraw.selection(),view:window.fluiddraw.view(),state:window.fluiddraw.stateId()}));
    // Leave the selected pump at a user-chosen pan, even under the narrow properties panel.
    await page.mouse.move(width*0.4,height*0.55);
    await page.mouse.down({button:"middle"});
    await page.mouse.move(width-48,height*0.55,{steps:8});
    await page.mouse.up({button:"middle"});
    const original=await snapshot(), dialog=page.getByRole("dialog",{name:"Find",exact:true});
    const field=dialog.getByRole("searchbox"), marked=dialog.locator('[aria-current="true"]'), first=dialog.locator(".find-result").first();
    const hint=dialog.locator(".find-hint"), still=()=>page.evaluate(async()=>{
      let last;
      for (;;) {
        const now=JSON.stringify(window.fluiddraw.view());
        if (now===last) return;
        last=now;
        await new Promise(r=>setTimeout(r,80));
      }
    });
    // Opening and typing never move the drawing.
    await page.keyboard.press("Control+f");
    assert.deepEqual(await snapshot(),original);
    for (const [query,name] of [["WV22","WV-022"],["wv-22","WV-022"],["wv 022","WV-022"],["wv_022","WV-022"],["WV-02","WV-022"],["wv0","WV-022"],["22","WV-022"],
      ["bv7","WBV-007"],["ball valve","WBV-007"],["camlock","Fill coupling"],["MX500","WV-022"],["2 in","WV-022"],
      ["150 psig","Water line"],["North header","Return link"],["before draining","Check before draining"],["Washdown","Washdown"]]) {
      await field.fill(query);
      assert.equal(await first.locator("span").textContent(),name,query);
      assert.equal(await marked.count(),0);
    }
    assert.equal(await first.locator("small").textContent(),"State");
    await field.fill("Filter");
    const order=await dialog.locator(".find-result>span").allTextContents();
    const ranked=["Filter","Filter room","Pre-filter station","Strainer","Plug"].map(n=>order.indexOf(n));
    assert.ok(ranked.every((n,i)=>n>=0 && (!i || n>ranked[i-1])),JSON.stringify(order));
    await field.fill("ball valve");
    const matches=await dialog.locator(".find-result").count();
    assert.equal(await hint.textContent(),matches+" matches. Use the up and down arrows to move between them.");
    assert.deepEqual(await snapshot(),original);
    // The matches have a mark and their colors. Everything else is gray.
    await page.locator(".found-mark").first().waitFor();
    const color=(selector,name)=>page.locator(selector).first().evaluate((n,name)=>getComputedStyle(n)[name],name);
    const gray=await page.evaluate(()=>{const n=document.createElement("i");n.style.color="var(--control)";document.body.append(n);const c=getComputedStyle(n).color;n.remove();return c;});
    assert.notEqual(await color("#parts>.part.found","color"),gray);
    assert.equal(await color("#parts>.part:not(.found,.holds-found)","color"),gray);
    assert.equal(await color("#lines>.line:not(.found)","stroke"),gray);
    await shot(page,"find-typed-"+width);
    // Find has the place of the parts library.
    const popup=await dialog.boundingBox(), top=await page.locator("#top").boundingBox();
    assert.ok(popup.y>=top.y+top.height && popup.y<top.height+24 && popup.x===10 && Math.abs(popup.width-Math.max(212,width*0.185))<1 && popup.y+popup.height<=height);
    assert.equal(await page.locator("#library").isVisible(),false);
    assert.equal(await dialog.evaluate(n=>getComputedStyle(n.parentElement).backgroundColor),"rgba(0, 0, 0, 0)");
    // An arrow key moves in small steps, at the same zoom, to a place that nothing covers.
    const seen=await page.evaluate(async()=>{
      const views=[window.fluiddraw.view()], field=document.querySelector('[aria-label="Find parts"]');
      field.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true,cancelable:true}));
      for (let i=0;i<80;i++) {await new Promise(requestAnimationFrame);views.push(window.fluiddraw.view());}
      return views;
    });
    const way=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y), whole=way(seen[0],seen.at(-1));
    assert.ok(whole>50 && seen.filter((v,i)=>i && way(v,seen[i-1])>0.01).length>8);
    await still();
    assert.equal((await snapshot()).view.scale,original.view.scale);
    assert.equal(await marked.locator("span").textContent(),"WBV-007");
    assert.equal(await page.locator(".found-mark.current").count(),1);
    const point=await page.evaluate(()=>window.fluiddraw.toScreen(window.fluiddraw.document().parts.find(p=>p.id==="v7").at));
    assert.ok(point[0]>popup.x+popup.width && point[0]<width && point[1]>top.y+top.height && point[1]<height);
    await shot(page,"find-preview-"+width);
    await page.keyboard.press("ArrowDown");await still();
    assert.equal(await marked.locator("span").textContent(),"WV-022");
    await page.keyboard.press("ArrowUp");await still();
    assert.equal(await marked.locator("span").textContent(),"WBV-007");
    // Arrow keys in quick succession interrupt a move. The zoom at the end is the zoom of the person.
    await page.mouse.move(width*0.45,height*0.7);
    const near=(await snapshot()).view.scale;
    await page.mouse.wheel(0,-900);
    await page.waitForFunction(scale=>window.fluiddraw.view().scale>scale*1.5,near);
    const close=(await snapshot()).view.scale;
    for (let i=0;i<7;i++) {await page.keyboard.press("ArrowDown");await page.waitForTimeout(150);}
    await still();
    assert.equal((await snapshot()).view.scale,close);
    await page.mouse.wheel(0,900);
    await page.waitForFunction(scale=>window.fluiddraw.view().scale<scale*1.01,near);
    await field.fill("ball valve");
    await page.keyboard.press("ArrowDown");await still();
    // The wheel zooms while Find is open, and the drawing stays there after Escape.
    const before=await snapshot();
    await page.mouse.move(width*0.45,height*0.7);
    await page.mouse.wheel(0,-300);
    await page.waitForFunction(scale=>window.fluiddraw.view().scale>scale*1.2,before.view.scale);
    const zoomed=await snapshot();
    await page.keyboard.press("Control+f");
    assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,10]);
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(),0);
    assert.equal(await page.locator("#library").isVisible(),true);
    await page.waitForFunction(()=>!document.querySelector(".finding,.found-mark"));
    assert.deepEqual(await snapshot(),zoomed);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"canvas");
    // Enter selects the marked match and the drawing stays. Without an arrow key, it goes to the first match.
    await page.keyboard.press("Control+f");
    assert.equal(await field.inputValue(),"ball valve");
    await page.keyboard.press("ArrowDown");await still();
    const there=await snapshot();
    await page.keyboard.press("Enter");await still();
    assert.deepEqual((await snapshot()).selection,["v7"]);
    assert.deepEqual((await snapshot()).view,there.view);
    await page.keyboard.press("Control+f");await field.fill("before draining");
    assert.equal(await first.locator("small").textContent(),"Text note");
    await page.keyboard.press("Enter");
    assert.deepEqual((await snapshot()).selection,["note"]);
    // A click on the drawing closes Find and selects what is there.
    await still();
    await page.keyboard.press("Control+f");await field.fill("ball valve");await page.keyboard.press("ArrowDown");await still();
    const at=await page.evaluate(()=>window.fluiddraw.toScreen(window.fluiddraw.document().parts.find(p=>p.id==="v7").at));
    await page.mouse.click(at[0],at[1]);
    assert.equal(await dialog.count(),0);
    assert.deepEqual((await snapshot()).selection,["v7"]);
    await find(page,"Washdown");
    assert.equal((await snapshot()).state,"s2");
    await page.keyboard.press("Control+f");await field.fill("wv22");
    assert.equal(await first.locator("small").textContent(),"Ball valve, open");
    await field.press("Enter");
    await page.keyboard.press("Alt+ArrowLeft");
    assert.equal((await snapshot()).state,"s1");
    assert.deepEqual((await snapshot()).selection,["v22"]);
    await page.keyboard.press("Alt+ArrowRight");
    assert.equal((await snapshot()).state,"s2");
    for (const keys of ["Control+Shift+f","Control+Alt+f"]) {
      await page.keyboard.press(keys);assert.equal(await dialog.count(),0);
    }
    await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"f",ctrlKey:true,modifierAltGraph:true,bubbles:true})));
    assert.equal(await dialog.count(),0);
    await page.keyboard.press("?");
    const help=page.getByRole("dialog",{name:"Shortcuts",exact:true});
    await help.getByText("Find in the schematic").waitFor();
    await help.getByText("Follow a connection").waitFor();
    await page.keyboard.press("Control+f");assert.equal(await dialog.count(),0);
    await help.getByRole("button",{name:"Close (Esc)"}).click();
    await page.locator("#new-symbol").click();
    await page.getByRole("dialog",{name:"Symbol editor",exact:true}).waitFor();
    await page.keyboard.press("Control+f");assert.equal(await dialog.count(),0);
  });

  if (width===800) test("Find keeps a match clear of the panels in a window of 500 pixels",async t=>{
    const page=await browser.newPage({viewport:{width:500,height:700}});t.after(()=>page.close());
    await open(page);await upload(page,"#file-input",findFixture(),"Valve search");
    await find(page,"Feed pump");await page.waitForTimeout(1000);
    await page.keyboard.press("Control+f");await page.getByLabel("Find parts").fill("ball valve");
    await page.keyboard.press("ArrowDown");await page.waitForTimeout(1000);
    const box=await page.locator("#parts>.part.found").first().boundingBox();
    assert.ok(box);
    const point=await page.evaluate(()=>window.fluiddraw.toScreen(window.fluiddraw.document().parts.find(p=>p.id==="v7").at));
    assert.ok(point[0]>222+20 && point[0]<480,String(point));
    assert.equal(await page.locator("#side").isVisible(),false);
  });

  test("Open Find on 30 drawings of 300 parts at "+width+" by "+height,async t=>{
    const page=await browser.newPage({viewport:{width,height}});t.after(()=>page.close());
    await open(page);await upload(page,"#file-input",large,"Find performance");
    await page.locator(".child-problems").waitFor();
    const elapsed=await page.evaluate(async()=>{
      await new Promise(requestAnimationFrame);
      const start=performance.now();
      window.dispatchEvent(new KeyboardEvent("keydown",{key:"f",ctrlKey:true,bubbles:true,cancelable:true}));
      const field=document.querySelector('[aria-label="Find parts"]');
      field.value="e";field.dispatchEvent(new Event("input",{bubbles:true}));
      await new Promise(requestAnimationFrame);
      document.querySelector(".find-result").getBoundingClientRect();
      return performance.now()-start;
    });
    t.diagnostic("Find opened in "+elapsed.toFixed(1)+" ms.");
    assert.ok(elapsed<200,"Find took "+elapsed+" ms.");
    assert.equal(await page.locator(".find-result").count(),50);
    await page.getByText(/^[0-9]+ matches\. The list shows the first 50\./).waitFor();
    await page.getByLabel("Find parts").fill("not present 99999");
    await page.getByText("No matches.",{exact:true}).waitFor();
  });
}

test("Reject the current drawing as a direct or nested child in the page",async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  await open(page);await upload(page,"#file-input",source,"Filter skid");
  const original=await page.evaluate(()=>window.fluiddraw.text());
  const {read,write}=await server.ssrLoadModule("/src/core/file.ts");
  const {saveRevision}=await server.ssrLoadModule("/src/core/revision.ts");
  const nested=write(saveRevision(read(parent).file,{label:"1"}));
  for (const file of [source,nested]) {
    await upload(page,"#child-file",file);
    await page.getByRole("button",{name:"Place on drawing"}).click();
    await page.getByText("A drawing cannot be inserted into itself, including through another drawing.",{exact:true}).first().waitFor();
    await page.mouse.click(480,320);
    assert.equal(await page.evaluate(()=>window.fluiddraw.text()),original);
  }
});

test("Find keeps the colors of a match inside a child and takes them from the other parts", async t => {
  const page=await browser.newPage({viewport:{width:1440,height:900}});t.after(()=>page.close());
  await open(page);
  await upload(page,"#file-input",parent,"Water system");
  await find(page,"Filter skid A"); await page.locator('#side [data-key="Show as in-place"]').click();
  const look=()=>page.locator('[data-part-path="A/v"]').evaluate(n=>{
    const probe=document.createElement("i"), colors=["--control","--paper","--go-fill"].map(v=>{probe.style.color=`var(${v})`;document.body.append(probe);return getComputedStyle(probe).color;});
    probe.remove();
    const name=c=>["gray","paper","green"][colors.indexOf(c)] ?? "other";
    return {stroke:name(getComputedStyle(n).stroke),fills:[...new Set([...n.children].map(s=>name(getComputedStyle(s).fill)))]};
  });
  const plain=await look(); assert.ok(plain.stroke==="other" && plain.fills.includes("green"),JSON.stringify(plain));
  await page.keyboard.press("Control+f");
  await page.getByLabel("Find parts").fill("Skid valve"); await page.locator('[data-part-path="A/v"].found').waitFor();
  assert.deepEqual(await look(),plain);
  await page.getByLabel("Find parts").fill("Feed pump"); await page.locator('#parts>.part.found').waitFor();
  const other=await look(); assert.ok(other.stroke==="gray" && !other.fills.includes("green"),JSON.stringify(other));
});
