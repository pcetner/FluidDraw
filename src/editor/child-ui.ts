import { installFind } from "./find-ui";
import type { App } from "./app";
import type { Chrome } from "./chrome";
import type { Drawings } from "./drawings";
import { afterPanelClick, button, byId, element, inTextField, textWidth } from "./dom";
import { closeWindow, openWindow, seg, windowIsOpen, menuIsOpen } from "./overlay-ui";
import { problems } from "../core/problems";
import type { Problem } from "../core/problems";
import { svg } from "./symbol";
import { grow, partBounds, rectsOverlap } from "../core/geometry";
import { isUse } from "../core/child";
import { childLink, findPart } from "../core/model";
import type { ParentPort, Rect, Vec } from "../core/model";
import { checkChildAncestry, displayChild, markParentPort, parentPorts, portChanges, setChildState, sourceId } from "../core/child";
import type { Use } from "../core/child";
import { acrossPort, alongLine, partAtPath } from "../core/child-path";
import { partNames, partNameProblem, setPartName } from "../core/names";
import { partType, findPosition } from "../core/parts";
import { positionOf } from "../core/states";
import { changeRows, fileDiff } from "../core/change-text";
import { MAX_SIZE, read } from "../core/file";
import type { Schematic } from "../core/file";
import { lastReadable, revisions, revisionCopy, revisionDamaged } from "../core/revision";
import { snapPoint } from "../core/geometry";
import { clearOf, TIGHT } from "./layout";
import { toPage } from "./view";
import { acceptChildRevision, commitChildCopy, availableRevision, childState, enterChild, focusPath, openPath, insertChild, leaveChild, selectedUse, sourceFor } from "./child-actions";

function action(label:string, run:()=>void, css="btn") {
  const node=button(css,label);
  node.addEventListener("click",run);
  return node;
}
function field(title:string,node:HTMLElement) {
  const label=element("label","property-field");
  label.append(element("span","lab",title),node);
  node.setAttribute("aria-label",title);
  return label;
}
function select(entries:readonly {id:string;name:string}[],current:string,save:(id:string)=>void) {
  const node=element("select","field");
  for (const item of entries) {
    const option=element("option","",item.name);
    option.value=item.id; node.append(option);
  }
  node.value=current;
  node.addEventListener("change",()=>save(node.value));
  return node;
}
function section(title:string,...nodes:Node[]) {
  const s=element("section");
  s.append(element("h4","",title),...nodes);
  return s;
}
function portRow(name: string, links: HTMLElement[], empty: string) {
  const row = element("div","child-port-row"), peers = element("div","child-peers");
  peers.append(...(links.length ? links : [element("span","muted",empty)]));
  row.append(element("span","",name),peers);
  return row;
}

export function parentPortField(app:App,id:string,which:"from"|"to"|"connector",port?:ParentPort) {
  const box=element("section"), enabled=element("input"), name=element("input","field");
  enabled.type="checkbox"; enabled.checked=!!port;
  const caption="Connection to the parent"+(which==="connector" ? "" : " ("+which+" end)");
  const label=element("label","check");
  label.append(enabled,caption); box.append(label);
  name.value=port?.name ?? "";
  const save=(value:string)=>{
    try { app.commit(markParentPort(app.doc,id,which,value)); }
    catch (error) { app.message((error as Error).message); }
  };
  enabled.addEventListener("change",()=>save(enabled.checked ? which==="to" ? "Outlet" : "Inlet" : ""));
  if (port) {
    name.addEventListener("change",()=>save(name.value));
    box.append(field("Port name"+(which==="connector"?"":" ("+which+" end)"),name));
  }
  return box;
}

