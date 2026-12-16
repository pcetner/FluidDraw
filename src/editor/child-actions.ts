import type { App } from "./app";
import { fit, showItem } from "./actions";
import { restingView } from "./glide";
import type { Page } from "./actions";
import { centreView } from "./layout";
import { read, write } from "../core/file";
import type { Schematic } from "../core/file";
import { childLink, findPart } from "../core/model";
import type { Document, Vec } from "../core/model";
import { fold } from "../core/section";
import { checkChildAncestry, childState, contentCode, isUse, makeUse, parentPorts, sourceId, updateChild } from "../core/child";
import type { Use } from "../core/child";
import { partAtPath } from "../core/child-path";
import { lastReadable, revisions, revisionCopy, revisionDamaged } from "../core/revision";

export function selectedUse(app: App) {
  const p=app.selection.size===1 && findPart(app.doc,[...app.selection][0]!);
  return p && isUse(p) ? p : undefined;
}
/** Check the combined file before placing a large or deeply nested revision in browser storage. */
export function commitChildCopy(app:App, doc:Document, id:string) {
  const result=read(write({...app.file(),doc:app.fullDoc(doc)}));
  if (!result.ok) throw new Error(result.problems.join(" "));
  app.commit(doc,[id]);
}
export function insertChild(app: App, source:Schematic, revision:string, at:Vec) {
  const use=makeUse(app.file(),source,revision,app.ids("part"),at);
  const view = app.canvasDoc;
  commitChildCopy(app,{...view,parts:[...view.parts,use]},use.id);
}
export function acceptChildRevision(app:App,use:Use,source:Schematic,label:string) {
  checkChildAncestry(app.file(),sourceId(source),revisionCopy(source,label));
  const doc=updateChild(app.doc,use,source,label), ports=parentPorts(use[childLink].copy.doc);
  const notices:string[]=[];
  doc.lines.forEach((line,i)=>{
    for (const which of ["from","to"] as const) {
      const prior=app.doc.lines[i]![which];
      if ("part" in prior && prior.part===use.id && "point" in line[which]) {
        const port=ports.find(p=>p.id===prior.port);
        notices.push("Line "+line.id+" has a loose end at removed port "+port?.name+".");
      }
    }
  });
  commitChildCopy(app,doc,use.id);
  app.message(["Updated "+use.name+" to revision "+label+".",...notices].join(" "));
}
export function enterChild(app: App, page:Page, use: Use) {
  // The way back leads to the end of a move that still runs.
  app.view=restingView(app);
  app.openChild(use);
  fit(app,page,false);
}
export function leaveChild(app:App, page:Page, depth:number, select?:string) {
  while (app.childPath.length>depth) app.childPath.at(-1)!.restore();
  if (select) showItem(app,page,select);
  app.invalidate();
}
function focusItem(app:App,page:Page,id:string) {
  const part=findPart(app.doc,id);
  if (part && !isUse(part) && app.view.scale<1) app.view={...app.view,scale:1};
  showItem(app,page,id);
}
export function openPath(app:App,page:Page,path:string[]) {
  for (const key of path.slice(0,-1)) {
    const use=findPart(app.doc,key);
    if (!use || !isUse(use)) return;
    enterChild(app,page,use);
  }
  focusItem(app,page,path.at(-1)!);
}
export function focusPath(app:App,page:Page,id:string) {
  const path=id.split("/");
  let file=app.file();
  for (const [i,key] of path.slice(0,-1).entries()) {
    const p=findPart(file.doc,key);
    if (!p || !isUse(p)) return;
    file=p[childLink].copy;
    // Only a visible part can be selected in place.
    if (p[childLink].display==="block" || !findPart(fold(file.doc),path[i+1]!)) return openPath(app,page,path);
  }
  if (path.length>1) {
    const row=partAtPath(app.file(),id,app.stateId);
    if (!row) return;
    app.select([path[0]!]);
    app.childFocus=id;
    const view=app.view.scale<1 ? {...app.view,scale:1} : app.view;
    app.view=centreView(view,row.at,page.size(),page.room(true));
    app.invalidate();
  } else focusItem(app,page,id);
}
export function sourceFor(use:Use, drawings:readonly {id:string;file:Schematic}[]) {
  return drawings.filter(row=>revisions(row.file).length && sourceId(row.file)===use[childLink].drawingId)
    .sort((a,b)=>Date.parse(lastReadable(b.file)?.date ?? "")-Date.parse(lastReadable(a.file)?.date ?? ""))[0];
}
export function availableRevision(use:Use, source:Schematic) {
  const link=use[childLink], last=lastReadable(source);
  if (!last) return;
  const pinned=revisions(source).find(r=>r.label===link.revision);
  const replaced=!!pinned && !revisionDamaged(source,pinned) && contentCode(revisionCopy(source,pinned.label))!==link.check;
  const newer=last.label!==link.revision && (pinned ? revisions(source).indexOf(last)>revisions(source).indexOf(pinned) : Date.parse(last.date)>Date.parse(link.date));
  const damaged=link.check!==contentCode(link.copy);
  if (newer || replaced || damaged && pinned && !revisionDamaged(source,pinned))
    return {label:newer ? last.label : link.revision,replaced,damaged};
}
export { childState };