export function installChildren(app:App,chrome:Chrome,drawings:Drawings) {
  const page=chrome.page, side=byId("side"), canvas=byId<SVGSVGElement>("canvas");
  const group=element("section","child-library"), path=element("nav","child-path");
  path.setAttribute("aria-label","Schematic path"); byId("title").before(path);
  const input=element("input"); input.type="file"; input.accept=".json,application/json"; input.hidden=true;
  input.id="child-file"; byId("library").append(input);
  let armed: {source:Schematic;label:string;load:number} | undefined;
  const safe=(fn:()=>void)=>{try { fn(); } catch (error) { app.message((error as Error).message); }};
  function arm(source:Schematic,label:string) {
    armed = undefined;
    try { checkChildAncestry(app.file(),sourceId(source),revisionCopy(source,label)); }
    catch (error) { app.message((error as Error).message); return; }
    app.cancelPending(); app.armed=null;
    armed={source,label,load:app.loads};
    app.message("Click the drawing to place "+source.title+"."); app.invalidate();
  }
  function place(e:MouseEvent) {
    if (!armed || armed.load!==app.loads || app.childPath.length || app.revisionCompare) return;
    const {source,label}=armed; armed=undefined;
    const r=canvas.getBoundingClientRect();
    safe(()=>{insertChild(app,source,label,snapPoint(toPage(app.view,[e.clientX-r.left,e.clientY-r.top])));
      canvas.focus({preventScroll:true});
      app.message("Inserted "+source.title+", revision "+label+".");});
  }
  canvas.addEventListener("pointerdown",e=>{
    if (app.armed) armed=undefined;
    if (armed?.load!==app.loads || e.button!==0) return;
    e.preventDefault(); e.stopImmediatePropagation(); place(e);
  },true);
  canvas.addEventListener("dragover",e=>{ if (armed && e.dataTransfer?.types.includes("application/x-fluiddraw-child")) e.preventDefault(); });
  canvas.addEventListener("drop",e=>{
    if (!armed || !e.dataTransfer?.types.includes("application/x-fluiddraw-child")) return;
    e.preventDefault(); e.stopPropagation(); place(e);
  });
  function fromFile() { input.value=""; input.click(); }
  input.addEventListener("change",async()=>{
    const file=input.files?.[0], load=app.loads;
    if (!file) return;
    try {
      if (file.size>MAX_SIZE) throw new Error("The schematic exceeds the file size limit.");
      const parsed=read(await file.text());
      if (load!==app.loads) return;
      if (!parsed.ok) throw new Error(parsed.problems.join(" "));
      chooseRevision(parsed.file);
    } catch(error) { app.message((error as Error).message); }
  });
  function chooseRevision(source:Schematic) {
    const last=lastReadable(source);
    if (!last) { app.message("Save a revision of "+source.title+" before inserting it."); return; }
    let label=last.label;
    const pick=select(revisions(source).filter(r=>!revisionDamaged(source,r)).map(r=>({id:r.label,name:"Revision "+r.label})),label,id=>{label=id;});
    openWindow({title:"Insert "+source.title,width:380,body:[field("Revision",pick)],footer:[
      action("Place on drawing",()=>{closeWindow();arm(source,label);},"btn main"),action("Cancel",closeWindow)]});
  }
  const search=byId<HTMLInputElement>("library-search");
  let libraryKey="";
  function library(available:ReturnType<Drawings["available"]>) {
    const tiles=byId("tiles"), key=JSON.stringify([app.loads,search.value,available.map(r=>[r.id,r.file.title,lastReadable(r.file)?.date])]);
    if (!group.isConnected) tiles.append(group);
    if (key===libraryKey) return;
    libraryKey=key;
    group.replaceChildren(element("h3","","Schematics"));
    for (const {file} of available) {
      const last=lastReadable(file);
      if (!last || !file.title.toLowerCase().includes(search.value.toLowerCase())) continue;
      const tile=action(file.title,()=>arm(file,last.label),"text");
      tile.title="Drag "+file.title+" onto the drawing, or click it and then click the drawing.";
      tile.draggable=true;
      tile.addEventListener("dragstart",e=>{
        arm(file,last.label);
        e.dataTransfer?.setData("application/x-fluiddraw-child",last.label);
      });
      tile.addEventListener("dragend",()=>{armed=undefined;});
      group.append(tile);
    }
    group.append(action("Insert a schematic",fromFile,"text"));
  }
  search.addEventListener("input",()=>app.invalidate());
  installFind(app,page);
  window.addEventListener("keydown",e=>{
    if (app.revisionCompare || windowIsOpen() || menuIsOpen() || document.querySelector("dialog[open]")) return;
    if (inTextField(e.target)) return;
    if (armed && e.key==="Escape") { armed=undefined; app.message("Placement canceled."); return; }
    const selected=selectedUse(app);
    if (e.key==="Enter" && selected && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof SVGTextElement)) {
      e.preventDefault();e.stopImmediatePropagation();enterChild(app,page,selected);return;
    }
    const directions:Record<string,Vec>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const id=app.childFocus ?? [...app.selection][0], direction=Object.hasOwn(directions,e.key) && directions[e.key];
    if (id && app.selection.size===1 && findPart(app.doc,id.split("/")[0]!) && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.getModifierState("AltGraph") && direction) {
      e.preventDefault();e.stopImmediatePropagation();
      const next=alongLine(app.file(),id,direction,app.stateId);
      if (next) focusPath(app,page,next); else app.message("No connected part in that direction.");
    }
  },true);

  function update(use:Use,source:Schematic,label:string) {
    const link=use[childLink], copy=revisionCopy(source,label), load=app.loads;
    const changes=portChanges(link.copy,copy);
    const rows=changeRows(link.copy,copy,{moved:true});
    const list=element("ul","revision-notes"), content=element("div"), switches=element("div");
    list.append(...rows.map(r=>element("li","",r.text)));
    function tab(raw:boolean) {
      switches.replaceChildren(seg("Revision comparison",[{id:"list",label:"List",current:!raw},{id:"raw",label:"File text",current:raw}],id=>tab(id==="raw")));
      content.replaceChildren(raw ? element("pre","revision-text",fileDiff(link.copy,copy,rows)) : list);
    }
    tab(false);
    const ports=element("ul","revision-notes");
    ports.append(...changes.map(t=>element("li","",t)));
    openWindow({title:"Use revision "+label,width:490,body:[element("p","",use.name+", revision "+link.revision+" to revision "+label+"."),
      ...(changes.length ? [element("h4","","Removed or renamed ports"),ports] : []),switches,content],footer:[action("Use revision "+label,()=>{
      closeWindow(); if (app.loads!==load || findPart(app.doc,use.id)!==use) return;
      safe(()=>acceptChildRevision(app,use,source,label));
    },"btn main"),action("Cancel",closeWindow)]});
  }
  function usePanel(use:Use,available:ReturnType<Drawings["available"]>) {
    const loaded = app.loads;
    function withUse(run: (current: Use) => void) {
      const current = selectedUse(app);
      if (app.loads === loaded && current?.id === use.id) safe(() => run(current));
    }
    const link=use[childLink], source=sourceFor(use,available), scroll=element("div","scroll");
    const head=element("header"), name=element("input","field");
    name.value=use.name!; name.maxLength=40; name.setAttribute("aria-label","Use name");
    name.addEventListener("keydown",e=>{
      if (e.key==="Enter") { e.preventDefault(); name.blur(); }
    });
    name.addEventListener("change",()=>withUse(current=>{
      const clean=name.value.trim();
      if (partNameProblem(app.doc,app.names,current.id,clean)) {name.value=current.name!; app.message("Give this use a unique name.");return;}
      app.commit(setPartName(app.doc,current.id,clean));
    }));
    head.append(name,action("Close",()=>app.select([]),"text"));
    const current=element("p","note",link.copy.title+", revision "+link.revision+".");
    scroll.append(section("Show as",seg("Show as",[{id:"block",label:"Block",current:link.display==="block"},
      {id:"in-place",label:"In place",current:link.display==="in-place"}],id=>withUse(current=>commitChildCopy(app,displayChild(app.doc,current,id as typeof link.display),current.id)))));
    const revision=section("Revision",current,action("Open schematic",()=>withUse(current=>enterChild(app,page,current))));
    if (source) {
      const labels=revisions(source.file).filter(r=>!revisionDamaged(source.file,r)).map(r=>r.label);
      if (!labels.includes(link.revision)) labels.unshift(link.revision);
      if (labels.length>1) {
        const picker=select(labels.map(id=>({id,name:"Revision "+id})),link.revision,id=>withUse(current=>{
          picker.value=current[childLink].revision;
          if (id!==current[childLink].revision) update(current,source.file,id);
        }));
        revision.append(field("Choose revision",picker));
      }
    }
    const newer=source && availableRevision(use,source.file);
    if (newer && source) {
      if (newer.damaged) revision.append(element("p","note","The stored copy differs from its check code."));
      if (newer.replaced) revision.append(element("p","note","Revision "+link.revision+" changed without a new label. Its check code differs."));
      revision.append(element("p","note","Revision "+newer.label+" is available"),action("Use revision "+newer.label,()=>withUse(current=>update(current,source.file,newer.label))));
    }
    const ports=parentPorts(link.copy.doc), names=partNames(app.doc,app.names);
    if (ports.length) {
      const rows = ports.map(p => portRow(p.name,acrossPort(app.doc,use,p.id).map(peer =>
        action(names.get(peer.id)!,()=>focusPath(app,page,peer.id),"link")),"Open"));
      scroll.append(section("Ports",...rows));
    }
    scroll.append(revision,section("State of the child",...app.states.map(s=>
      field(s.name,select(link.copy.states,childState(use,s.id),id=>withUse(current=>app.commit(setChildState(app.doc,current,s.id,id),[current.id])))))));
    side.replaceChildren(head,scroll);
  }
  function insidePanel(available:ReturnType<Drawings["available"]>) {
    const frame=app.childPath.at(-1)!, link=frame.use[childLink], source=sourceFor(frame.use,available);
    const head=element("header"), scroll=element("div","scroll");
    head.append(element("h3","",frame.use.name));
    const about=section("Revision "+link.revision,element("p","note",app.state.name+". Read-only."));
    if (source) about.append(action("Edit this schematic",()=>void drawings.open(source.id)));
    scroll.append(about);
    const parentNames=partNames(frame.file.doc,frame.file);
    const ports = parentPorts(app.doc);
    if (ports.length) scroll.append(section("Ports",...ports.map(p => portRow(p.name,
      acrossPort(frame.file.doc,frame.use,p.id).map(peer => action(parentNames.get(peer.id)!,()=>
        leaveChild(app,page,app.childPath.length-1,peer.id),"link")),"Open in parent"))));
    side.replaceChildren(head,scroll);
  }
  const connections=svg("g",{"class":"child-links"});
  byId("world").append(connections);
  function linkAt(at:Vec,label:string,dx:number,dy:number,run?:()=>void) {
    const px=1/app.view.scale;
    const node=svg("text",{x:at[0]+dx*px,y:at[1]+dy*px,"font-size":12*px,"text-anchor":dx<0?"end":dx>0?"start":"middle"});
    node.textContent=label;
    if (run) {
      node.setAttribute("role","button");node.setAttribute("tabindex","0");
      node.addEventListener("pointerdown",e=>e.stopPropagation());
      node.addEventListener("click",e=>{e.stopPropagation();run();});
      node.addEventListener("keydown",e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();e.stopPropagation();run();}});
    }
    return node;
  }
  function links(available:ReturnType<Drawings["available"]>) {
    const frame=app.childPath.at(-1), nodes:SVGElement[]=[];
    if (frame) {
      const names=partNames(frame.file.doc,frame.file), scale=app.view.scale;
      const obstacles = app.doc.parts.map(part => grow(partBounds(part,app.doc),5/scale));
      for (const label of app.labels) obstacles.push(grow(label.box,3/scale));
      const room = page.room(true), size = page.size();
      const [left,top] = toPage(app.view,[room.left,room.top]);
      const [right,bottom] = toPage(app.view,[size.w-room.right,size.h-room.bottom]);
      function portLabel(at:Vec, label:string, run?:()=>void) {
        const w = textWidth(label,12)/scale, h = 16/scale, gap = 8/scale;
        const x = Math.max(left,Math.min(at[0]+gap,right-w));
        const ys = [at[1]-h-gap,at[1]+gap];
        for (const b of obstacles) if (x+w >= b.x0 && x <= b.x1) ys.push(b.y0-h-gap,b.y1+gap);
        const boxes = ys.map(y => ({x0:x,y0:y,x1:x+w,y1:y+h}));
        const cost = (b:Rect) => Math.abs(b.y0-at[1]) + 4*(Math.max(0,top-b.y0)+Math.max(0,b.y1-bottom));
        const box = boxes.filter(b => obstacles.every(o => !rectsOverlap(b,o))).sort((a,b)=>cost(a)-cost(b))[0]!;
        obstacles.push(grow(box,2/scale));
        const node = linkAt([box.x0,box.y1-3/scale],label,0,0,run);
        node.setAttribute("text-anchor","start");
        nodes.push(node);
      }
      for (const p of parentPorts(app.doc)) {
        const peers=acrossPort(frame.file.doc,frame.use,p.id);
        for (const peer of peers) portLabel(p.at,p.name+", "+names.get(peer.id),
          ()=>leaveChild(app,page,app.childPath.length-1,peer.id));
        if (!peers.length) portLabel(p.at,p.name+", open in parent");
      }
    } else if (!app.revisionCompare) {
      for (const use of app.doc.parts.filter(isUse)) {
        const source=sourceFor(use,available), newer=source && availableRevision(use,source.file);
        if (!source || !newer) continue;
        const b=partBounds(use,app.doc);
        nodes.push(linkAt([(b.x0+b.x1)/2,b.y0],"Revision "+newer.label+" is available",0,-8,
          ()=>{app.select([use.id]);update(use,source.file,newer.label);}));
      }
    }
    connections.replaceChildren(...nodes);
  }
  const issueButton=action("",()=>{
    const list=element("div","child-results");
    list.append(...issues.map(issue=>action(issue.message,()=>{
      closeWindow();
      if (issue.state) app.showState(issue.state);
      const id=issue.items[0]?.id;
      if (id) focusPath(app,page,id);
    },"text")));
    openWindow({title:"Problems",width:520,body:[list]});
  },"btn float child-problems");
  document.body.append(issueButton);
  let issues:Problem[]=[], analyzed:App["drawing"]|undefined;
  let previous="", pathKey="", priorDoc=app.doc, cleared="";
  let linkDoc:App["doc"]|undefined,linkKey="";
  app.draw(afterPanelClick([side],()=>{
    const available=drawings.available();
    library(available);
    const inside=app.childPath.length>0;
    document.body.classList.toggle("inside-child",inside);
    if (analyzed!==app.drawing) {
      analyzed=app.drawing;
      issues=app.doc.parts.some(isUse) ? problems(app.file()) : [];
      issueButton.textContent=issues.length+" "+(issues.length===1?"problem":"problems");
    }
    issueButton.hidden=!issues.length || !!app.revisionCompare || inside;
    const key=JSON.stringify([app.loads,app.childPath.map(f=>f.use.id)]);
    const availableKey=JSON.stringify(available.map(r=>[r.id,lastReadable(r.file)?.date]));
    const canvasKey=[key,app.showNames,app.view.scale,app.view.x,app.view.y,page.size().w,page.size().h,availableKey,!!app.revisionCompare].join("|");
    if (linkDoc!==app.doc || linkKey!==canvasKey) {links(available);linkDoc=app.doc;linkKey=canvasKey;}
    if (pathKey!==key) {
      pathKey=key;
      path.replaceChildren();
      app.childPath.forEach((frame,i)=>path.append(action(i===0?frame.file.title:app.childPath[i-1]!.use.name!,()=>leaveChild(app,page,i),"text")," / "));
      if (inside) path.append(element("span","",app.childPath.at(-1)!.use.name));
      else byId<HTMLInputElement>("title").value=app.title;
      path.hidden=!inside;
    }
    const use=selectedUse(app);
    if (app.revisionPanel || !inside && !use) {previous=""; cleared=""; return;}
    const panelKey=JSON.stringify([key,app.stateId,app.states.map(s=>s.name),use?.id,app.childFocus,available.map(r=>[r.id,lastReadable(r.file)?.date])]);
    if (panelKey!==previous || priorDoc!==app.doc) {
      previous=panelKey;priorDoc=app.doc;
      if (app.childFocus) {
        const hit=partAtPath(app.file(),app.childFocus,app.stateId);
        const position=hit && positionOf(hit.file.states,hit.state,hit.part,hit.file.doc);
        const type=hit && partType(hit.part,hit.file.doc);
        const label=hit && position && findPosition(hit.part.type,position.position,hit.file.doc)?.name;
        side.replaceChildren(section(hit?.fullName ?? "Part",element("p","note",[type?.name,label?.toLowerCase()].filter(Boolean).join(", ")+". Read-only."),
          action("Open schematic",()=>{if (app.childFocus) openPath(app,page,app.childFocus.split("/"));})));
      } else if (use && !inside) usePanel(use,available);
      else if (use && inside) {insidePanel(available);side.append(action("Open "+use.name,()=>enterChild(app,page,use)));}
      else insidePanel(available);
    }
    side.hidden=false;
    if (use && !inside && !app.childFocus && page.size().w<TIGHT && cleared!==use.id) {
      cleared=use.id;
      if (app.keepSelectionView) return;
      const box=side.getBoundingClientRect();
      const view=clearOf(app.view,partBounds(use,app.doc),{x:box.left,y:box.top,w:box.width,h:box.height});
      if (view!==app.view) {app.view=view;app.invalidate();}
    }
  }));
}
